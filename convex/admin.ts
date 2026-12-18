import {start343,cutoff343} from "./schedule343";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { TableNames } from "./_generated/dataModel";
import schema from "./schema";
import { captureCapital, issueFinish } from "./finish";
import { finalMarketCutoff } from "./economy";
import { v } from "convex/values";

async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function requireAdmin(ctx: any, token: string) {
  if (!token || token.length < 32) throw new Error("Административная сессия недействительна");
  const tokenHash = await digest(token);
  const session = await ctx.db.query("adminSessions")
    .withIndex("by_token_hash", (q: any) => q.eq("tokenHash", tokenHash))
    .unique();
  if (!session || session.revokedAt !== undefined || session.expiresAt <= Date.now()) {
    throw new Error("Административная сессия истекла или отозвана");
  }
}

async function getSingleGameConfig(ctx: any) {
  const configs = await ctx.db.query("gameConfig").collect();
  if (configs.length > 1) throw new Error("Игровая конфигурация не настроена однозначно");
  return configs[0] ?? null;
}

export const login = mutation({
  args: { adminSecret: v.string() },
  handler: async (ctx, args) => {
    const expected = process.env.ADMIN_SECRET;
    if (!expected || args.adminSecret !== expected) throw new Error("Неверный административный ключ");
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const now = Date.now();
    const expiredSessions = await ctx.db.query("adminSessions")
      .withIndex("by_expiry", (q) => q.lte("expiresAt", now))
      .collect();
    for (const session of expiredSessions) await ctx.db.delete(session._id);
    await ctx.db.insert("adminSessions", {
      tokenHash: await digest(token), createdAt: now, expiresAt: now + 8 * 60 * 60_000, lastUsedAt: now,
    });
    return { ok: true, token, expiresAt: now + 8 * 60 * 60_000 };
  },
});

export const logout = mutation({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const tokenHash = await digest(args.adminToken);
    const session = await ctx.db.query("adminSessions")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash)).unique();
    if (session && session.revokedAt === undefined) await ctx.db.patch(session._id, { revokedAt: Date.now() });
    return { ok: true };
  },
});

export const encounterTeamLinksOverview = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const links = await ctx.db.query("encounterTeamLinks").collect();
    return await Promise.all(links
      .sort((left, right) => right.linkedAt - left.linkedAt)
      .map(async (link) => {
        const team = await ctx.db.get(link.teamId);
        return {
          ...link,
          teamName: team?.name ?? "Команда удалена",
          teamActive: team?.active ?? false,
        };
      }));
  },
});

// Organizer-only operations; roster changes are locked once the hunt ends.
export const configureFinish = mutation({
  args:{adminToken:v.string(), closes:v.number(), latitude:v.number(), longitude:v.number()},
  handler:async(ctx,a)=>{
    await requireAdmin(ctx,a.adminToken);
    const g=await ctx.db.query("gameConfig").unique();
    if(!g||g.status==="finished"||Date.now()>=g.endsAt||a.closes!==g.endsAt+30*60_000)
      throw Error("Сбор настраивается до отсечки и длится ровно 30 минут");
    if(!Number.isFinite(a.latitude)||!Number.isFinite(a.longitude)||Math.abs(a.latitude)>90||Math.abs(a.longitude)>180)
      throw Error("Укажите координаты финиша");
    const target={latitude:a.latitude,longitude:a.longitude};
    if(!g.finishEndsAt){
      const open=await ctx.db.query("auctions").withIndex("by_status_end",q=>q.eq("status","open")).collect();
      const offers=await ctx.db.query("tradeOffers").withIndex("by_status",q=>q.eq("status","pending")).collect();
      if(open.some(x=>x.endsAt>g.endsAt-120_000)||offers.some(x=>x.expiresAt>g.endsAt-120_000))
        throw Error("Сначала завершите торги и сделки, выходящие за допустимую отсечку");
      await ctx.scheduler.runAt(g.endsAt,internal.finish.freezeCapital,{gameId:g._id});
    }
    await ctx.db.patch(g._id,{finishEndsAt:a.closes,finishTarget:target});
    return {cutoff:g.endsAt,closes:a.closes,target};
  },
});

export const finishOrganizerOverview = query({
  args:{adminToken:v.string()},
  handler:async(ctx,a)=>{
    await requireAdmin(ctx,a.adminToken);
    const g=await ctx.db.query("gameConfig").unique();
    const teams=await ctx.db.query("teams").collect();
    return {
      cutoff:g?.endsAt??null, closes:g?.finishEndsAt??null, target:g?.finishTarget??null,
      unifiedFinish:Boolean(g?.unifiedFinish), gpsWaived:g?.gpsFinishWaivedAt!==undefined,
      teams:await Promise.all(teams.filter(t=>t.active).map(async t=>{
        const players=await ctx.db.query("players").withIndex("by_team",q=>q.eq("teamId",t._id)).collect();
        const roster=g?await ctx.db.query("finishRosters").withIndex("by_game_team",q=>q.eq("gameId",g._id).eq("teamId",t._id)).unique():null;
        return {id:t._id,name:t.name,players:players.filter(p=>p.active).map(p=>({id:p._id,name:p.displayName})),
          roster:roster?{players:roster.players,captainId:roster.captainId,issuedAt:roster.issuedAt,finishCapital:roster.finishCapital,
            finishMethod:roster.issuedAt===undefined?null:roster.finishMethod??"gps"}:null};
      })),
    };
  },
});


export const confirmEncounterFinish = mutation({
  args:{adminToken:v.string(),teamId:v.id("teams"),acceptedAt:v.number()},
  handler:async(ctx,a)=>{
    await requireAdmin(ctx,a.adminToken);
    const g=await ctx.db.query("gameConfig").unique();
    if(!g?.finishEndsAt||!Number.isSafeInteger(a.acceptedAt)||a.acceptedAt<g.endsAt||a.acceptedAt>=g.finishEndsAt||a.acceptedAt>Date.now())
      throw Error("Ответ Encounter должен быть принят в окно финиша");
    const r=await ctx.db.query("finishRosters").withIndex("by_game_team",q=>q.eq("gameId",g._id).eq("teamId",a.teamId)).unique();
    if(!r?.issuedAt||a.acceptedAt<r.issuedAt)throw Error("До этого ответа команда не получила GPS-код");
    if(r.encounterAcceptedAt!==undefined){
      if(r.encounterAcceptedAt!==a.acceptedAt)throw Error("Финиш уже подтверждён с другим временем");
      return {ok:true};
    }
    await ctx.db.patch(r._id,{encounterAcceptedAt:a.acceptedAt});
    await ctx.db.insert("actionLog",{teamId:a.teamId,action:"confirm_encounter_finish",detail:"Организатор сверил время принятого ответа уровня 2",createdAt:Date.now()});
    return {ok:true};
  },
});

// Organizer witnessed the entire saved team inside the finish zone.
export const confirmManualFinish = mutation({
  args:{adminToken:v.string(),teamId:v.id("teams"),arrivedAt:v.number()},
  handler:async(ctx,a)=>{
    await requireAdmin(ctx,a.adminToken);
    const now=Date.now(), g=await ctx.db.query("gameConfig").unique();
    if(!g?.unifiedFinish||!g.finishEndsAt||g.status==="setup"||!Number.isSafeInteger(a.arrivedAt)||
      a.arrivedAt<g.endsAt||a.arrivedAt>=g.finishEndsAt||a.arrivedAt>now)
      throw Error("Укажите фактическое время сбора в пределах окна финиша");
    const roster=await ctx.db.query("finishRosters").withIndex("by_game_team",q=>q.eq("gameId",g._id).eq("teamId",a.teamId)).unique();
    if(!roster)throw Error("У команды нет заранее заявленного состава");
    if(roster.issuedAt!==undefined){
      if(roster.finishMethod==="manual"&&roster.issuedAt===a.arrivedAt)return {ok:true};
      throw Error("Финиш уже зафиксирован; время нельзя заменить");
    }
    if(!await issueFinish(ctx,g,roster,a.arrivedAt,now,"manual"))throw Error("Счёт на отсечке ещё не зафиксирован; повторите позже");
    return {ok:true};
  },
});

// Apply the same decision to every team, not just the teams that had weak reception.
export const waiveGpsFinish = mutation({
  args:{adminToken:v.string()},
  handler:async(ctx,{adminToken})=>{
    await requireAdmin(ctx,adminToken);
    const now=Date.now(),g=await ctx.db.query("gameConfig").unique();
    if(!g?.unifiedFinish||!g.finishEndsAt||g.status==="setup"||now<g.endsAt)
      throw Error("Исключить GPS из зачёта можно только после начала финиша");
    if(g.gpsFinishWaivedAt!==undefined)return {ok:true,waivedAt:g.gpsFinishWaivedAt};
    if(!await captureCapital(ctx,g._id,now))throw Error("Счёт на отсечке ещё не зафиксирован; повторите позже");
    await ctx.db.patch(g._id,{gpsFinishWaivedAt:now});
    await ctx.db.insert("actionLog",{action:"finish_gps_waived",detail:"GPS и штраф за сбор исключены из зачёта для всех команд",createdAt:now});
    return {ok:true,waivedAt:now};
  },
});

import {finishPenalty} from "./finishPenalty";

export const finishStandings = query({
  args:{adminToken:v.string()},
  handler:async(ctx,a)=>{
    await requireAdmin(ctx,a.adminToken);
    const g=await ctx.db.query("gameConfig").unique();
    if(!g?.finishEndsAt)return null;
    const scores=await ctx.db.query("finishScores").withIndex("by_game",q=>q.eq("gameId",g._id)).unique();
    if(!scores)return null;
    const rows=await Promise.all(scores.scores.map(async score=>{
      const team=await ctx.db.get(score.teamId);
      const roster=await ctx.db.query("finishRosters").withIndex("by_game_team",q=>q.eq("gameId",g._id).eq("teamId",score.teamId)).unique();
      const dossier=await ctx.db.query("dossierAttempts").withIndex("by_game_team",q=>q.eq("gameId",g._id).eq("teamId",score.teamId)).unique();
      const penalty=g.gpsFinishWaivedAt!==undefined?0:finishPenalty(scores.cutoff,g.finishEndsAt!,Date.now(),roster?.issuedAt??null);
      return {team:team?.name??"Команда",teamId:score.teamId,capital:score.capital-penalty,penalty,issuedAt:roster?.issuedAt??null,
        acceptedAt:roster?.encounterAcceptedAt??null, solvedAt:dossier?.solved?dossier.attemptedAt:null};
    }));
    const qualified=(r:typeof rows[number])=>g.gpsFinishWaivedAt!==undefined||(g.unifiedFinish?r.issuedAt!==null:r.acceptedAt!==null);
    rows.sort((a,b)=>Number(qualified(b))-Number(qualified(a))||b.capital-a.capital||
      (a.solvedAt??Number.MAX_SAFE_INTEGER)-(b.solvedAt??Number.MAX_SAFE_INTEGER)||a.team.localeCompare(b.team));
    return {cutoff:scores.cutoff,closes:g.finishEndsAt,rows};
  },
});

