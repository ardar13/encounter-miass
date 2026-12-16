import {clean as cleanExpeditionAnswer,expeditionMap,expeditionRule} from "./expedition";
import {gpsAllowed,enforceGps} from "./admission";
import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

async function digest(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function requireTeam(ctx: any, token: string) {
  // Preserve existing team sessions while accepting new 64-character device tokens.
  if (!token || token.length < 24 || token.length > 256) throw new Error("Неверный ключ команды");
  const tokenHash = await digest(token);

  const legacy = await ctx.db.query("teams")
    .withIndex("by_session_token", (q: any) => q.eq("sessionToken", tokenHash)).unique();
  if (legacy) {
    if (!legacy.active) throw new Error("Команда не найдена или отключена");
    return legacy;
  }

  const session = await ctx.db.query("teamSessions")
    .withIndex("by_token_hash", (q: any) => q.eq("tokenHash", tokenHash)).unique();
  if (!session) throw new Error("Команда не найдена или отключена");
  if (session.revokedAt !== undefined || session.expiresAt <= Date.now()) {
    throw new Error("Сессия команды не найдена, истекла или отозвана");
  }
  const team = await ctx.db.get(session.teamId);
  if (!team || !team.active) throw new Error("Команда не найдена или отключена");
  const link = await ctx.db.query("encounterTeamLinks")
    .withIndex("by_game_team", (q: any) => q.eq("encounterGameId", session.encounterGameId).eq("encounterTeamId", session.encounterTeamId))
    .unique();
  if (!link || link.status !== "verified" || link.teamId !== team._id) {
    throw new Error("Связь команды Encounter отозвана");
  }
  return team;
}

export const registerTeam = mutation({
  args: { name: v.string(), accessCode: v.string(), teamToken: v.string() },
  handler: async (ctx, args) => {
    const expected = process.env.GAME_JOIN_CODE;
    if (!expected || args.accessCode !== expected) throw new Error("Неверный код доступа к игре");
    const name = args.name.trim();
    if (name.length < 2 || name.length > 40) throw new Error("Название команды: от 2 до 40 символов");
    // The client persists this random token before sending the mutation.
    // Repeating the same request after a lost response returns the same team.
    if (!/^[a-f0-9]{64}$/i.test(args.teamToken)) throw new Error("Некорректный ключ регистрации команды");
    const sessionToken = await digest(args.teamToken);
    const existing = await ctx.db.query("teams")
      .withIndex("by_session_token", (q) => q.eq("sessionToken", sessionToken)).unique();
    if (existing) {
      if (existing.name !== name) throw new Error("Этот ключ уже связан с другой командой. Повторите регистрацию с первоначальным названием.");
      return { teamId: existing._id, teamToken: args.teamToken, name: existing.name, duplicate: true };
    }
    const teamId = await ctx.db.insert("teams", {
      name, sessionToken, score: 0, createdAt: Date.now(), active: true,
    });
    return { teamId, teamToken: args.teamToken, name, duplicate: false };
  },
});

export const createTeam = mutation({
  args: { name: v.string(), adminSecret: v.string(), teamToken: v.string() },
  handler: async (ctx, args) => {
    const expected = process.env.ADMIN_SECRET;
    if (!expected || args.adminSecret !== expected) throw new Error("Нет прав администратора");
    const name = args.name.trim();
    if (name.length < 2 || name.length > 40) throw new Error("Название команды: от 2 до 40 символов");
    if (args.teamToken.length < 24) throw new Error("Ключ команды слишком короткий");
    const sessionToken = await digest(args.teamToken);
    const duplicate = await ctx.db.query("teams")
      .withIndex("by_session_token", (q) => q.eq("sessionToken", sessionToken)).unique();
    if (duplicate) throw new Error("Этот ключ команды уже зарегистрирован");
    return await ctx.db.insert("teams", {
      name, sessionToken, score: 0, createdAt: Date.now(), active: true,
    });
  },
});

export const mapDiagnostics = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return {authorized:false,error:"GPS"};
    let team: any = null;
    try {
      team = await requireTeam(ctx, args.teamToken);
    } catch (error) {
      return { authorized: false, error: error instanceof Error ? error.message : "Ошибка авторизации" };
    }
    const [objects, configs] = await Promise.all([
      ctx.db.query("mapObjects").collect(),
      ctx.db.query("gameConfig").collect(),
    ]);
    const expedition=configs.length===1?await expeditionRule(ctx,configs[0]._id):null;
    const tokenHash = await digest(args.teamToken);
    const device = await ctx.db.query("teamSessions").withIndex("by_token_hash", q=>q.eq("tokenHash",tokenHash)).unique();
    const claims = await ctx.db.query("teamClaims").withIndex("by_team_object", q=>q.eq("teamId",team._id)).collect();
    const versions = await ctx.db.query("teamEvidence").withIndex("by_team", q=>q.eq("teamId",team._id)).order("desc").take(10);
    return {
      authorized: true,
      gameId: device?.encounterGameId, encounterTeamId: device?.encounterTeamId,
      inventoryLimit: expedition?6:configs.length===1 ? configs[0].inventoryLimit : 12,
      claimed: claims.map(row=>row.objectId),
      history: versions.map(row=>({id:row._id, claim:row.claim, at:row.submittedAt, count:row.evidenceLootIds.length})),
      teamName: team.name,
      objectsCount: objects.length,
      configurationsCount: configs.length,
      gameStatus: configs.length === 1 ? configs[0].status : "неоднозначно",
      startsAt: configs.length === 1 ? configs[0].startsAt : null,
      endsAt: configs.length === 1 ? configs[0].endsAt : null,
      serverNow: Date.now(),
      mapHiddenReason: configs.length !== 1 ? "configuration_count" :
        configs[0].status === "finished" ? "game_finished" :
        configs[0].status === "live" && Date.now() >= configs[0].endsAt ? "game_time_expired" : "none",
      availableCount: expedition?expedition.points.length:objects.filter((object) => object.status === "available").length,
      lockedCount: expedition?0:objects.filter((object) => object.status === "locked").length,
    };
  },
});

