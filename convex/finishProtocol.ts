import {query} from "./_generated/server";
import {v} from "convex/values";
import {requireAdmin} from "./admin";

import {finishPenalty} from "./finishPenalty";

const blank=()=>({income:0,expense:0,reserved:0,released:0});
// These are the only automated reserve releases that can be included by a late snapshot.
// A delayed offer-expiry job may refund before the finish job gets to cancel the same offer.
const automaticMarketReturns=new Set([
 "Возврат резерва: торги остановлены перед финишем",
 "Возврат лота: торги остановлены перед финишем",
 "Возврат ставки: торги остановлены перед финишем",
 "Возврат резерва по истечении срока сделки",
]);
function category(l:{kind:string;actor:string;idempotencyKey:string;reason:string}){
 const {kind,actor,idempotencyKey:key,reason}=l;
 if(kind==="exchange"||kind==="bank_deposit"||kind==="bank_withdraw")return "Банк";
 if(kind==="purchase")return "Магазин";
 if(kind==="sale"&&actor==="expedition")return key.includes(":set:")?"Комплекты":"Предметы";
 if(kind==="reward"&&actor==="dossier")return "Досье";
 if(kind==="reward"&&actor==="field")return "Награды точек";
 if(actor==="auction"||/(аукцион|ставк|лот)/iu.test(reason)&&["transfer","trade_reserve","trade_release"].includes(kind))return "Аукцион";
 if(["transfer","trade_reserve","trade_release"].includes(kind))return "Сделки и переводы";
 return "Прочее";
}
export const get=query({
 args:{adminToken:v.string(),clockTick:v.optional(v.number())},
 handler:async(ctx,{adminToken})=>{
  await requireAdmin(ctx,adminToken);
  const g=await ctx.db.query("gameConfig").unique();
  if(!g?.finishEndsAt)return null;
  const now=Date.now(),cutoff=g.endsAt,closes=g.finishEndsAt,within=(at:number)=>at>=g.startsAt&&at<cutoff;
  const [scores,links,rules,ledger,auctions,trades]=await Promise.all([
   ctx.db.query("finishScores").withIndex("by_game",q=>q.eq("gameId",g._id)).unique(),
   ctx.db.query("encounterTeamLinks").collect(),
   ctx.db.query("expeditionRules").withIndex("by_game",q=>q.eq("gameId",g._id)).unique(),
   ctx.db.query("economyLedger").withIndex("by_created",q=>q.gte("createdAt",g.startsAt).lt("createdAt",cutoff)).collect(),
   ctx.db.query("auctions").withIndex("by_status_end",q=>q.eq("status","sold")).collect(),
   ctx.db.query("tradeOffers").withIndex("by_status",q=>q.eq("status","accepted")).collect(),
  ]);
  // The actual ledger time is kept for audit. The frozen score already includes these
  // returns, so show them in its breakdown even when the automatic jobs ran late.
  const lateReturns=g.mandatoryGps&&g.unifiedFinish&&scores?.cutoff===cutoff&&scores.captAt>=cutoff
   ? (await ctx.db.query("economyLedger").withIndex("by_created",q=>q.gte("createdAt",cutoff).lte("createdAt",scores.captAt)).collect())
      .filter(l=>l.kind==="trade_release"&&l.actor==="system"&&automaticMarketReturns.has(l.reason))
   : [];
  const scoreLedger=[...ledger,...lateReturns];
  const official=Boolean(scores&&scores.cutoff===cutoff&&now>=closes);
  const unifiedFinish=Boolean(g.unifiedFinish),gpsWaived=unifiedFinish&&g.gpsFinishWaivedAt!==undefined;
  const battleIds=links.filter(link=>link.status==="verified"&&link.encounterGameId==="83309").map(l=>l.teamId);
  const allTeams=await ctx.db.query("teams").collect();
  const teams=allTeams.filter(t=>g.mandatoryGps
   ? (scores?scores.scores.some(r=>r.teamId===t._id):battleIds.includes(t._id))
   : (t.active||scores?.scores.some(row=>row.teamId===t._id)));
  const points=new Map(rules?.points.map(p=>[p.id,p]));
  const rows=await Promise.all(teams.map(async team=>{
   const teamId=team._id;
   const [roster,claims,dossier,sales,items,bank,store]=await Promise.all([
    ctx.db.query("finishRosters").withIndex("by_game_team",q=>q.eq("gameId",g._id).eq("teamId",teamId)).unique(),
    ctx.db.query("teamClaims").withIndex("by_team_object",q=>q.eq("teamId",teamId)).collect(),
    ctx.db.query("dossierAttempts").withIndex("by_game_team",q=>q.eq("gameId",g._id).eq("teamId",teamId)).unique(),
    ctx.db.query("expeditionItemSales").withIndex("by_team",q=>q.eq("gameId",g._id).eq("teamId",teamId)).collect(),
    ctx.db.query("expeditionItems").withIndex("by_team",q=>q.eq("gameId",g._id).eq("teamId",teamId)).collect(),
    ctx.db.query("bankOperations").withIndex("by_team",q=>q.eq("teamId",teamId)).collect(),
    ctx.db.query("storePurchases").withIndex("by_team",q=>q.eq("teamId",teamId)).collect(),
   ]);
   const balance=scores?.cutoff===cutoff?scores.scores.find(r=>r.teamId===teamId):undefined;
   const issuedAt=roster?.issuedAt??null, acceptedAt=roster?.encounterAcceptedAt??null;
   const passed=issuedAt!==null&&issuedAt>=cutoff&&issuedAt<closes&&issuedAt<=now;
   const penalty=balance&&now>=cutoff?(gpsWaived?0:finishPenalty(cutoff,closes,now,issuedAt)):null;
   const accepted=passed&&acceptedAt!==null&&acceptedAt>=issuedAt!&&acceptedAt<closes&&acceptedAt<=now;
   const qualified=official&&balance!==undefined&&(gpsWaived||(unifiedFinish?passed:accepted));
   const byCategory=new Map<string,ReturnType<typeof blank>>();
   const totals=blank();
   const own=scoreLedger.filter(l=>l.fromTeamId===teamId||l.toTeamId===teamId);
   for(const l of own){
    if(l.resourceCode!=="CAPITAL")continue;
    const name=category(l),bucket=byCategory.get(name)??blank();
    if(l.kind==="trade_reserve"&&l.fromTeamId===teamId){bucket.reserved+=l.amount;totals.reserved+=l.amount;}
    else if(l.kind==="trade_release"&&l.toTeamId===teamId){bucket.released+=l.amount;totals.released+=l.amount;}
    else{
      if(l.toTeamId===teamId){bucket.income+=l.amount;totals.income+=l.amount;}
      if(l.fromTeamId===teamId){bucket.expense+=l.amount;totals.expense+=l.amount;}
    }
    byCategory.set(name,bucket);
   }
   const marks=claims.filter(c=>within(c.claimedAt)).map(c=>points.get(c.objectId)).filter(p=>Boolean(p));
   const itemSales=sales.filter(s=>within(s.at)).map(({key,title,capital,at})=>({key,title,capital,at}));
   const collected=items.filter(i=>within(i.takenAt)).length,sold=items.filter(i=>i.soldAt!==undefined&&within(i.soldAt)).length;
   const auctionAt=(a:{closedAt?:number})=>a.closedAt!==undefined&&within(a.closedAt);
   return {
    teamId,team:team.name,rank:null as number|null,qualified,capitalAtCutoff:balance?.capital??null,penalty,
    capital:balance&&penalty!==null?balance.capital-penalty:null,influence:balance?.influence??null,pass:balance?.pass??null,
    gps:{expected:roster?.players.length??null,method:passed?roster?.finishMethod??"gps":null,passed,issuedAt:passed?issuedAt:null,acceptedAt:accepted?acceptedAt:null},
    claims:{words:marks.filter(p=>p?.type==="word").length,puzzles:marks.filter(p=>p?.type==="puzzle").length,
     story:marks.filter(p=>p?.fragment).length,storyTotal:rules?.points.filter(p=>p.fragment).length??0,dossierSolved:Boolean(dossier?.solved&&within(dossier.attemptedAt))},
    firstInfluence:own.filter(l=>l.resourceCode==="INFLUENCE"&&l.toTeamId===teamId&&l.idempotencyKey.startsWith("first-word:")).reduce((n,l)=>n+l.amount,0),
    capitalFlow:{...totals,categories:[...byCategory].map(([name,value])=>({name,...value}))},
    itemSales,items:{collected,received:collected,sold,carried:collected-sold,setsSold:itemSales.filter(s=>s.key.startsWith("set:")).length},
    operations:{storePurchases:store.filter(s=>within(s.purchasedAt)).length,bankExchanges:bank.filter(b=>b.kind==="exchange"&&within(b.createdAt)).length,
      settledTrades:trades.filter(x=>x.completedAt!==undefined&&within(x.completedAt)&&(x.fromTeamId===teamId||x.toTeamId===teamId)).length,
      auctionsWon:auctions.filter(a=>auctionAt(a)&&a.highestBidderId===teamId).length,auctionsSold:auctions.filter(a=>auctionAt(a)&&a.sellerTeamId===teamId).length},
   };
  }));
  rows.sort((a,b)=>Number(b.qualified)-Number(a.qualified)||(b.capital??-Infinity)-(a.capital??-Infinity)||a.team.localeCompare(b.team));
  let lastCapital:number|null=null,rank=0;
  const result=rows.map(({qualified,...r},index)=>{
    if(qualified){if(lastCapital!==r.capital)rank=index+1;lastCapital=r.capital;r.rank=rank;}
    return r;
  });
  return {cutoff,closes,official,unifiedFinish,gpsWaived,rows:result};
 }
});