export const setFinishRoster = mutation({
  args:{adminToken:v.string(), teamId:v.id("teams"), players:v.array(v.id("players")), captainId:v.id("players"), code:v.string()},
  handler:async(ctx,a)=>{
    await requireAdmin(ctx,a.adminToken);
    const g=await ctx.db.query("gameConfig").unique();
    if(!g?.finishEndsAt||g.status==="finished"||Date.now()>=g.endsAt)throw Error("Финиш не настроен или состав уже зафиксирован");
    if(a.players.length<1||a.players.length>5||new Set(a.players).size!==a.players.length||!a.players.includes(a.captainId))
      throw Error("Укажите 1–5 разных участников и капитана из этого состава");
    if(!(await ctx.db.get(a.teamId))?.active)throw Error("Команда неактивна");
    const players=await Promise.all(a.players.map(id=>ctx.db.get(id)));
    if(players.some(p=>!p?.active||p.teamId!==a.teamId))throw Error("В составе есть игрок чужой команды или неактивный профиль");
    const code=a.code.trim().toUpperCase();
    if(!/^F[0-9A-F]{16}$/.test(code))throw Error("Код: F и 16 случайных символов 0–9/A–F");
    const other=await ctx.db.query("finishRosters").withIndex("by_code",q=>q.eq("code",code)).unique();
    const row=await ctx.db.query("finishRosters").withIndex("by_game_team",q=>q.eq("gameId",g._id).eq("teamId",a.teamId)).unique();
    if(other&&other._id!==row?._id)throw Error("Код уже используется");
    const value={gameId:g._id,teamId:a.teamId,players:a.players,captainId:a.captainId,code};
    if(row)await ctx.db.patch(row._id,value);else await ctx.db.insert("finishRosters",value);
    return {ok:true,count:a.players.length};
  },
});

export const overview = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const objects = await ctx.db.query("mapObjects").collect();
    const teams = await ctx.db.query("teams").collect();
    const config = await getSingleGameConfig(ctx);
    const reports = await ctx.db.query("teamEvidence").order("desc").take(50);
    const dossiers = await Promise.all(reports.map(async report=>({
      id:report._id, team:teams.find(t=>t._id===report.teamId)?.name??"—", submittedAt:report.submittedAt,
      claim:report.claim, documents:await Promise.all(report.evidenceLootIds.map(async id=>(await ctx.db.get(id))?.title??"—"))
    })));
    const detailed = await Promise.all(objects.map(async (object) => {
      const links = await ctx.db.query("objectLoot")
        .withIndex("by_object", (q) => q.eq("objectId", object._id)).collect();
      const loot = await Promise.all(links.map(async (link) => {
        const item = await ctx.db.get(link.lootId);
        return item ? { id: item._id, title: item.title, category: item.category, weight: item.weight } : null;
      }));
      return { ...object, loot: loot.filter(Boolean) };
    }));
    return {
      dossiers, objects: detailed.sort((a, b) => a.code.localeCompare(b.code)),
      teams: teams.map(({ _id, name, score, active, createdAt }) => ({ _id, name, score, active, createdAt })),
      config,
    };
  },
});


export const auctionOverview = query({
  args: { adminToken: v.string() },
  handler: async (ctx,args) => {
    await requireAdmin(ctx, args.adminToken);
    const auctions = await ctx.db.query("auctions").collect();
    const open = auctions.filter((auction)=>auction.status==="open").sort((a,b)=>a.endsAt-b.endsAt);
    return await Promise.all(open.map(async(auction)=>{
      const [seller,bidder,bids] = await Promise.all([
        ctx.db.get(auction.sellerTeamId),
        auction.highestBidderId ? ctx.db.get(auction.highestBidderId) : null,
        ctx.db.query("auctionBids").withIndex("by_auction",(q)=>q.eq("auctionId",auction._id)).collect(),
      ]);
      return {
        id:auction._id, sellerName:seller?.name??"Команда",
        lotResourceCode:auction.lotResourceCode, lotAmount:auction.lotAmount,
        bidResourceCode:auction.bidResourceCode, highestBidAmount:auction.highestBidAmount??null,
        highestBidderName:bidder?.name??null, bidCount:bids.length, endsAt:auction.endsAt,
      };
    }));
  },
});

export const createObject = mutation({
  args: {
    adminToken: v.string(), code: v.string(), title: v.string(),
    kind: v.union(v.literal("cache"), v.literal("complex"), v.literal("archive"), v.literal("rare")),
    reward: v.optional(v.object({resourceCode:v.string(),amount:v.number()})),
    x: v.number(), y: v.number(), unique: v.boolean(), points: v.number(), fieldCode: v.string(),
    status: v.union(v.literal("available"), v.literal("locked")),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const code = args.code.trim().toUpperCase();
    const title = args.title.trim();
    if (!code || code.length > 20 || title.length < 2 || title.length > 100) throw new Error("Проверьте код и название объекта");
    if (args.x < 0 || args.x > 100 || args.y < 0 || args.y > 100) throw new Error("Координаты должны быть от 0 до 100");
    if (args.points < 0 || args.points > 1000) throw new Error("Некорректное количество очков");
    const fieldCode = args.fieldCode.trim().toUpperCase();
    if (fieldCode.length < 4 || fieldCode.length > 32) throw new Error("Полевой код должен содержать от 4 до 32 символов");
    const existing = await ctx.db.query("mapObjects").withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (existing) throw new Error("Такой код объекта уже существует");
    const reward=args.reward;
    if(reward){
      const r=await ctx.db.query("resourceTypes").withIndex("by_code",q=>q.eq("code",reward.resourceCode)).unique();
      if(!r?.active || !Number.isSafeInteger(reward.amount)||reward.amount<=0) throw new Error("Проверьте ресурс и размер награды");
    }
    return await ctx.db.insert("mapObjects", {
      ...(reward?{reward}:{}),
      code, fieldCodeHash: await digest(fieldCode), title, kind: args.kind, x: args.x, y: args.y, unique: args.unique,
      points: args.points, status: args.status, createdAt: Date.now(),
    });
  },
});

export const updateObject = mutation({
  args: {
    adminToken: v.string(), objectId: v.id("mapObjects"),
    title: v.optional(v.string()), x: v.optional(v.number()), y: v.optional(v.number()),
    unique: v.optional(v.boolean()), points: v.optional(v.number()),
    status: v.optional(v.union(v.literal("available"), v.literal("locked"), v.literal("taken"))),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const { adminToken, objectId, ...patch } = args;
    const object = await ctx.db.get(objectId);
    if (!object) throw new Error("Объект не найден");
    if (patch.x !== undefined && (patch.x < 0 || patch.x > 100)) throw new Error("X должен быть от 0 до 100");
    if (patch.y !== undefined && (patch.y < 0 || patch.y > 100)) throw new Error("Y должен быть от 0 до 100");
    if (patch.points !== undefined && (patch.points < 0 || patch.points > 1000)) throw new Error("Некорректные очки");
    await ctx.db.patch(objectId, patch);
    return { ok: true };
  },
});

export const addLoot = mutation({
  args: {
    adminToken: v.string(), objectId: v.id("mapObjects"), title: v.string(),
    category: v.union(v.literal("document"), v.literal("finance"), v.literal("identity"), v.literal("key"), v.literal("evidence"), v.literal("false_lead")),
    weight: v.number(), description: v.string(),
    documentContent: v.optional(v.string()), requiredBonusKeyCode: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const object = await ctx.db.get(args.objectId);
    if (!object) throw new Error("Объект не найден");
    if (args.title.trim().length < 2 || args.weight < 1 || args.weight > 12) throw new Error("Проверьте название и вес предмета");
    const lootId = await ctx.db.insert("lootItems", {
      title: args.title.trim(), category: args.category, weight: args.weight,
      description: args.description.trim().slice(0, 500),
      documentContent: args.documentContent?.trim().slice(0, 10000),
      requiredBonusKeyCode: args.requiredBonusKeyCode?.trim().toUpperCase(),
    });
    await ctx.db.insert("objectLoot", { objectId: args.objectId, lootId });
    return { lootId };
  },
});