export const listMapObjects = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return [];
    const team = await requireTeam(ctx, args.teamToken);
    const configs = await ctx.db.query("gameConfig").collect();
    // Map preview is safe for authenticated teams even if the organizer has not
    // configured the game yet or duplicate configs need cleanup. In ambiguous
    // states, expose locations only and keep every capture disabled.
    const game = configs.length === 1 ? configs[0] : null;
    const now = Date.now();
    // Preview map locations to authenticated teams regardless of game window.
    // The field interaction remains strictly disabled unless the game is live
    // and current server time is inside its configured interval.
    const claimEnabled = Boolean(
      game && game.status === "live" && now >= game.startsAt && now < game.endsAt
    );
    const objects = await ctx.db.query("mapObjects").collect();
    const expedition=game?await expeditionRule(ctx,game._id):null;
    if(expedition)return expeditionMap(ctx,team,game,expedition,objects,claimEnabled);
    const dossier=game&&claimEnabled?await ctx.db.query("dossierRules").withIndex("by_game",q=>q.eq("gameId",game._id)).unique():null;
    return objects.filter(o=>!o.field || (game && game.status!=="setup" && now>=game.startsAt)).map(({ _id, code, title, field, kind, x, y, status, unique, points, claimedBy, reward }) => ({
      ...(reward ? {reward}:{}), ...(field?{field,title}:{}),
      _id, code, kind: dossier?.archives.includes(_id)?"archive":kind, x, y, status, unique, points, claimEnabled,
      claimedByYou: Boolean(claimedBy && claimedBy === team._id),
    }));
  },
});

// Legacy capture points are statistics only; this is deliberately not the final economy ranking.
export const captureStats = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return [];
    await requireTeam(ctx, args.teamToken);
    const configs = await ctx.db.query("gameConfig").collect();
    if (configs.length !== 1) return [];
    const game = configs[0];
    if (game.status !== "live" || Date.now() < game.startsAt || Date.now() >= game.endsAt) return [];
    return (await ctx.db.query("teams").collect())
      .filter((team) => team.active)
      .sort((a, b) => b.score - a.score)
      .map(({ _id, name, score }) => ({ _id, name, capturePoints: score }));
  },
});

export const myInventory = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return [];
    // Keep the historical empty-list behavior for invalid or disabled teams,
    // while accepting organizer-issued Encounter device sessions.
    let team: any;
    try {
      team = await requireTeam(ctx, args.teamToken);
    } catch {
      return [];
    }
    const rows = await ctx.db.query("teamInventory")
      .withIndex("by_team", (q) => q.eq("teamId", team._id)).collect();
    const ownedKeys = await ctx.db.query("teamBonusKeys")
      .withIndex("by_team", (q) => q.eq("teamId", team._id)).collect();
    const ownedKeyCodes = new Set(await Promise.all(ownedKeys.map(async (owned) => {
      const key = await ctx.db.get(owned.bonusKeyId);
      return key?.active ? key.code.toUpperCase() : "";
    })));
    return await Promise.all(rows.map(async (row) => {
      const item = await ctx.db.get(row.lootId);
      if (!item) return null;
      const solved = item.alternateObjectId && await ctx.db.query("teamClaims").withIndex("by_team_object",q=>q.eq("teamId",team._id).eq("objectId",item.alternateObjectId!)).first();
      const isLocked = Boolean(!solved && item.requiredBonusKeyCode &&
        !ownedKeyCodes.has(item.requiredBonusKeyCode.toUpperCase()));
      return {
        id: row._id, lootId: row.lootId, title: item.title, category: item.category,
        weight: item.weight, description: item.description, acquiredAt: row.acquiredAt,
        documentLocked: isLocked,
        documentContent: isLocked ? null : (item.documentContent ?? null),
        requiredBonusKeyCode: isLocked ? item.requiredBonusKeyCode : null,
      };
    })).then((items) => items.filter(Boolean));
  },
});

