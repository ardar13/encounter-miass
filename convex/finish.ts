import {start343} from "./schedule343";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requirePlayer, requireTeam } from "./players";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id, Doc } from "./_generated/dataModel";
import { FRESH_MS, MAX_ACCURACY, finishDistance, withinFinish } from "./finishGeometry";

import {finishPenalty} from "./finishPenalty";
import {finalMarketCutoff, unwindMarketAtCutoff} from "./economy";

const identity = { teamToken: v.string(), playerToken: v.string() };
const hidden = (serverNow:number) => ({ serverNow, unifiedFinish:false, gpsWaived:false, issuedAt:null, finishMethod:null, capitalAtCutoff:null, finishCapital:null, phase: "disabled" as const, expected: null, present: 0, inside: 0, target: null, radius: null, code: null, cutoff: null, closes: null, rostered: false, penalty: null });
async function load(ctx:QueryCtx|MutationCtx, a:{teamToken:string;playerToken:string}, now:number) {
  const parent:Doc<"teams"> = await requireTeam(ctx,a.teamToken);
  const game = await ctx.db.query("gameConfig").unique();
  if (!game?.finishEndsAt || !game.finishTarget) return null;
  const target=game.finishTarget;
  const player:Doc<"players">|null = a.playerToken ? (await requirePlayer(ctx,a.playerToken)).player : null;
  if (player && player.teamId !== parent._id) throw Error("Проверьте команду и профиль");
  const roster = await ctx.db.query("finishRosters").withIndex("by_game_team",q=>q.eq("gameId",game._id).eq("teamId",parent._id)).unique();
  const member = Boolean(player && roster?.players.includes(player._id));
  const fixes = roster && member && !roster.issuedAt
    ? (await ctx.db.query("finishFixes").withIndex("by_roster",q=>q.eq("rosterId",roster._id)).collect())
      .filter(f=>f.measuredAt>=game.endsAt && Math.min(f.receivedAt,f.measuredAt)>now-FRESH_MS && roster.players.includes(f.playerId))
    : [];
  const phase = game.status==="finished" || now>=game.finishEndsAt ? "closed" as const
    : game.status!=="live" || now<game.endsAt ? "pending" as const : "gather" as const;
  const linked=game.unifiedFinish&&phase==="gather"&&!member&&(await ctx.db.query("encounterTeamLinks")
    .withIndex("by_team",q=>q.eq("teamId",parent._id)).collect()).some(link=>link.status==="verified"&&link.encounterGameId==="83309");
  const unifiedFinish=Boolean(game.unifiedFinish);
  const issuedAt=member||unifiedFinish?roster?.issuedAt??null:null;
  const gpsWaived=unifiedFinish&&game.gpsFinishWaivedAt!==undefined;
  const snapshot=unifiedFinish&&phase!=="pending"?await ctx.db.query("finishScores").withIndex("by_game",q=>q.eq("gameId",game._id)).unique():null;
  const capitalAtCutoff: number|null=snapshot&&snapshot.cutoff===game.endsAt?snapshot.scores.find(r=>r.teamId===parent._id)?.capital??null:null;
  const penalty=(member||unifiedFinish)&&phase!=="pending"?(gpsWaived?0:finishPenalty(game.endsAt,game.finishEndsAt,now,issuedAt)):null;
  const distances=fixes.map(f=>finishDistance(target,f));
  const info = {
    phase, serverNow:now, unifiedFinish, gpsWaived, issuedAt,
    finishMethod:issuedAt!==null?(roster?.finishMethod??"gps"):null,
    capitalAtCutoff, finishCapital:capitalAtCutoff!==null&&penalty!==null?capitalAtCutoff-penalty:null,
    expected: roster?.players.length ?? null,
    present: roster?.issuedAt ? roster.players.length : fixes.length,
    radius: !member ? null : roster?.radius ?? (fixes.length && fixes.length===roster?.players.length ? Math.max(...distances) : null),
    inside: !member ? 0 : roster?.issuedAt ? roster.players.length : distances.filter(withinFinish).length,
    target: phase==="gather"&&(member||linked)?game.finishTarget:null,
    code: phase==="gather" && roster?.issuedAt && member ? roster.code as string : null,
    cutoff: game.endsAt as number, closes: game.finishEndsAt as number, rostered: member,
    penalty,
  };
  return { game, roster, player, fixes, info };
}