export const setGameStatus = mutation({
  args: {
    adminToken: v.string(),
    title: v.string(),
    status: v.union(v.literal("setup"), v.literal("live"), v.literal("finished")),
    startsAt: v.number(), endsAt: v.number(), inventoryLimit: v.number(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    if (args.endsAt <= args.startsAt || args.inventoryLimit < 1 || args.inventoryLimit > 100) throw new Error("Проверьте даты и лимит инвентаря");
    const current = await getSingleGameConfig(ctx);
    const value = { title: args.title.trim(), status: args.status, startsAt: args.startsAt, endsAt: args.endsAt, inventoryLimit: args.inventoryLimit };
    if (current) {
      if(current.finishEndsAt && (current.endsAt!==value.endsAt || (args.status==="finished" && Date.now()<current.finishEndsAt)))
        throw Error("Основной уровень и окно сбора уже настроены; не закрывайте игру до конца сбора");
      const allowed: Record<string, string[]> = {
        setup: ["setup", "live"],
        live: ["live", "finished"],
        finished: ["finished"],
      };
      if (!allowed[current.status]?.includes(args.status)) {
        throw new Error("Недопустимый переход статуса игры: разрешён только setup → live → finished");
      }
      if (current.mandatoryGps) {
        if (value.startsAt !== moscowConfig.startsAt || value.endsAt !== moscowConfig.endsAt || value.inventoryLimit !== moscowConfig.inventoryLimit) {
          throw new Error("Сохраните утверждённые время игры №343 и лимит инвентаря");
        }
        if (args.status === "live") {
          const points = await ctx.db.query("mapObjects").collect();
          const checked = new Set(points.filter(p => p.field).map(p => p.code));
          const expedition=await ctx.db.query("expeditionRules").withIndex("by_game",q=>q.eq("gameId",current._id)).unique();
          const validNew=expedition?.points.length===60&&expedition.points.every(p=>points.some(o=>o._id===p.id&&o.field&&o.fieldCodeHash&&o.status==="available"));
          if (!(validNew||(!current.finishEndsAt&&moscow.every(p=>checked.has(p.code)))))
            throw Error("Сначала загрузите 60 проверенных точек и настройте новое досье");
          if((expedition||current.finishEndsAt)&&!current.finishTarget)throw Error("Укажите координаты общего финиша");
          if(current.finishEndsAt){
            if(!expedition||expedition.points.filter(p=>p.item).length!==12)throw Error("Настройте 12 предметов для основного уровня");
            const links=await ctx.db.query("encounterTeamLinks").withIndex("by_game_team",q=>q.eq("encounterGameId",moscowId)).collect();
            const verified=links.filter(link=>link.status==="verified");
            const roster=await ctx.db.query("moscowRosters").withIndex("by_game",q=>q.eq("gameId",moscowId)).unique();
            const expected=roster?.slots.filter(slot=>slot.tid)??[];
            const teams=await Promise.all(verified.map(link=>ctx.db.get(link.teamId)));
            if(expected.length!==6||verified.length!==6||new Set(verified.map(link=>link.teamId)).size!==6||
              expected.some(slot=>!verified.some((link,i)=>link.encounterTeamId===slot.tid&&teams[i]?.active&&teams[i]?.name===slot.name)))
              throw Error("Для запуска нужны шесть активных команд, точно совпадающих с составом №343");

          }
        }
      }
      const settled = await ctx.db.query("settlementResults").collect();
      if (settled.some((row) => row.gameConfigId === current._id) &&
          (value.title !== current.title ||
           value.status !== current.status ||
           value.startsAt !== current.startsAt ||
           value.endsAt !== current.endsAt ||
           value.inventoryLimit !== current.inventoryLimit)) {
        throw new Error("Игровая сессия с зафиксированными итогами неизменяема");
      }
      if (current.status === "live" && args.status === "finished") {
        for(const pass of await ctx.db.query("gpsAdmissions").collect())await ctx.db.delete(pass._id);
        const sharedLocations = await ctx.db.query("playerLocations").collect();
        for (const location of sharedLocations) await ctx.db.delete(location._id);
      }
      if(current.status==="setup"&&args.status==="live"){
        const cutoff=finalMarketCutoff(current);
        if(cutoff!==null){
          await ctx.scheduler.runAt(cutoff,internal.finish.unwindMarket,{gameId:current._id});
          await ctx.scheduler.runAt(current.endsAt,internal.finish.freezeCapital,{gameId:current._id});
        }
      }
      await ctx.db.patch(current._id, value);
    } else {
      if (args.status !== "setup") throw new Error("Новая игровая сессия должна начинаться со статуса setup");
      await ctx.db.insert("gameConfig", value);
    }
    return { ok: true };
  },
});

export const setTeamActive = mutation({
  args: { adminToken: v.string(), teamId: v.id("teams"), active: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const team = await ctx.db.get(args.teamId);
    if (!team) throw new Error("Команда не найдена");
    await ctx.db.patch(args.teamId, { active: args.active });
    return { ok: true };
  },
});

// Settlement rules are versioned and immutable after locking.
export const createSettlementRule = mutation({
  args: {
    adminToken: v.string(),
    version: v.number(),
    primaryResourceCode: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    if (!Number.isSafeInteger(args.version) || args.version <= 0) {
      throw new Error("Версия правил должна быть положительным целым числом");
    }
    const games = await ctx.db.query("gameConfig").collect();
    if (games.length !== 1 || games[0].status !== "setup") {
      throw new Error("Правила итогового расчёта можно создавать только при одной игре в статусе setup");
    }
    const code = args.primaryResourceCode.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,24}$/.test(code)) throw new Error("Некорректный код основного ресурса");
    const existing = await ctx.db.query("settlementRules")
      .withIndex("by_version", (q) => q.eq("version", args.version)).unique();
    if (existing) throw new Error("Такая версия правил уже существует");
    const resource = await ctx.db.query("resourceTypes")
      .withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (!resource || !resource.active || resource.role !== "primary") {
      throw new Error("Выбранный ресурс не отмечен как активный основной ресурс");
    }
    const primaryResources = (await ctx.db.query("resourceTypes").collect())
      .filter((item) => item.active && item.role === "primary");
    if (primaryResources.length !== 1 || primaryResources[0].code !== code) {
      throw new Error("В системе должен быть ровно один активный основной ресурс");
    }
    const now = Date.now();
    const ruleId = await ctx.db.insert("settlementRules", {
      version: args.version,
      status: "draft",
      primaryResourceCode: code,
      resourceValues: [{ resourceCode: code, numerator: 1, denominator: 1 }],
      effectiveAt: now,
      createdAt: now,
    });
    await ctx.db.insert("actionLog", {
      action: "settlement_rule_created",
      detail: `Создан черновик правил итогового расчёта v${args.version}, ресурс ${code}, коэффициент 1:1`,
      createdAt: now,
    });
    return { ok: true, ruleId, version: args.version, status: "draft" as const };
  },
});

export const lockSettlementRule = mutation({
  args: { adminToken: v.string(), version: v.number() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const rule = await ctx.db.query("settlementRules")
      .withIndex("by_version", (q) => q.eq("version", args.version)).unique();
    if (!rule) throw new Error("Правило расчёта не найдено");
    if (rule.status === "locked") return { ok: true, duplicate: true, status: "locked" as const };
    if (rule.status !== "draft") throw new Error("Заблокировать можно только черновик правил");
    const games = await ctx.db.query("gameConfig").collect();
    if (games.length !== 1 || games[0].status !== "setup") {
      throw new Error("Правила итогового расчёта нужно заблокировать до начала игры");
    }
    if (!rule.primaryResourceCode || rule.resourceValues.length !== 1) {
      throw new Error("Правило должно содержать ровно один явно выбранный основной ресурс");
    }
    const value = rule.resourceValues[0];
    if (value.resourceCode !== rule.primaryResourceCode || value.numerator !== 1 || value.denominator !== 1) {
      throw new Error("Для первой версии разрешён только основной ресурс с коэффициентом 1:1");
    }
    const resource = await ctx.db.query("resourceTypes")
      .withIndex("by_code", (q) => q.eq("code", rule.primaryResourceCode)).unique();
    if (!resource || !resource.active || resource.role !== "primary") {
      throw new Error("Основной ресурс отсутствует, отключён или имеет неверную роль");
    }
    const primaryResources = (await ctx.db.query("resourceTypes").collect())
      .filter((item) => item.active && item.role === "primary");
    if (primaryResources.length !== 1 || primaryResources[0].code !== rule.primaryResourceCode) {
      throw new Error("В системе должен быть ровно один активный основной ресурс");
    }
    await ctx.db.patch(rule._id, { status: "locked" });
    await ctx.db.insert("actionLog", {
      action: "settlement_rule_locked",
      detail: `Правила итогового расчёта v${args.version} заблокированы; ресурс ${rule.primaryResourceCode}, коэффициент 1:1`,
      createdAt: Date.now(),
    });
    return { ok: true, duplicate: false, status: "locked" as const };
  },
});

export const runSettlement = mutation({
  args: { adminToken: v.string(), rulesVersion: v.number() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const configs = await ctx.db.query("gameConfig").collect();
    if (configs.length !== 1) throw new Error("Для расчёта должна существовать ровно одна игровая сессия");
    const game = configs[0];
    if (game.status !== "finished") throw new Error("Итоговый расчёт разрешён только после завершения игры");

    const rule = await ctx.db.query("settlementRules")
      .withIndex("by_version", (q) => q.eq("version", args.rulesVersion)).unique();
    if (!rule || rule.status !== "locked") throw new Error("Для расчёта нужны существующие заблокированные правила");
    if (!rule.primaryResourceCode || rule.resourceValues.length !== 1) {
      throw new Error("Правило расчёта не содержит ровно один основной ресурс");
    }
    const value = rule.resourceValues[0];
    if (value.resourceCode !== rule.primaryResourceCode || value.numerator !== 1 || value.denominator !== 1) {
      throw new Error("Недопустимая конфигурация правила: разрешён только расчёт 1:1");
    }
    const resource = await ctx.db.query("resourceTypes")
      .withIndex("by_code", (q) => q.eq("code", rule.primaryResourceCode)).unique();
    if (!resource || !resource.active || resource.role !== "primary") {
      throw new Error("Основной ресурс правила отсутствует, отключён или имеет неверную роль");
    }

    const teams = await ctx.db.query("teams").collect();
    const existing = await ctx.db.query("settlementResults")
      .withIndex("by_game_version_team", (q) => q.eq("gameConfigId", game._id).eq("rulesVersion", args.rulesVersion))
      .collect();
    if (existing.length > 0) {
      if (existing.length !== teams.length) {
        throw new Error("Обнаружен неполный ранее созданный расчёт; требуется аудит, повторная запись запрещена");
      }
      const existingTeamIds = new Set(existing.map((row) => row.teamId));
      if (teams.some((team) => !existingTeamIds.has(team._id))) {
        throw new Error("Состав команд изменился после фиксации итогов; повторный расчёт запрещён");
      }
      return {
        ok: true, duplicate: true, rulesVersion: args.rulesVersion,
        gameConfigId: game._id, teamCount: existing.length,
        totalScore: existing.reduce((sum, row) => sum + row.totalScore, 0),
        settledAt: Math.max(...existing.map((row) => row.settledAt)),
      };
    }

    const [openAuctions, pendingTrades] = await Promise.all([
      ctx.db.query("auctions").withIndex("by_status_end", (q) => q.eq("status", "open")).collect(),
      ctx.db.query("tradeOffers").withIndex("by_status", (q) => q.eq("status", "pending")).collect(),
    ]);
    if (openAuctions.length > 0 || pendingTrades.length > 0) {
      throw new Error("Итоговый расчёт невозможен: сначала закройте все открытые аукционы и завершите или отмените торговые предложения");
    }

    const now = Date.now();
    const results: Array<{ teamId: typeof teams[number]["_id"]; totalScore: number; balance: number }> = [];
    for (const team of teams) {
      const balance = await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", team._id).eq("resourceCode", rule.primaryResourceCode!))
        .unique();
      const amount = balance?.amount ?? 0;
      if (!Number.isSafeInteger(amount) || amount < 0) {
        throw new Error(`Некорректный остаток основного ресурса у команды «${team.name}»`);
      }
      // The approved first-version formula is exactly 1:1, with no rounding or bonuses.
      results.push({ teamId: team._id, totalScore: amount, balance: amount });
    }

    for (const result of results) {
      await ctx.db.insert("settlementResults", {
        teamId: result.teamId,
        gameConfigId: game._id,
        rulesVersion: args.rulesVersion,
        totalScore: result.totalScore,
        breakdown: [{
          label: `Остаток основного ресурса ${rule.primaryResourceCode}`,
          quantity: result.balance,
          points: result.totalScore,
        }],
        settledAt: now,
      });
    }
    await ctx.db.insert("actionLog", {
      action: "settlement_completed",
      detail: `Зафиксированы итоги игры «${game.title}»: версия правил v${args.rulesVersion}; команд ${results.length}; сумма результата ${results.reduce((sum, row) => sum + row.totalScore, 0)}`,
      createdAt: now,
    });
    return {
      ok: true, duplicate: false, rulesVersion: args.rulesVersion,
      gameConfigId: game._id, teamCount: results.length,
      totalScore: results.reduce((sum, row) => sum + row.totalScore, 0),
      settledAt: now,
    };
  },
});