export const claimObject = mutation({
  args: { teamToken: v.string(), objectId: v.id("mapObjects"), fieldCode: v.string() },
  handler: async (ctx, args) => {
    await enforceGps(ctx,args.teamToken);
    const team = await requireTeam(ctx, args.teamToken);
    const object = await ctx.db.get(args.objectId);
    if (!object) throw new Error("Объект не найден");
    const priorClaim = await ctx.db.query("teamClaims")
      .withIndex("by_team_object", (q) => q.eq("teamId", team._id).eq("objectId", object._id)).unique();
    if (priorClaim) {
      // The original claim may have committed while its response was lost.
      // Return the committed outcome instead of making a retry look like a failure.
      const priorItems = await ctx.db.query("teamInventory")
        .withIndex("by_team", (q) => q.eq("teamId", team._id)).collect();
      const itemCount = priorItems.filter((row) => row.objectId === object._id).length;
      return { ok: true, duplicate: true, capturePoints: priorClaim.pointsAwarded, items: itemCount };
    }
    const configs = await ctx.db.query("gameConfig").collect();
    if (configs.length !== 1) throw new Error("Игровая конфигурация не настроена однозначно");
    const config = configs[0];
    const expedition=await expeditionRule(ctx,config._id);
    if(expedition&&!expedition.points.some((p:any)=>p.id===object._id))throw Error("Точка не входит в эту игру");
    const point=expedition?.points.find((p:any)=>p.id===object._id);
    if(!point&&object.status!=="available")throw Error("Объект уже недоступен");
    if(point&&object.status!=="available"&&!(point.type==="puzzle"&&object.status==="taken"))throw Error("Ответ не зачтён");
    const claimTime = Date.now();
    if (config.status !== "live") throw new Error("Игра сейчас не активна");
    if (claimTime < config.startsAt) throw new Error("Игра ещё не началась");
    if (claimTime >= config.endsAt) throw new Error("Время игры завершено");
    if (!object.fieldCodeHash) throw new Error("Для этой точки ещё не настроен полевой код");
    const suppliedFieldCode = await digest(expedition?cleanExpeditionAnswer(args.fieldCode):args.fieldCode.trim().toUpperCase());
    if (suppliedFieldCode !== object.fieldCodeHash) throw new Error(point?.type==="puzzle"?"Ответ не зачтён":"Неверный полевой код. Проверьте код на месте.");
    const earlier=point?await ctx.db.query("teamClaims").withIndex("by_object",q=>q.eq("objectId",object._id))
      .filter(q=>q.and(q.gte(q.field("claimedAt"),config.startsAt),q.lt(q.field("claimedAt"),config.endsAt))).first():null;
    if(point?.type==="puzzle"&&(earlier||object.status==="taken"))throw Error("Ответ не зачтён");
    const loot=[];
    if(!point){
      const inventory=await ctx.db.query("teamInventory").withIndex("by_team",q=>q.eq("teamId",team._id)).collect();
      const links=await ctx.db.query("objectLoot").withIndex("by_object",q=>q.eq("objectId",object._id)).collect();
      loot.push(...(await Promise.all(links.map(link=>ctx.db.get(link.lootId)))).filter(item=>item!==null));
      const weights=await Promise.all(inventory.map(async row=>(await ctx.db.get(row.lootId))?.weight??0));
      if(weights.reduce((a,b)=>a+b,0)+loot.reduce((a,b)=>a+b.weight,0)>config.inventoryLimit)throw Error("Недостаточно места в инвентаре");
    }

    // Use the same timestamp that passed the game-window check for the claim record.
    // A second Date.now() here could cross endsAt between validation and persistence.
    const now = claimTime;
    // The claim, credit and inventory write share the same transaction.
    if(object.reward){
      const {amount,resourceCode}=object.reward;
      const resource=await ctx.db.query("resourceTypes").withIndex("by_code",q=>q.eq("code",resourceCode)).unique();
      if(!resource?.active||!Number.isSafeInteger(amount)||amount<=0)throw new Error("Награда недоступна. Свяжитесь с организатором.");
      const row=await ctx.db.query("teamBalances").withIndex("by_team_resource",q=>q.eq("teamId",team._id).eq("resourceCode",resourceCode)).unique();
      const before=row?.amount??0;
      if(!Number.isSafeInteger(before)||before<0||!Number.isSafeInteger(before+amount))throw new Error("Ошибка баланса");
      const key="claim:"+team._id+":"+object._id;
      if(await ctx.db.query("economyLedger").withIndex("by_idempotency",q=>q.eq("idempotencyKey",key)).first())throw new Error("Проверьте журнал начислений");
      if(row)await ctx.db.patch(row._id,{amount:before+amount,updatedAt:now});
      else await ctx.db.insert("teamBalances",{teamId:team._id,resourceCode,amount,updatedAt:now});
      await ctx.db.insert("economyLedger",{kind:"reward",resourceCode,amount,toTeamId:team._id,actor:"field",reason:"Захват "+object.code,idempotencyKey:key,createdAt:now});
    }
    if(point?.type==="word"&&!earlier){
      const res=await ctx.db.query("resourceTypes").withIndex("by_code",q=>q.eq("code","INFLUENCE")).unique();
      // Imported battle configurations require both resources; old practice data remains readable.
      if(res?.active){
        const row=await ctx.db.query("teamBalances").withIndex("by_team_resource",q=>q.eq("teamId",team._id).eq("resourceCode","INFLUENCE")).unique();
        const before=row?.amount??0;
        if(!Number.isSafeInteger(before)||before<0||!Number.isSafeInteger(before+1))throw Error("Ошибка баланса");
        if(row)await ctx.db.patch(row._id,{amount:before+1,updatedAt:now});
        else await ctx.db.insert("teamBalances",{teamId:team._id,resourceCode:"INFLUENCE",amount:1,updatedAt:now});
        await ctx.db.insert("economyLedger",{kind:"reward",resourceCode:"INFLUENCE",amount:1,toTeamId:team._id,actor:"field",reason:"Первая отметка словесной точки №"+point.number,idempotencyKey:"first-word:"+config._id+":"+object._id,createdAt:now});
      }
    }
    if (!point&&object.unique) {
      await ctx.db.patch(object._id, {
        status: "taken", claimedBy: team._id, claimedAt: now,
      });
    }
    await Promise.all(loot.map((item) => ctx.db.insert("teamInventory", {
      teamId: team._id, lootId: item._id, objectId: object._id, acquiredAt: now,
    })));
    await ctx.db.patch(team._id, { score: team.score + object.points });
    await ctx.db.insert("teamClaims", {
      teamId: team._id, objectId: object._id, claimedAt: now, pointsAwarded: object.points,
    });
    await ctx.db.insert("actionLog", {
      teamId: team._id, objectId: object._id, action: "claim_object",
      detail: `${team.name} захватила ${object.code}`, createdAt: now,
    });
    return { ok: true, duplicate: false, capturePoints: object.points, items: loot.length };
  },
});