export const status = query({
  args: { ...identity, clockTick:v.optional(v.number()) },
  handler: async (ctx,a)=>{const now=Date.now();return (await load(ctx,a,now))?.info ?? hidden(now);},
});

export const checkIn = mutation({
  args: { ...identity, latitude:v.number(), longitude:v.number(), accuracy:v.number(), measuredAt:v.number() },
  handler: async (ctx,a)=>{
    const now=Date.now();
    const state=await load(ctx,a,now);
    if(!state || state.info.phase!=="gather")throw Error("Отметки доступны только в окно финиша");
    const { roster, player, game }=state;
    if(!state.info.rostered || !player || !roster)throw Error("Профиль не входит в заявленный состав. Обратитесь к организатору.");
    if(roster.issuedAt)return state.info;
    if(!Number.isFinite(a.latitude)||Math.abs(a.latitude)>90||!Number.isFinite(a.longitude)||Math.abs(a.longitude)>180
      ||!Number.isFinite(a.accuracy)||a.accuracy<=0||a.accuracy>MAX_ACCURACY)throw Error("GPS неточен. Выйдите на открытое место и повторите.");
    if(!Number.isFinite(a.measuredAt)||a.measuredAt<game.endsAt||a.measuredAt<=now-FRESH_MS||a.measuredAt>now+5_000)
      throw Error("Нужна свежая координата, полученная после окончания основного уровня");
    const device = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(a.teamToken))),b=>b.toString(16).padStart(2,"0")).join("");
    const rows = await ctx.db.query("finishFixes").withIndex("by_roster",q=>q.eq("rosterId",roster._id)).collect();
    if(rows.some(f=>f.device===device&&f.playerId!==player._id))throw Error("Каждый участник отмечается со своего устройства");
    const old=rows.find(f=>f.playerId===player._id);
    if(old && a.measuredAt<=old.measuredAt)throw Error("Получена более старая координата");
    const value={rosterId:roster._id,playerId:player._id,device,latitude:a.latitude,longitude:a.longitude,measuredAt:a.measuredAt,receivedAt:now};
    if(old)await ctx.db.patch(old._id,value);else await ctx.db.insert("finishFixes",value);
    const current=(await load(ctx,a,now))!;
    const radius=current.info.radius;
    const stable = await Promise.all(roster.players.map(id=>ctx.db.get(id)));
    if(radius!==null && withinFinish(radius) && stable.every(p=>p?.active&&p.teamId===player.teamId)){
      if(!await issueFinish(ctx,game,roster,now,now,"gps",radius))return current.info;
      return (await load(ctx,a,now))!.info;
    }
    return current.info;
  },
});

export const purge = internalMutation({
  args:{},
  handler:async ctx=>{
    for(const f of await ctx.db.query("finishFixes").withIndex("by_time",q=>q.lte("receivedAt",Date.now()-FRESH_MS)).take(250))await ctx.db.delete(f._id);
  }
});


// Called at cutoff, or atomically before issuing any finish code if the scheduler is late.
export async function captureCapital(ctx:MutationCtx, gameId:Id<"gameConfig">, now:number) {
  const prior=await ctx.db.query("finishScores").withIndex("by_game",q=>q.eq("gameId",gameId)).unique();
  const game=await ctx.db.get(gameId);
  if(prior)return prior.cutoff===game?.endsAt?prior:null;
  if(!game?.finishEndsAt||game.status!=="live"||now<game.endsAt)return null;
  await unwindMarketAtCutoff(ctx,game,now);
  const trade=await ctx.db.query("tradeOffers").withIndex("by_status",q=>q.eq("status","pending")).first();
  const auction=await ctx.db.query("auctions").withIndex("by_status_end",q=>q.eq("status","open")).first();
  if(trade||auction)return null;
  const teams=await ctx.db.query("teams").collect();
  const linked=game.mandatoryGps?(await ctx.db.query("encounterTeamLinks").collect()).filter(l=>l.status==="verified"&&l.encounterGameId==="83309").map(l=>l.teamId):null;
  const scores=await Promise.all(teams.filter(t=>t.active&&(!linked||linked.includes(t._id))).map(async t=>{
    const balances=await ctx.db.query("teamBalances").withIndex("by_team",q=>q.eq("teamId",t._id)).collect();
    const row=balances.find(x=>x.resourceCode==="CAPITAL");
    const trusted=(code:string)=>balances.find(x=>x.resourceCode===code&&(x.updatedAt<game.endsAt||finalMarketCutoff(game)!==null))?.amount;
    const influence=trusted("INFLUENCE"),pass=trusted("PASS");
    return {teamId:t._id,capital:row?.amount??0,...(influence===undefined?{}:{influence}),...(pass===undefined?{}:{pass})};
  }));
  const snapshot={gameId,cutoff:game.endsAt,captAt:now,scores};
  await ctx.db.insert("finishScores",snapshot);
  return snapshot;
}

