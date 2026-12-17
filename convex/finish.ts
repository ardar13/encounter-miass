import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requirePlayer, requireTeam } from "./players";
import { FRESH_MS, MAX_ACCURACY, finishDistance, withinFinish } from "./finishGeometry";

import {finishPenalty} from "./finishPenalty";

const identity = { teamToken: v.string(), playerToken: v.string() };
const hidden = { phase: "disabled" as const, expected: null, present: 0, inside: 0, target: null, radius: null, code: null, cutoff: null, closes: null, rostered: false, penalty: null };
async function load(ctx:any, a:{teamToken:string;playerToken:string}, now:number) {
  const parent = await requireTeam(ctx,a.teamToken);
  const game = await ctx.db.query("gameConfig").unique();
  if (!game?.finishEndsAt || !game.finishTarget) return null;
  const player = a.playerToken ? (await requirePlayer(ctx,a.playerToken)).player : null;
  if (player && player.teamId !== parent._id) throw Error("Проверьте команду и профиль");
  const roster = await ctx.db.query("finishRosters").withIndex("by_game_team",(q:any)=>q.eq("gameId",game._id).eq("teamId",parent._id)).unique();
  const member = Boolean(player && roster?.players.includes(player._id));
  const fixes = roster && member && !roster.issuedAt
    ? (await ctx.db.query("finishFixes").withIndex("by_roster",(q:any)=>q.eq("rosterId",roster._id)).collect())
      .filter((f:any)=>f.measuredAt>=game.endsAt && Math.min(f.receivedAt,f.measuredAt)>now-FRESH_MS && roster.players.includes(f.playerId))
    : [];
  const phase = game.status==="finished" || now>=game.finishEndsAt ? "closed" as const
    : game.status!=="live" || now<game.endsAt ? "pending" as const : "gather" as const;
  const distances=fixes.map((f:any)=>finishDistance(game.finishTarget,f));
  const info = {
    phase, expected: roster?.players.length ?? null,
    present: roster?.issuedAt ? roster.players.length : fixes.length,
    radius: !member ? null : roster?.radius ?? (fixes.length && fixes.length===roster?.players.length ? Math.max(...distances) : null),
    inside: !member ? 0 : roster?.issuedAt ? roster.players.length : distances.filter(withinFinish).length,
    target: phase==="gather"&&member?game.finishTarget:null,
    code: phase==="gather" && roster?.issuedAt && member ? roster.code as string : null,
    cutoff: game.endsAt as number, closes: game.finishEndsAt as number, rostered: member,
    penalty: member&&phase!=="pending" ? finishPenalty(game.endsAt,game.finishEndsAt,now,roster?.issuedAt??null) : null,
  };
  return { game, roster, player, fixes, info };
}

export const status = query({
  args: { ...identity, clockTick:v.optional(v.number()) },
  handler: async (ctx,a)=>(await load(ctx,a,Date.now()))?.info ?? hidden,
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
    const stable = await Promise.all((roster.players as Array<typeof player._id>).map(id=>ctx.db.get(id)));
    if(radius!==null && withinFinish(radius) && stable.every(p=>p?.active&&p.teamId===player.teamId)){
      const snapshot=await captureCapital(ctx,game._id,now);
      if(!snapshot)return current.info;
      const capital=snapshot.scores.find((r:any)=>r.teamId===player.teamId)?.capital;
      if(capital===undefined)throw Error("Нет зафиксированного счёта команды");
      await ctx.db.patch(roster._id,{issuedAt:now,radius,finishCapital:capital-finishPenalty(game.endsAt,game.finishEndsAt,now,now)});
      for(const row of await ctx.db.query("finishFixes").withIndex("by_roster",q=>q.eq("rosterId",roster._id)).collect())await ctx.db.delete(row._id);
      await ctx.db.insert("actionLog",{teamId:player.teamId, action:"finish_code_issued",detail:"Весь заявленный состав отмечен в одной финишной зоне",createdAt:now});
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
async function captureCapital(ctx:any, gameId:any, now:number) {
  const prior=await ctx.db.query("finishScores").withIndex("by_game",(q:any)=>q.eq("gameId",gameId)).unique();
  if(prior)return prior;
  const game=await ctx.db.get(gameId);
  if(!game?.finishEndsAt||game.status!=="live"||now<game.endsAt)return null;
  const trade=await ctx.db.query("tradeOffers").withIndex("by_status",(q:any)=>q.eq("status","pending")).first();
  const auction=await ctx.db.query("auctions").withIndex("by_status_end",(q:any)=>q.eq("status","open")).first();
  if(trade||auction)return null;
  const teams=await ctx.db.query("teams").collect();
  const linked=game.mandatoryGps?(await ctx.db.query("encounterTeamLinks").collect()).filter((l:any)=>l.status==="verified"&&l.encounterGameId==="83309").map((l:any)=>l.teamId):null;
  const scores=await Promise.all(teams.filter((t:any)=>t.active&&(!linked||linked.includes(t._id))).map(async(t:any)=>{
    const balances=await ctx.db.query("teamBalances").withIndex("by_team",(q:any)=>q.eq("teamId",t._id)).collect();
    const row=balances.find((x:any)=>x.resourceCode==="CAPITAL");
    const trusted=(code:string)=>balances.find((x:any)=>x.resourceCode===code&&x.updatedAt<game.endsAt)?.amount;
    const influence=trusted("INFLUENCE"),pass=trusted("PASS");
    return {teamId:t._id,capital:row?.amount??0,...(influence===undefined?{}:{influence}),...(pass===undefined?{}:{pass})};
  }));
  const snapshot={gameId,cutoff:game.endsAt,captAt:now,scores};
  await ctx.db.insert("finishScores",snapshot);
  return snapshot;
}

export const freezeCapital=internalMutation({
  args:{gameId:v.id("gameConfig")},
  handler:async(ctx,{gameId})=>{
    const now=Date.now();
    const g=await ctx.db.get(gameId);
    if(!g?.finishEndsAt||g.status!=="live"||now<g.endsAt||now>=g.finishEndsAt)return;
    if(!await captureCapital(ctx,gameId,now))await ctx.scheduler.runAfter(10_000,internal.finish.freezeCapital,{gameId});
  },
});