export const settlementOverview = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const games = await ctx.db.query("gameConfig").collect();
    const allResources = await ctx.db.query("resourceTypes").collect();
    const resources = allResources.filter((resource) => resource.active && resource.role === "primary")
      .map((resource) => ({ code: resource.code, name: resource.name }));
    const specialResources = allResources.filter((resource) => resource.active && resource.role === "special")
      .map((resource) => ({ code: resource.code, name: resource.name }));
    const bankRates = await ctx.db.query("bankRates").collect();
    const rules = await ctx.db.query("settlementRules").collect();
    const results = await ctx.db.query("settlementResults").collect();
    const gameId = games.length === 1 ? games[0]._id : null;
    const gameResults = gameId
      ? results.filter((result) => result.gameConfigId === gameId)
      : [];
    return {
      game: games.length === 1 ? { id: games[0]._id, title: games[0].title, status: games[0].status } : null,
      gameCount: games.length,
      teams: (await ctx.db.query("teams").collect()).map(({ _id, name, active }) => ({ id: _id, name, active })),
      resources,
      specialResources,
      bankRates: bankRates.sort((a, b) => b.version - a.version),
      rules: rules.sort((a, b) => b.version - a.version),
      results: (await Promise.all(gameResults.map(async (result) => ({
        teamId: result.teamId,
        teamName: (await ctx.db.get(result.teamId))?.name ?? "Команда удалена",
        totalScore: result.totalScore,
        rulesVersion: result.rulesVersion,
        settledAt: result.settledAt,
      })))).sort((a, b) => b.totalScore - a.totalScore),
    };
  },
});



// Bank rates are versioned; only a new version may change the course.
export const createBankRate = mutation({
  args: {
    adminToken: v.string(),
    version: v.number(),
    fromResource: v.string(),
    toResource: v.string(),
    rateNumerator: v.number(),
    rateDenominator: v.number(),
    effectiveFrom: v.number(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    if (!Number.isSafeInteger(args.version) || args.version <= 0) throw new Error("Версия курса должна быть положительным целым числом");
    if (!Number.isSafeInteger(args.rateNumerator) || args.rateNumerator <= 0 ||
        !Number.isSafeInteger(args.rateDenominator) || args.rateDenominator <= 0) {
      throw new Error("Числитель и знаменатель курса должны быть положительными целыми числами");
    }
    if (!Number.isSafeInteger(args.effectiveFrom) || args.effectiveFrom < Date.now()) {
      throw new Error("Дата начала действия курса должна быть в будущем");
    }
    const fromCode = args.fromResource.trim().toUpperCase();
    const toCode = args.toResource.trim().toUpperCase();
    if (fromCode === toCode) throw new Error("Нельзя обменивать ресурс на самого себя");
    const duplicate = await ctx.db.query("bankRates")
      .withIndex("by_version", (q) => q.eq("version", args.version)).unique();
    if (duplicate) throw new Error("Такая версия курса уже существует");
    const [from, to] = await Promise.all([
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", fromCode)).unique(),
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", toCode)).unique(),
    ]);
    if (!from || !from.active || from.role !== "primary" || !from.bankable ||
        !to || !to.active || to.role !== "special") {
      throw new Error("Банк первой версии допускает только основной ресурс → специальный ресурс");
    }
    const activePrimaryResources = (await ctx.db.query("resourceTypes").collect())
      .filter((resource) => resource.active && resource.role === "primary");
    if (activePrimaryResources.length !== 1 || activePrimaryResources[0].code !== fromCode) {
      throw new Error("В системе должен быть ровно один активный основной ресурс, выбранный для банка");
    }
    const activeRates = (await ctx.db.query("bankRates").collect()).filter((rate) => rate.active);
    if (activeRates.some((rate) => rate.fromResource === fromCode && rate.toResource === toCode &&
        (rate.effectiveTo === undefined || rate.effectiveTo > args.effectiveFrom))) {
      throw new Error("Для этой пары уже есть активный курс; сначала завершите его отдельной операцией");
    }
    const now = Date.now();
    const rateId = await ctx.db.insert("bankRates", {
      version: args.version, fromResource: fromCode, toResource: toCode,
      rateNumerator: args.rateNumerator, rateDenominator: args.rateDenominator,
      feeBasisPoints: 0, effectiveFrom: args.effectiveFrom, active: true,
    });
    await ctx.db.insert("actionLog", {
      action: "bank_rate_created",
      detail: `Создан курс банка v${args.version}: ${fromCode} → ${toCode}, ${args.rateNumerator}/${args.rateDenominator}, без комиссии`,
      createdAt: now,
    });
    return { ok: true, rateId, version: args.version };
  },
});

export const closeBankRate = mutation({
  args: { adminToken: v.string(), version: v.number(), effectiveTo: v.number() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    if (!Number.isSafeInteger(args.effectiveTo) || args.effectiveTo <= Date.now()) {
      throw new Error("Дата завершения курса должна быть в будущем");
    }
    const rate = await ctx.db.query("bankRates")
      .withIndex("by_version", (q) => q.eq("version", args.version)).unique();
    if (!rate || !rate.active) throw new Error("Активный курс не найден");
    if (args.effectiveTo <= rate.effectiveFrom) throw new Error("Дата завершения должна быть позже начала курса");
    // Keep the version active in storage; effectiveTo controls the exact cutoff without rewriting history.
    await ctx.db.patch(rate._id, { effectiveTo: args.effectiveTo });
    await ctx.db.insert("actionLog", {
      action: "bank_rate_closed",
      detail: `Курс банка v${args.version} закрыт с ${new Date(args.effectiveTo).toISOString()}`,
      createdAt: Date.now(),
    });
    return { ok: true };
  },
});


export const createResource = mutation({
  args: {
    adminToken: v.string(), code: v.string(), name: v.string(), unit: v.string(),
    role: v.union(v.literal("primary"), v.literal("special")),
    transferable: v.boolean(), bankable: v.boolean(), convertible: v.boolean(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const game = await getSingleGameConfig(ctx);
    if (!game || game.status !== "setup") throw new Error("Создавать ресурсы можно только до старта игры");
    const code = args.code.trim().toUpperCase(), name = args.name.trim(), unit = args.unit.trim();
    if (!/^[A-Z0-9_-]{2,24}$/.test(code) || name.length < 2 || unit.length < 1) {
      throw new Error("Проверьте код, название и единицу ресурса");
    }
    const duplicate = await ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (duplicate) throw new Error("Ресурс с таким кодом уже существует");
    if (args.role === "primary") {
      const currentPrimary = (await ctx.db.query("resourceTypes").collect())
        .some((resource) => resource.active && resource.role === "primary");
      if (currentPrimary) throw new Error("Основной ресурс уже существует; в системе должен быть один");
      if (!args.bankable) throw new Error("Основной ресурс должен быть доступен для банка");
    }
    const resourceId = await ctx.db.insert("resourceTypes", {
      code, name, unit, role: args.role, transferable: args.transferable,
      bankable: args.bankable, convertible: args.convertible, active: true,
    });
    await ctx.db.insert("actionLog", {
      action: "resource_created", detail: `Создан ресурс ${code} с ролью ${args.role}`, createdAt: Date.now(),
    });
    return { ok: true, resourceId };
  },
});

export const setInitialBalance = mutation({
  args: {
    adminToken: v.string(), teamId: v.id("teams"), resourceCode: v.string(),
    amount: v.number(), idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const game = await ctx.db.query("gameConfig").first();
    if (!game || game.status !== "setup") throw new Error("Стартовые балансы можно задавать только до старта игры");
    if (!Number.isSafeInteger(args.amount) || args.amount < 0) throw new Error("Стартовый баланс должен быть целым неотрицательным числом");
    const key = args.idempotencyKey.trim();
    if (key.length < 8 || key.length > 120) throw new Error("Некорректный ключ операции");
    const code = args.resourceCode.trim().toUpperCase();
    const [team, resource] = await Promise.all([
      ctx.db.get(args.teamId),
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", code)).unique(),
    ]);
    if (!team || !team.active || !resource || !resource.active) throw new Error("Команда или ресурс не найдены/отключены");
    const prior = await ctx.db.query("economyLedger").withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    const tradeCollision = await ctx.db.query("tradeOffers")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    if (tradeCollision) throw new Error("Ключ идемпотентности уже использован для другой операции");
    if (prior) {
      if (prior.kind !== "admin_adjustment" || prior.toTeamId !== team._id ||
          prior.resourceCode !== code || prior.amount !== args.amount) {
        throw new Error("Ключ идемпотентности уже использован для другой операции");
      }
      return { ok: true, duplicate: true };
    }
    const balance = await ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", team._id).eq("resourceCode", code)).unique();
    if (balance) throw new Error("Стартовый баланс уже задан; перезапись запрещена");
    const now = Date.now();
    await ctx.db.insert("teamBalances", { teamId: team._id, resourceCode: code, amount: args.amount, updatedAt: now });
    await ctx.db.insert("economyLedger", {
      kind: "admin_adjustment", resourceCode: code, amount: args.amount,
      toTeamId: team._id, actor: "admin", reason: "Начальный баланс до старта игры",
      idempotencyKey: key, createdAt: now,
    });
    await ctx.db.insert("actionLog", {
      teamId: team._id, action: "initial_balance_set",
      detail: `Установлен стартовый баланс ${args.amount} ${code}`, createdAt: now,
    });
    return { ok: true, duplicate: false };
  },
});

export const createStoreItem = mutation({
  args: {
    adminToken: v.string(), code: v.string(), title: v.string(), description: v.string(),
    priceResourceCode: v.string(), priceAmount: v.number(),
    rewardResourceCode: v.string(), rewardAmount: v.number(),
    stockLimit: v.optional(v.number()), perTeamLimit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const game = await ctx.db.query("gameConfig").first();
    if (!game || game.status !== "setup") throw new Error("Каталог можно менять только до старта игры");
    const code = args.code.trim().toUpperCase();
    const title = args.title.trim(), description = args.description.trim();
    const priceResourceCode = args.priceResourceCode.trim().toUpperCase();
    const rewardResourceCode = args.rewardResourceCode.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,24}$/.test(code) || title.length < 2 || title.length > 80 ||
        description.length > 500 || priceResourceCode === rewardResourceCode) {
      throw new Error("Проверьте код, название, описание и ресурсы товара");
    }
    if (!Number.isSafeInteger(args.priceAmount) || args.priceAmount <= 0 ||
        !Number.isSafeInteger(args.rewardAmount) || args.rewardAmount <= 0) {
      throw new Error("Цена и награда должны быть положительными целыми числами");
    }
    if (args.stockLimit !== undefined && (!Number.isSafeInteger(args.stockLimit) || args.stockLimit <= 0)) {
      throw new Error("Ограничение запаса должно быть положительным целым числом");
    }
    if (args.perTeamLimit !== undefined && (!Number.isSafeInteger(args.perTeamLimit) || args.perTeamLimit <= 0)) {
      throw new Error("Лимит на команду должен быть положительным целым числом");
    }
    if (await ctx.db.query("storeCatalog").withIndex("by_code", (q) => q.eq("code", code)).unique()) {
      throw new Error("Товар с таким кодом уже существует");
    }
    const [price, reward] = await Promise.all([
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", priceResourceCode)).unique(),
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", rewardResourceCode)).unique(),
    ]);
    if (!price?.active || !reward?.active) throw new Error("Укажите два существующих активных ресурса");
    return await ctx.db.insert("storeCatalog", {
      code, title, description, priceResourceCode, priceAmount: args.priceAmount,
      rewardResourceCode, rewardAmount: args.rewardAmount,
      stockLimit: args.stockLimit, perTeamLimit: args.perTeamLimit,
      stockSold: 0, active: true, createdAt: Date.now(),
    });
  },
});