export const submitEvidence = mutation({
  args: { teamToken: v.string(), claim: v.string(), evidenceLootIds: v.array(v.id("lootItems")), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    await enforceGps(ctx,args.teamToken);
    const team = await requireTeam(ctx, args.teamToken);
    const g = await ctx.db.query("gameConfig").unique();
    if (g?.finishEndsAt && (g.status !== "live" || Date.now() < g.startsAt || Date.now() >= g.endsAt))
      throw Error("Приём досье завершён");
    const claim = args.claim.trim();
    if (claim.length < 10 || claim.length > 2000) throw new Error("Версия должна содержать от 10 до 2000 символов");
    const key = args.idempotencyKey.trim();
    if (key.length < 8 || key.length > 120) throw new Error("Некорректный ключ отправки");
    const duplicate = await ctx.db.query("teamEvidence")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    if (duplicate) {
      if (duplicate.teamId !== team._id) throw new Error("Ключ отправки уже использован другой командой");
      if (duplicate.claim !== claim || JSON.stringify(duplicate.evidenceLootIds) !== JSON.stringify(args.evidenceLootIds))
        throw new Error("Ключ отправки уже использован для другой версии");
      return { ok: true, duplicate: true };
    }
    const owned = await ctx.db.query("teamInventory")
      .withIndex("by_team", (q) => q.eq("teamId", team._id)).collect();
    const ownedIds = new Set(owned.map((row) => row.lootId));
    if (args.evidenceLootIds.some((id) => !ownedIds.has(id))) {
      throw new Error("В досье можно приложить только собственные находки");
    }
    const now = Date.now();
    await ctx.db.insert("teamEvidence", {
      teamId: team._id, claim, evidenceLootIds: args.evidenceLootIds, idempotencyKey: key, submittedAt: now,
    });
    await ctx.db.insert("actionLog", {
      teamId: team._id, action: "submit_evidence",
      detail: "Команда отправила версию расследования", createdAt: now,
    });
    return { ok: true, duplicate: false };
  },
});
