import {internalMutation} from "./_generated/server";
export const start343=Date.parse("2027-01-09T22:00:00+05:00");
export const cutoff343=start343+4*3_600_000;
export const finish343=cutoff343+30*60_000;
const old=Date.parse("2026-12-19T22:00:00+05:00"), hunt=4*3_600_000, gathering=30*60_000;
const ids=["12427","127458","152174","184450","194825","199752"];
export const moveToJanuary=internalMutation({args:{},handler:async ctx=>{
 const g=await ctx.db.query("gameConfig").unique();
 if(!g||g.status!=="setup"||g.title!=="Двенадцать стульев • В Москве"||!g.unifiedFinish||!g.mandatoryGps||!g.finishTarget||Date.now()>=start343)
   throw Error("Expected staged Encounter 343");
 const start=g.startsAt,end=g.endsAt,close=g.finishEndsAt;
 if((start!==old&&start!==start343)||end!==start+hunt||close!==end+gathering)
   throw Error("Unexpected current schedule; no data changed");
 const [links,tickets,rates]=await Promise.all([
  ctx.db.query("encounterTeamLinks").collect(),ctx.db.query("encounterLaunchTickets").collect(),ctx.db.query("bankRates").collect()
 ]);
 const active=tickets.filter(x=>x.revokedAt===undefined);
 const bank=rates.filter(x=>x.active);
 if(links.length!==6||links.some(x=>x.status!=="verified"||x.encounterGameId!=="83309")||
    JSON.stringify(links.map(l=>l.encounterTeamId).sort())!==JSON.stringify(ids)||
    active.length!==6||!links.every(l=>active.some(t=>t.teamId===l.teamId&&t.encounterGameId==="83309"&&t.encounterTeamId===l.encounterTeamId&&t.expiresAt===close))||
    bank.length!==1||bank[0].version!==1||bank[0].effectiveFrom!==start||bank[0].effectiveTo!==end||
    await ctx.db.query("finishScores").first()||await ctx.db.query("teamClaims").first()||
    await ctx.db.query("auctions").withIndex("by_status_end",q=>q.eq("status","open")).first()||
    await ctx.db.query("tradeOffers").withIndex("by_status",q=>q.eq("status","pending")).first())
   throw Error("Existing links, bank or game progress is unexpected; no data changed");
 if(start!==start343){
   await ctx.db.patch(g._id,{startsAt:start343,endsAt:cutoff343,finishEndsAt:finish343});
   await ctx.db.patch(bank[0]._id,{effectiveFrom:start343,effectiveTo:cutoff343});
   for(const t of active)await ctx.db.patch(t._id,{expiresAt:finish343});
   await ctx.db.insert("actionLog",{action:"schedule_343_changed",detail:"Перенос боевой игры №343 на 9 января 2027, 22:00 по Миассу, без запуска",createdAt:Date.now()});
 }
 return {status:g.status,start:start343,cutoff:cutoff343,finish:finish343,tickets:active.length,changed:start!==start343};
}});