export const storeCatalogOverview = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const items = await ctx.db.query("storeCatalog").collect();
    return await Promise.all(items.sort((a,b)=>a.title.localeCompare(b.title)).map(async (item) => {
      const [price, reward] = await Promise.all([
        ctx.db.query("resourceTypes").withIndex("by_code", (q)=>q.eq("code",item.priceResourceCode)).unique(),
        ctx.db.query("resourceTypes").withIndex("by_code", (q)=>q.eq("code",item.rewardResourceCode)).unique(),
      ]);
      return {
        ...item, remaining: item.stockLimit === undefined ? null : Math.max(0,item.stockLimit-item.stockSold),
        priceResourceName: price?.name ?? item.priceResourceCode,
        rewardResourceName: reward?.name ?? item.rewardResourceCode,
      };
    }));
  },
});

export const setStoreItemActive = mutation({
  args: { adminToken: v.string(), itemId: v.id("storeCatalog"), active: v.boolean() },
  handler: async (ctx,args) => {
    await requireAdmin(ctx, args.adminToken);
    const game = await ctx.db.query("gameConfig").first();
    if (!game || game.status !== "setup") throw new Error("Каталог можно менять только до старта игры");
    const item = await ctx.db.get(args.itemId);
    if (!item) throw new Error("Товар не найден");
    await ctx.db.patch(item._id,{active:args.active});
    await ctx.db.insert("actionLog",{
      action:"store_item_status",detail:`Товар ${item.code}: ${args.active?"в продаже":"снят с продажи"}`,createdAt:Date.now(),
    });
    return {ok:true};
  },
});



/** Organizer-only live dispatch feed. Returns only the latest voluntarily shared points. */
export const liveDispatch = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const configs = await ctx.db.query("gameConfig").collect();
    const config = configs.length === 1 ? configs[0] : null;
    const now = Date.now();
    if (!config || config.status !== "live" || now < config.startsAt-(config.mandatoryGps?600000:0) || now >= config.endsAt) {
      return { active: false, gameTitle: config?.title ?? null, players: [] };
    }
    // A manually shared point is considered current for ten minutes only.
    const [locations, teams, allPlayers] = await Promise.all([
      ctx.db.query("playerLocations").collect(),
      ctx.db.query("teams").collect(),
      ctx.db.query("players").collect(),
    ]);
    const activeTeams = teams.filter((team) => team.active);
    const activePlayers = allPlayers.filter((player) => player.active && activeTeams.some((team) => team._id === player.teamId));
    const currentLocations = locations.filter((location) => Math.min(location.measuredAt,location.receivedAt) > now - 10 * 60_000);
    const players = await Promise.all(currentLocations.map(async (location) => {
      const player = activePlayers.find(p=>p._id===location.playerId && p.teamId===location.teamId);
      const team = activeTeams.find(t=>t._id===location.teamId);
      if (!player?.active || !team?.active) return null;
      return {
        playerId: player._id, playerName: player.displayName, teamId: team._id, teamName: team.name,
        latitude: location.latitude, longitude: location.longitude, accuracy: location.accuracy,
        measuredAt: location.measuredAt, receivedAt: location.receivedAt,
        signalStatus: Math.min(location.measuredAt,location.receivedAt) >= now - 2 * 60_000 ? "fresh" as const : "aging" as const,
      };
    }));
    const visiblePlayers = players.filter((player): player is NonNullable<typeof player> => player !== null)
      .sort((a, b) => a.teamName.localeCompare(b.teamName) || a.playerName.localeCompare(b.playerName));
    const teamSummary = activeTeams.map((team) => {
      const teamPlayers = activePlayers.filter((player) => player.teamId === team._id);
      const points = visiblePlayers.filter((player) => player.teamId === team._id);
      const lastReceivedAt = points.reduce<number | null>((latest, point) =>
        latest === null || point.receivedAt > latest ? point.receivedAt : latest, null);
      return {
        teamId: team._id, teamName: team.name, activePlayerCount: teamPlayers.length,
        sharingPlayerCount: points.length, lastReceivedAt,
        signalStatus: points.length === 0 ? "none" as const :
          points.some((point) => point.signalStatus === "fresh") ? "fresh" as const : "aging" as const,
      };
    }).sort((a, b) => a.teamName.localeCompare(b.teamName));
    const passes=config.mandatoryGps?await ctx.db.query("gpsAdmissions").collect():[];
    const admitted=new Set(passes.filter(p=>p.game===config._id).map(p=>p.player));
    return { active:true,gameTitle:config.title,players:visiblePlayers,teams:teamSummary,
      mandatoryGps:Boolean(config.mandatoryGps),startsAt:config.startsAt,
      serverNow:now,endsAt:config.endsAt,
      roster:activePlayers.map(p=>({playerId:p._id,playerName:p.displayName,teamId:p.teamId,...(config.mandatoryGps?{hasPass:admitted.has(p._id)}:{})})) };
  },
});


// Organizer-only audit feed. It reports persisted actions, not inferred activity.
export const activityLog = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const [fieldRows, economyRows] = await Promise.all([
      ctx.db.query("actionLog").withIndex("by_created").order("desc").take(100),
      ctx.db.query("economyLedger").withIndex("by_created").order("desc").take(100),
    ]);
    const fieldEvents = await Promise.all(fieldRows.map(async (row) => {
      const [team, object] = await Promise.all([
        row.teamId ? ctx.db.get(row.teamId) : null,
        row.objectId ? ctx.db.get(row.objectId) : null,
      ]);
      return {
        id: `field:${row._id}`, action: row.action, detail: row.detail,
        createdAt: row.createdAt, teamId: row.teamId ?? null,
        teamName: team?.name ?? null, objectCode: object?.code ?? null,
        eventType: "field" as const,
      };
    }));
    const economyEvents = await Promise.all(economyRows.map(async (row) => {
      const [fromTeam, toTeam] = await Promise.all([
        row.fromTeamId ? ctx.db.get(row.fromTeamId) : null,
        row.toTeamId ? ctx.db.get(row.toTeamId) : null,
      ]);
      const team = fromTeam ?? toTeam;
      const direction = fromTeam && toTeam
        ? `${fromTeam.name} → ${toTeam.name}`
        : team?.name ?? row.actor;
      return {
        id: `economy:${row._id}`,
        action: `economy:${row.kind}`,
        detail: `${direction}: ${row.amount} ${row.resourceCode}. ${row.reason}`,
        createdAt: row.createdAt,
        teamId: team?._id ?? null,
        teamName: team?.name ?? null,
        objectCode: null,
        eventType: "economy" as const,
      };
    }));
    return [...fieldEvents, ...economyEvents]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 100);
  },
});


/**
 * Encounter roster bridge. Encounter participant IDs are imported by the
 * organizer-side poller; this endpoint deliberately exposes only local team
 * identities and existing links to an authenticated organizer.
 */
export const encounterLinkOverview = query({
  args: { adminToken: v.string(), encounterGameId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const gameId = args.encounterGameId.trim();
    if (!/^[0-9]{1,20}$/.test(gameId)) throw new Error("Некорректный ID игры Encounter");
    const [teams, links] = await Promise.all([
      ctx.db.query("teams").collect(),
      ctx.db.query("encounterTeamLinks").collect(),
    ]);
    const activeTeams = teams.filter((team) => team.active)
      .sort((a, b) => a.name.localeCompare(b.name, "ru"));
    const gameLinks = links.filter((link) => link.encounterGameId === gameId);
    return {
      encounterGameId: gameId,
      teams: activeTeams.map((team) => ({
        teamId: team._id,
        name: team.name,
        linked: gameLinks.some((link) => link.teamId === team._id && link.status === "verified"),
      })),
      links: await Promise.all(gameLinks.map(async (link) => {
        const team = await ctx.db.get(link.teamId);
        return {
          id: link._id,
          encounterTeamId: link.encounterTeamId,
          teamId: link.teamId,
          teamName: team?.name ?? "(команда удалена)",
          status: link.status,
          linkedAt: link.linkedAt,
          verifiedAt: link.verifiedAt ?? null,
        };
      })),
    };
  },
});

/** Create an app team from an authenticated organizer session; no reusable team secret is exposed. */
export const createTeam = mutation({
  args: { adminToken: v.string(), name: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const name = args.name.trim();
    if (name.length < 2 || name.length > 40) {
      throw new Error("Название команды должно содержать от 2 до 40 символов");
    }
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const privateToken = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const sessionToken = await digest(privateToken);
    const duplicate = await ctx.db.query("teams")
      .withIndex("by_session_token", (q) => q.eq("sessionToken", sessionToken)).unique();
    if (duplicate) throw new Error("Не удалось создать уникальную команду, повторите попытку");
    const teamId = await ctx.db.insert("teams", {
      name, sessionToken, score: 0, createdAt: Date.now(), active: true,
    });
    await ctx.db.insert("actionLog", {
      action: "team_created_by_admin",
      detail: `Создана команда приложения «${name}»`,
      createdAt: Date.now(),
    });
    return { teamId, name };
  },
});