export const unwindMarket=internalMutation({
  args:{gameId:v.id("gameConfig")},
  handler:async(ctx,{gameId})=>{
    const game=await ctx.db.get(gameId);
    if(game)await unwindMarketAtCutoff(ctx,game,Date.now());
  },
});

export const freezeCapital=internalMutation({
  args:{gameId:v.id("gameConfig")},
  handler:async(ctx,{gameId})=>{
    const now=Date.now();
    const g=await ctx.db.get(gameId);
    if(!g?.finishEndsAt||g.status!=="live"||now<g.endsAt||now>=g.finishEndsAt)return;
    if(!await captureCapital(ctx,gameId,now))await ctx.scheduler.runAfter(10_000,internal.finish.freezeCapital,{gameId});
  },
});

/** Shared issuance path: the accepted physical arrival controls the score, while audit time is always server time. */
export async function issueFinish(ctx:MutationCtx, game:Doc<"gameConfig">, roster:Doc<"finishRosters">,
  issuedAt:number, now:number, method:"gps"|"manual", radius?:number) {
  if(roster.issuedAt!==undefined)throw Error("Финиш уже зафиксирован; время нельзя заменить");
  const snapshot=await captureCapital(ctx,game._id,now);
  if(!snapshot)return false;
  const capital=snapshot.scores.find(r=>r.teamId===roster.teamId)?.capital;
  if(capital===undefined)throw Error("Нет зафиксированного счёта команды");
  const penalty=game.unifiedFinish&&game.gpsFinishWaivedAt!==undefined?0:finishPenalty(game.endsAt,game.finishEndsAt!,now,issuedAt);
  await ctx.db.patch(roster._id,{issuedAt,finishMethod:method,finishCapital:capital-penalty,...(radius===undefined?{}:{radius})});
  for(const row of await ctx.db.query("finishFixes").withIndex("by_roster",q=>q.eq("rosterId",roster._id)).collect())await ctx.db.delete(row._id);
  await ctx.db.insert("actionLog",{teamId:roster.teamId, action:method==="gps"?"finish_code_issued":"finish_manual_confirmed",
   detail:method==="gps"?"Весь заявленный состав отмечен в одной финишной зоне":
    "Организатор лично подтвердил весь состав; время сбора "+new Date(issuedAt).toISOString(),createdAt:now});
  return true;
}

/** Deployment operator only; does not launch or alter the schedule of Encounter #343. */
export const enableUnified343=internalMutation({
  args:{},
  handler:async ctx=>{
    const game=await ctx.db.query("gameConfig").unique();
    const start=start343,cutoff=start+4*3_600_000,closes=cutoff+30*60_000;
    const validTeamIds=["12427","127458","152174","184450","194825","199752"];
    const links=(await ctx.db.query("encounterTeamLinks").collect()).filter(l=>l.status==="verified"&&l.encounterGameId==="83309");
    if(!game?.mandatoryGps||!game.finishTarget||game.status!=="setup"||Date.now()>=start||
      game.startsAt!==start||game.endsAt!==cutoff||game.finishEndsAt!==closes||
      JSON.stringify(links.map(l=>l.encounterTeamId).sort())!==JSON.stringify(validTeamIds)||
      new Set(links.map(l=>l.teamId)).size!==6)throw Error("Not the expected pre-start Encounter 343 configuration");
    if(!game.unifiedFinish)await ctx.db.patch(game._id,{unifiedFinish:true});
    return {unifiedFinish:true, status:game.status, cutoff, closes};
  },
});