/** Organizer confirms a one-to-one mapping between an Encounter team and an app team. */
export const linkEncounterTeam = mutation({
  args: {
    adminToken: v.string(),
    encounterGameId: v.string(),
    encounterTeamId: v.string(),
    teamId: v.id("teams"),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const gameId = args.encounterGameId.trim();
    const encounterTeamId = args.encounterTeamId.trim();
    if (!/^[0-9]{1,20}$/.test(gameId) || !/^[0-9]{1,20}$/.test(encounterTeamId)) {
      throw new Error("ID игры и ID команды Encounter должны быть положительными числами");
    }
    const team = await ctx.db.get(args.teamId);
    if (!team || !team.active) throw new Error("Команда приложения не найдена или отключена");

    const [sameEncounter, sameAppTeam] = await Promise.all([
      ctx.db.query("encounterTeamLinks")
        .withIndex("by_game_team", (q) => q.eq("encounterGameId", gameId).eq("encounterTeamId", encounterTeamId))
        .unique(),
      ctx.db.query("encounterTeamLinks")
        .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
        .collect(),
    ]);
    if (sameEncounter && sameEncounter.status !== "revoked") {
      if (sameEncounter.teamId !== args.teamId) {
        throw new Error("Эта команда Encounter уже связана с другой командой приложения");
      }
      if (sameEncounter.status === "verified") return { ok: true, duplicate: true };
    }
    const conflicting = sameAppTeam.find((link) =>
      link.encounterGameId === gameId &&
      link.encounterTeamId !== encounterTeamId &&
      link.status === "verified"
    );
    if (conflicting) throw new Error("Команда приложения уже связана с другой командой этой игры Encounter");

    const now = Date.now();
    if (sameEncounter) {
      await ctx.db.patch(sameEncounter._id, {
        teamId: args.teamId, status: "verified", linkedAt: now, verifiedAt: now,
      });
    } else {
      await ctx.db.insert("encounterTeamLinks", {
        encounterGameId: gameId, encounterTeamId, teamId: args.teamId,
        status: "verified", linkedAt: now, verifiedAt: now,
      });
    }
    await ctx.db.insert("actionLog", {
      teamId: args.teamId, action: "encounter_team_linked",
      detail: `Связана команда Encounter ${gameId}/${encounterTeamId} с командой приложения ${team.name}`,
      createdAt: now,
    });
    return { ok: true, duplicate: false };
  },
});

/** Revoke a mapping without deleting its audit history. */
export const revokeEncounterTeamLink = mutation({
  args: { adminToken: v.string(), linkId: v.id("encounterTeamLinks") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const link = await ctx.db.get(args.linkId);
    if (!link) throw new Error("Связь Encounter не найдена");
    if (link.status === "revoked") return { ok: true, duplicate: true };
    await ctx.db.patch(link._id, { status: "revoked" });
    await ctx.db.insert("actionLog", {
      teamId: link.teamId, action: "encounter_team_link_revoked",
      detail: `Отозвана связь Encounter ${link.encounterGameId}/${link.encounterTeamId}`,
      createdAt: Date.now(),
    });
    return { ok: true, duplicate: false };
  },
});

/** Explicitly move an existing Encounter mapping to another app team, preserving the row and audit history. */
export const reassignEncounterTeamLink = mutation({
  args: {
    adminToken: v.string(),
    linkId: v.id("encounterTeamLinks"),
    teamId: v.id("teams"),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const link = await ctx.db.get(args.linkId);
    if (!link || link.status !== "verified") {
      throw new Error("Можно переназначить только действующую подтверждённую связь");
    }
    const team = await ctx.db.get(args.teamId);
    if (!team || !team.active) throw new Error("Новая команда приложения не найдена или отключена");
    if (link.teamId === args.teamId) return { ok: true, duplicate: true };

    const conflicts = await ctx.db.query("encounterTeamLinks")
      .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
      .collect();
    const conflict = conflicts.find((candidate) =>
      candidate._id !== link._id &&
      candidate.encounterGameId === link.encounterGameId &&
      candidate.status === "verified"
    );
    if (conflict) {
      throw new Error("Эта команда приложения уже связана с другой командой в данной игре Encounter");
    }

    const previousTeam = await ctx.db.get(link.teamId);
    const now = Date.now();
    await ctx.db.patch(link._id, { teamId: args.teamId, linkedAt: now, verifiedAt: now });
    await ctx.db.insert("actionLog", {
      teamId: args.teamId,
      action: "encounter_team_link_reassigned",
      detail: `Связь Encounter ${link.encounterGameId}/${link.encounterTeamId} переназначена: ${previousTeam?.name ?? "неизвестная команда"} → ${team.name}`,
      createdAt: now,
    });
    return { ok: true, duplicate: false };
  },
});

/** Issue a team-scoped bearer ticket only for an organizer-verified Encounter mapping. */
export const issueEncounterLaunchTicket = mutation({
  args: {
    adminToken: v.string(),
    encounterGameId: v.string(),
    encounterTeamId: v.string(),
    expiresInHours: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const gameId = args.encounterGameId.trim();
    const encounterTeamId = args.encounterTeamId.trim();
    if (!/^[0-9]{1,20}$/.test(gameId) || !/^[0-9]{1,20}$/.test(encounterTeamId)) {
      throw new Error("Некорректный ID игры или команды Encounter");
    }
    const link = await ctx.db.query("encounterTeamLinks")
      .withIndex("by_game_team", (q) => q.eq("encounterGameId", gameId).eq("encounterTeamId", encounterTeamId))
      .unique();
    if (!link || link.status !== "verified") throw new Error("Сначала подтвердите связь команды Encounter с командой приложения");
    const team = await ctx.db.get(link.teamId);
    if (!team || !team.active) throw new Error("Команда приложения отключена или не найдена");
    const hours = args.expiresInHours ?? 72;
    if (!Number.isFinite(hours) || hours < 1 || hours > 168) throw new Error("Срок действия должен быть от 1 до 168 часов");
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const ticket = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const now = Date.now();
    const config=await getSingleGameConfig(ctx);
    const deadline=now+hours*3600000;
    if(config?.mandatoryGps){
      if(gameId!==moscowId||config.status==="finished"||config.endsAt<=now)throw Error("Проверьте игру и время");
      if(deadline<(config.finishEndsAt??config.endsAt))throw Error("Ссылка истечёт до финиша. Выпустите её ближе к старту.");
      const roster=await ctx.db.query("moscowRosters").withIndex("by_game",q=>q.eq("gameId",moscowId)).unique();
      if(!roster?.slots.some(s=>s.tid===encounterTeamId&&s.name===team.name))throw Error("Команда не совпадает с реестром");
    }
    const expiresAt=config?.mandatoryGps?(config.finishEndsAt??config.endsAt):deadline;
    await ctx.db.insert("encounterLaunchTickets", {
      tokenHash: await digest(ticket), encounterGameId: gameId, encounterTeamId,
      teamId: team._id, createdAt: now, expiresAt,
    });
    await ctx.db.insert("actionLog", {
      teamId: team._id, action: "encounter_launch_ticket_issued",
      detail: `Создана ссылка запуска Encounter ${gameId}/${encounterTeamId}, действует до ${new Date(expiresAt).toISOString()}`,
      createdAt: now,
    });
    return { ok: true, ticket, expiresAt, teamName: team.name, encounterGameId: gameId, encounterTeamId };
  },
});

/** Revoke one launch ticket by its database ID; existing device sessions remain separate. */
export const revokeEncounterLaunchTicket = mutation({
  args: { adminToken: v.string(), ticketId: v.id("encounterLaunchTickets") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.adminToken);
    const ticket = await ctx.db.get(args.ticketId);
    if (!ticket) throw new Error("Ссылка запуска не найдена");
    if (ticket.revokedAt !== undefined) return { ok: true, duplicate: true };
    await ctx.db.patch(ticket._id, { revokedAt: Date.now() });
    await ctx.db.insert("actionLog", {
      teamId: ticket.teamId, action: "encounter_launch_ticket_revoked",
      detail: `Отозвана ссылка запуска Encounter ${ticket.encounterGameId}/${ticket.encounterTeamId}`,
      createdAt: Date.now(),
    });
    return { ok: true, duplicate: false };
  },
});

/** Public exchange: ticket possession is the proof; URL game/team parameters are never trusted. */
export const exchangeEncounterLaunchTicket = mutation({
  args: { ticket: v.string() },
  handler: async (ctx, args) => {
    if (!/^[a-f0-9]{64}$/i.test(args.ticket)) throw new Error("Некорректная ссылка запуска");
    const tokenHash = await digest(args.ticket);
    const ticket = await ctx.db.query("encounterLaunchTickets")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash)).unique();
    const now = Date.now();
    if (!ticket || ticket.revokedAt !== undefined || ticket.expiresAt <= now) {
      throw new Error("Ссылка запуска недействительна или истекла. Обратитесь к организатору.");
    }
    const link = await ctx.db.query("encounterTeamLinks")
      .withIndex("by_game_team", (q) => q.eq("encounterGameId", ticket.encounterGameId).eq("encounterTeamId", ticket.encounterTeamId))
      .unique();
    if (!link || link.status !== "verified" || link.teamId !== ticket.teamId) {
      throw new Error("Связь команды отозвана. Обратитесь к организатору.");
    }
    const team = await ctx.db.get(ticket.teamId);
    if (!team || !team.active) throw new Error("Команда отключена");
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const teamToken = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    await ctx.db.insert("teamSessions", {
      tokenHash: await digest(teamToken), teamId: team._id,
      encounterGameId: ticket.encounterGameId, encounterTeamId: ticket.encounterTeamId,
      source: "encounter_launch", createdAt: now, expiresAt: now + 30 * 24 * 60 * 60_000, lastUsedAt: now,
    });
    return { ok: true, teamToken, teamName: team.name, encounterGameId: ticket.encounterGameId };
  },
});

/** Organizer verifies the previous game externally. Physical codes never travel to players. */
export const carryArchiveKey = mutation({
  args:{adminToken:v.string(),teamId:v.id("teams"),slot:v.number()},
  handler:async(ctx,args)=>{
    await requireAdmin(ctx,args.adminToken);
    if(!Number.isInteger(args.slot)||args.slot<1||args.slot>7)throw new Error("Допустимы ключи 1–7");
    const team=await ctx.db.get(args.teamId);
    if(!team?.active)throw new Error("Команда отключена");
    const code="KEY-0"+args.slot;
    const existing=await ctx.db.query("bonusKeys").withIndex("by_code",q=>q.eq("code",code)).unique();
    if(existing&&!existing.active)throw new Error("Ключ отключён");
    const id=existing?._id??await ctx.db.insert("bonusKeys",{code,title:"Архив №"+args.slot,
      description:"Документы Старгорода",effectCode:"ARCHIVE_"+args.slot,active:true});
    const owned=await ctx.db.query("teamBonusKeys").withIndex("by_team_key",q=>q.eq("teamId",args.teamId).eq("bonusKeyId",id)).unique();
    if(owned)return {duplicate:true};
    if(existing?.maxAwards!==undefined){
      const awards=await ctx.db.query("teamBonusKeys").withIndex("by_bonus_key",q=>q.eq("bonusKeyId",id)).collect();
      if(awards.length>=existing.maxAwards) throw new Error("Лимит ключей исчерпан");
    }
    const now=Date.now();
    await ctx.db.insert("teamBonusKeys",{teamId:args.teamId,bonusKeyId:id,sourceEventId:"carry:"+args.teamId+":"+code,acquiredAt:now});
    await ctx.db.insert("actionLog",{teamId:args.teamId,action:"bonus_key_awarded",detail:"Перенос из первой части · "+code,createdAt:now});
    return {duplicate:false};
  },
});

import {moscow} from "./moscow";
const moscowConfig = {
 title: "Двенадцать стульев • В Москве",
 mandatoryGps: true,
 startsAt: start343,
 endsAt: cutoff343,
 inventoryLimit: 12,
 status: "setup" as const,
};

function isMoscowSetup(game: any) {
 return game?.mandatoryGps === true && game.status === "setup" &&
   game.startsAt === moscowConfig.startsAt && game.endsAt === moscowConfig.endsAt &&
   game.inventoryLimit === moscowConfig.inventoryLimit;
}

export const prepareMoscow343 = mutation({
 args: {adminToken:v.string()},
 handler: async (ctx,{adminToken}) => {
  await requireAdmin(ctx,adminToken);
  const game=await getSingleGameConfig(ctx);
  if(isMoscowSetup(game)) return {created:false};
  if(game || await ctx.db.query("mapObjects").first() || await ctx.db.query("teams").first() ||
     await ctx.db.query("resourceTypes").first() || await ctx.db.query("teamClaims").first())
   throw new Error("Для №343 нужна отдельная чистая база");
  await ctx.db.insert("gameConfig",moscowConfig);
  return {created:true};
 },
});

export const moscowList=query({
 args:{adminToken:v.string()},
 handler:async(ctx,{adminToken})=>{await requireAdmin(ctx,adminToken);return moscow;}
});
export const importMoscow=mutation({
 args:{adminToken:v.string(),rows:v.array(v.object({
   code:v.string(),latitude:v.number(),longitude:v.number(),hint:v.string(),zone:v.string(),
   hash:v.string(),document:v.string(),checked:v.boolean()
 }))},
 handler:async(ctx,{adminToken,rows})=>{
  await requireAdmin(ctx,adminToken);
  if(rows.length!==60 || new Set(rows.map(r=>r.code)).size!==60 || new Set(rows.map(r=>r.hash)).size!==60)
   throw new Error("Нужны 60 разных точек и полевых кодов");
  const game=await getSingleGameConfig(ctx);
  if((game && !isMoscowSetup(game)) || await ctx.db.query("mapObjects").first() || await ctx.db.query("resourceTypes").first() || await ctx.db.query("teamClaims").first())
   throw new Error("Нужна новая база или подготовка №343 без загруженных объектов и ресурсов. Существующие данные сохранены.");
  const now=Date.now();
  if(!game) await ctx.db.insert("gameConfig",moscowConfig);
  for(const primary of [true,false])await ctx.db.insert("resourceTypes",{code:primary?"CAPITAL":"INFLUENCE",name:primary?"Капитал":"Влияние",unit:primary?"руб.":"ед.",role:primary?"primary":"special",bankable:primary,convertible:true,transferable:true,active:true});
  const ids=new Map<string,import("./_generated/dataModel").Id<"mapObjects">>();
  for(const [i,p] of moscow.entries()){
   const r=rows.find(x=>x.code===p.code);
   if(!r || !r.checked || !(r.latitude>=54&&r.latitude<=56&&r.longitude>=59&&r.longitude<=61) || !r.hint.trim() || r.hint.length>350 || !r.zone.trim() || r.zone.length>60 || !/^[0-9a-f]{64}$/.test(r.hash) || (p.code.endsWith("-4")!==Boolean(r.document.trim())) || r.document.length>2000)
    throw new Error("Проверьте строку "+p.code);
   const id=await ctx.db.insert("mapObjects",{code:p.code,title:p.title,kind:p.code.startsWith("Д")?"complex":p.code.endsWith("-4")?"archive":"cache",
    field:{latitude:r.latitude,longitude:r.longitude,hint:r.hint.trim(),zone:r.zone,task:p.task,minutes:p.minutes},
    x:5+10*(i%10),y:8+16*Math.floor(i/10),points:0,unique:false,status:"available",fieldCodeHash:r.hash,createdAt:now,reward:{resourceCode:"CAPITAL",amount:p.amount}});
   ids.set(p.code,id);
  }
  for(const r of rows.filter(r=>r.code.endsWith("-4"))){
   const num=r.code.slice(1,3),locked=Number(num)<=7;
   const lootId=await ctx.db.insert("lootItems",{title:moscow.find(p=>p.code===r.code)!.title,category:"document",weight:1,description:locked?"Архив • ключ или решение Д"+num:"Материалы дела "+num,documentContent:r.document,
    ...(locked?{requiredBonusKeyCode:"KEY-"+num,alternateObjectId:ids.get("Д"+num)!}:{})});
   await ctx.db.insert("objectLoot",{objectId:ids.get(r.code)!,lootId});
  }
  return ids.size;
 }
});

import {gameId as moscowId,normalizeRoster,rowValidator} from "./roster";
export const roster343=query({
 args:{adminToken:v.string()},
 handler:async(ctx,{adminToken})=>{
  await requireAdmin(ctx,adminToken);
  const roster=await ctx.db.query("moscowRosters").withIndex("by_game",q=>q.eq("gameId",moscowId)).unique();
  if(!roster)return null;
  const slots=normalizeRoster(roster.slots);
  const links=await ctx.db.query("encounterTeamLinks").withIndex("by_game_team",q=>q.eq("encounterGameId",moscowId)).collect();
  return {revision:roster.revision,slots,links:links.map(l=>({tid:l.encounterTeamId,status:l.status,teamId:l.teamId}))};
 }
});
export const saveRoster343=mutation({
 args:{adminToken:v.string(),gameId:v.string(),expectedRevision:v.number(),slots:v.array(rowValidator)},
 handler:async(ctx,a)=>{
  await requireAdmin(ctx,a.adminToken);
  if(a.gameId!==moscowId)throw Error("Реестр только для игры №343");
  const slots=normalizeRoster(a.slots);
  const old=await ctx.db.query("moscowRosters").withIndex("by_game",q=>q.eq("gameId",moscowId)).unique();
  if((old?.revision??0)!==a.expectedRevision)throw Error("Реестр изменён. Обновите список");
  const game=await getSingleGameConfig(ctx);
  if(game?.mandatoryGps&&game.status!=="setup")throw Error("Состав закрыт");
  if(old){
   for(const [i,prev] of old.slots.entries()){
    if(!prev.tid||prev.tid===slots[i].tid&&prev.name===slots[i].name)continue;
    const link=await ctx.db.query("encounterTeamLinks").withIndex("by_game_team",q=>q.eq("encounterGameId",moscowId).eq("encounterTeamId",prev.tid)).unique();
    if(link)throw Error("Нельзя заменять уже привязанную команду");
   }
  }
  const value={gameId:moscowId,slots,revision:a.expectedRevision+1};
  if(old)await ctx.db.patch(old._id,value);else await ctx.db.insert("moscowRosters",value);
  return value.revision;
 }
});
// Only confirmed entrants become scoring teams. Empty slots have no credentials or balance.
export const activate343=mutation({
 args:{adminToken:v.string(),revision:v.number(),accepted:v.array(v.string())},
 handler:async(ctx,a)=>{
  await requireAdmin(ctx,a.adminToken);
  const game=await getSingleGameConfig(ctx);
  if(!game?.mandatoryGps||game.status!=="setup")throw Error("Нужна отдельная игра «В Москве» в подготовке");
  const roster=await ctx.db.query("moscowRosters").withIndex("by_game",q=>q.eq("gameId",moscowId)).unique();
  if(!roster||roster.revision!==a.revision)throw Error("Обновите реестр");
  const slots=normalizeRoster(roster.slots);
  if(!a.accepted.length||new Set(a.accepted).size!==a.accepted.length)throw Error("Проверьте список допущенных команд");
  const existing=await ctx.db.query("teams").collect();
  const links=await ctx.db.query("encounterTeamLinks").collect();
  if(existing.some(t=>!links.some(l=>l.teamId===t._id&&l.encounterGameId===moscowId&&l.status==="verified"&&slots.some(s=>s.tid===l.encounterTeamId&&s.name===t.name))))throw Error("В базе посторонние команды. Проверьте состав");
  const now=Date.now();
  let created=0;
  for(const tid of a.accepted){
   const slot=slots.find(s=>s.tid===tid&&!!s.tid);
   if(!slot)throw Error("Нельзя активировать резерв или чужой ID");
   const prior=links.find(l=>l.encounterGameId===moscowId&&l.encounterTeamId===tid);
   if(prior){
    if(prior.status!=="verified"||!existing.some(t=>t.active&&t._id===prior.teamId&&t.name===slot.name))throw Error("Конфликт привязки");
    continue;
   }
   const sessionToken=await digest(Array.from(crypto.getRandomValues(new Uint8Array(32))).join("-"));
   const teamId=await ctx.db.insert("teams",{name:slot.name,sessionToken,score:0,createdAt:now,active:true});
   await ctx.db.insert("encounterTeamLinks",{encounterGameId:moscowId,encounterTeamId:tid,teamId,status:"verified",linkedAt:now,verifiedAt:now});
   await ctx.db.insert("actionLog",{teamId,action:"roster_activated",detail:"Игра 343 · место "+slot.slot+" · EN "+tid,createdAt:now});
   created++;
  }
  return {created};
 }
});

/** Optional organizer-approved preset, never applied from the player UI. */
export const setupEconomy343=mutation({
 args:{adminToken:v.string()},
 handler:async(ctx,{adminToken})=>{
  await requireAdmin(ctx,adminToken);
  const g=await getSingleGameConfig(ctx),now=Date.now();
  if(!g?.mandatoryGps||g.status!=="setup"||g.startsAt<=now)throw Error("Требуется подготовка игры №343 до старта");
  const teams=await ctx.db.query("teams").collect();
  if(!teams.length||teams.length>8)throw Error("Сначала активируйте участников");
  const links=await ctx.db.query("encounterTeamLinks").collect();
  if(teams.some(t=>!t.active||!links.some(l=>l.teamId===t._id&&l.status==="verified"&&l.encounterGameId===moscowId)))throw Error("Проверьте состав участников");
  const resources=await ctx.db.query("resourceTypes").collect();
  if(!resources.some(r=>r.code==="CAPITAL"&&r.active&&r.role==="primary"&&r.bankable)||!resources.some(r=>r.code==="INFLUENCE"&&r.active&&r.role==="special"&&r.convertible))throw Error("Проверьте ресурсы игры");
  const prior=await ctx.db.query("actionLog").filter(q=>q.eq(q.field("action"),"economy_preset_343")).first();
  if(!prior){
   if(resources.some(r=>r.code==="PASS")||await ctx.db.query("bankRates").first()||await ctx.db.query("settlementRules").first()||await ctx.db.query("storeCatalog").first()||await ctx.db.query("teamBalances").first())throw Error("Обнаружены ручные настройки. Они не изменены.");
   await ctx.db.insert("resourceTypes",{code:"PASS",name:"Пропуск",unit:"шт.",role:"special",transferable:true,bankable:false,convertible:false,active:true});
   await ctx.db.insert("settlementRules",{version:1,status:"draft",primaryResourceCode:"CAPITAL",resourceValues:[{resourceCode:"CAPITAL",numerator:1,denominator:1}],effectiveAt:g.startsAt,createdAt:now});
   await ctx.db.insert("bankRates",{version:1,fromResource:"CAPITAL",toResource:"INFLUENCE",rateNumerator:1,rateDenominator:2,feeBasisPoints:0,effectiveFrom:g.startsAt,effectiveTo:g.endsAt,active:true});
   for(const item of [
     {code:"PASS_DESK",title:"Билет на торги",priceResourceCode:"CAPITAL",priceAmount:4,rewardResourceCode:"PASS",rewardAmount:1,perTeamLimit:3},
     {code:"PASS_OFFICE",title:"Рекомендация",priceResourceCode:"INFLUENCE",priceAmount:2,rewardResourceCode:"PASS",rewardAmount:1,perTeamLimit:3},
     {code:"REFUND",title:"Возврат комплекта",priceResourceCode:"PASS",priceAmount:3,rewardResourceCode:"CAPITAL",rewardAmount:10,perTeamLimit:2}
   ])await ctx.db.insert("storeCatalog",{...item,description:"Лимит на команду — "+item.perTeamLimit,stockSold:0,active:true,createdAt:now});
   await ctx.db.insert("actionLog",{action:"economy_preset_343",detail:"Подготовлен банк, магазин и черновик зачёта по капиталу",createdAt:now});
  }
  let added=0;
  for(const t of teams){
   for(const [code,amount] of [["CAPITAL",100],["INFLUENCE",5],["PASS",1]] as const){
    const key="343-init-"+t._id+"-"+code;
    const row=await ctx.db.query("teamBalances").withIndex("by_team_resource",q=>q.eq("teamId",t._id).eq("resourceCode",code)).unique();
    const entry=await ctx.db.query("economyLedger").withIndex("by_idempotency",q=>q.eq("idempotencyKey",key)).unique();
    if(row||entry){
     if(!row||row.amount!==amount||entry?.amount!==amount||entry.toTeamId!==t._id||entry.resourceCode!==code)throw Error("Расхождение начального баланса. Изменения отменены.");
     continue;
    }
    await ctx.db.insert("teamBalances",{teamId:t._id,resourceCode:code,amount,updatedAt:now});
    await ctx.db.insert("economyLedger",{kind:"admin_adjustment",toTeamId:t._id,actor:"admin",amount,resourceCode:code,idempotencyKey:key,reason:"Стартовый баланс №343",createdAt:now});
    added++;
   }
  }
  return {added};
 }
});
export const checkpoint343=query({
 args:{adminToken:v.string()},
 handler:async(ctx,{adminToken})=>{
  await requireAdmin(ctx,adminToken);
  const now=Date.now(),g=await getSingleGameConfig(ctx);
  if(!g?.mandatoryGps)throw Error("Нет конфигурации игры №343");
  const [roster,teams,links,tickets,balances,claims,objects,rules,rates,items,auctions,trades,keys,owned]=await Promise.all([
   ctx.db.query("moscowRosters").withIndex("by_game",q=>q.eq("gameId",moscowId)).unique(),
   ctx.db.query("teams").collect(),ctx.db.query("encounterTeamLinks").collect(),ctx.db.query("encounterLaunchTickets").collect(),
   ctx.db.query("teamBalances").collect(),ctx.db.query("teamClaims").collect(),ctx.db.query("mapObjects").collect(),
   ctx.db.query("settlementRules").collect(),ctx.db.query("bankRates").collect(),ctx.db.query("storeCatalog").collect(),
   ctx.db.query("auctions").withIndex("by_status_end",q=>q.eq("status","open")).collect(),ctx.db.query("tradeOffers").withIndex("by_status",q=>q.eq("status","pending")).collect(),
   ctx.db.query("bonusKeys").collect(),ctx.db.query("teamBonusKeys").collect()
  ]);
  const warnings:string[]=[];
  if(!roster)warnings.push("Нет реестра");
  if(!teams.length||teams.length>8)warnings.push("Проверьте состав команд");
  if(objects.length!==60||objects.some(o=>!o.field||!o.fieldCodeHash))warnings.push("Не заполнены 60 точек");
  if(!rules.some(r=>r.status==="locked"&&r.primaryResourceCode==="CAPITAL"))warnings.push("Не зафиксированы правила зачёта");
  if(!rates.some(r=>r.active&&r.effectiveFrom<=g.startsAt&&(r.effectiveTo??Infinity)>=g.endsAt))warnings.push("Нет курса на всю игру");
  if(!items.some(i=>i.active))warnings.push("Магазин пуст");
  const rows=teams.map(t=>{
   const link=links.find(l=>l.teamId===t._id&&l.encounterGameId===moscowId&&l.status==="verified");
   const slot=roster?.slots.find(s=>s.tid===link?.encounterTeamId&&s.name===t.name);
   if(!slot||!t.active)warnings.push(t.name+" · проверьте привязку");
   const access=tickets.some(x=>x.teamId===t._id&&x.encounterGameId===moscowId&&x.encounterTeamId===link?.encounterTeamId&&!x.revokedAt&&x.expiresAt>=g.endsAt&&x.expiresAt>now);
   if(!access&&now<g.endsAt)warnings.push(t.name+" · нет ключа до финиша");
   const funds=balances.filter(b=>b.teamId===t._id).map(b=>({resource:b.resourceCode,amount:b.amount}));
   if(!funds.some(b=>b.resource==="CAPITAL"))warnings.push(t.name+" · нет капитала");
   return {id:t._id,slot:slot?.slot??null,tid:link?.encounterTeamId??null,name:t.name,access,funds,
    archives:owned.filter(k=>k.teamId===t._id).map(k=>keys.find(item=>item._id===k.bonusKeyId)?.title??"—"),
    claims:claims.filter(c=>c.teamId===t._id).map(c=>({code:objects.find(o=>o._id===c.objectId)?.code??"—",at:c.claimedAt}))};
  });
  return {game:moscowId,at:now,status:g.status,start:g.startsAt,end:g.endsAt,warnings,teams:rows,
   auctions:auctions.map(a=>({seller:a.sellerTeamId,resource:a.lotResourceCode,quantity:a.lotAmount,bidder:a.highestBidderId,price:a.highestBidAmount,currency:a.bidResourceCode,end:a.endsAt})),
   offers:trades.map(t=>({from:t.fromTeamId,to:t.toTeamId,offered:t.offeredResources,requested:t.requestedResources,end:t.expiresAt}))};
 }
});

// Only the deployment operator can stage a fresh site. No team or player
// account, link, route, balance or ticket is created during this transaction.
const stagingArgs = {gameId:v.string(),revision:v.number(),slots:v.array(rowValidator)};
type StagingInput = {gameId:string,revision:number,slots:ReturnType<typeof normalizeRoster>};

async function inspectStage(ctx: QueryCtx | MutationCtx, input: StagingInput) {
  if (input.gameId !== moscowId || input.revision !== 1) throw Error("Неверная версия реестра №343");
  const slots = normalizeRoster(input.slots);
  if (slots.slice(6).some(row => !!row.tid)) throw Error("Оставьте два резервных места");
  if (process.env.GAME_JOIN_CODE) throw Error("Отключите общую регистрацию");
  for (const name of Object.keys(schema.tables) as TableNames[]) {
    if (name !== "gameConfig" && name !== "moscowRosters" && await ctx.db.query(name).first()) {
      throw Error("В базе уже есть данные. Автоподготовка отменена");
    }
  }
  const game = await ctx.db.query("gameConfig").unique();
  const prior = await ctx.db.query("moscowRosters").unique();
  if (game && (!isMoscowSetup(game) || game.title !== moscowConfig.title)) {
    throw Error("Другая конфигурация. Изменения отменены");
  }
  if (prior && (prior.gameId !== moscowId || prior.revision !== 1 ||
      JSON.stringify(normalizeRoster(prior.slots)) !== JSON.stringify(slots))) {
    throw Error("Реестр уже изменён. Перезапись запрещена");
  }
  return {game,prior,slots};
}
export const stage343 = internalMutation({
  args:stagingArgs,
  handler:async(ctx, input) => {
    const {game,prior,slots} = await inspectStage(ctx, input);
    if (!game) await ctx.db.insert("gameConfig",moscowConfig);
    if (!prior) await ctx.db.insert("moscowRosters",{gameId:moscowId,revision:1,slots});
    return "STAGED_343";
  },
});
export const verifyStaged343 = internalQuery({
  args:stagingArgs,
  handler:async(ctx, input) => {
    const {game,prior} = await inspectStage(ctx, input);
    if (!game || !prior) throw Error("Подготовка не завершена");
    if (!process.env.ADMIN_SECRET) return "NO_ADMIN_343";
    if (process.env.ADMIN_SECRET.trim().length < 24) throw Error("Обновите ключ организатора");
    return "SETUP_343_6_PLUS_2_NO_ACCESS";
  },
});
