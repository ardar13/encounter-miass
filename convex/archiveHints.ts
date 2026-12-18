import { expeditionRule } from "./expedition";
import {mutation,query} from "./_generated/server";
import {v} from "convex/values";
import {requireTeam} from "./players";
import {enforceGps} from "./admission";
const identity={teamToken:v.string(),objectId:v.id("mapObjects")};
const WAIT=180_000, COST=2;
async function get(ctx:any,args:any,now:number) {
 const team=await requireTeam(ctx,args.teamToken);
 const game=await ctx.db.query("gameConfig").unique();
 if(!game||game.status!=="live"||now<game.startsAt||now>=game.endsAt)return null;
 if(await expeditionRule(ctx,game._id))return null;
 const rule=await ctx.db.query("dossierRules").withIndex("by_game",(q:any)=>q.eq("gameId",game._id)).unique();
 const i=rule?.archives.indexOf(args.objectId)??-1, hint=rule?.hints?.[i];
 if(!hint)return null;
 const k=await ctx.db.query("bonusKeys").withIndex("by_code",(q:any)=>q.eq("code","KEY-0"+(i+1))).unique();
 const hasKey=Boolean(k?.active&&await ctx.db.query("teamBonusKeys").withIndex("by_team_key",(q:any)=>q.eq("teamId",team._id).eq("bonusKeyId",k._id)).unique());
 const prior=await ctx.db.query("archiveHintUnlocks").withIndex("by_scope",(q:any)=>q.eq("gameId",game._id).eq("teamId",team._id).eq("objectId",args.objectId)).unique();
 return {team,game,hint,hasKey,prior,now};
}
function view(s:any){
 return s?{hasKey:s.hasKey as boolean,hint:s.hasKey||(s.prior?.opensAt??Infinity)<=s.now?s.hint as string:null,opensAt:s.prior?.opensAt as number|undefined,now:s.now as number}:null;
}
export const status=query({args:{...identity,refresh:v.optional(v.number())},handler:async(ctx,a)=>view(await get(ctx,a,Date.now()))});
export const unlock=mutation({
 args:{...identity,pay:v.boolean()},
 handler:async(ctx,a)=>{
  await enforceGps(ctx,a.teamToken);
  const now=Date.now(),s=await get(ctx,a,now);
  if(!s)throw Error("Архивная подсказка недоступна");
  if(s.hasKey || (s.prior?.opensAt??Infinity)<=now)return view(s);
  const value={gameId:s.game._id,teamId:s.team._id,objectId:a.objectId,opensAt:now+(a.pay?0:WAIT)};
  if(a.pay){
   const b=await ctx.db.query("teamBalances").withIndex("by_team_resource",q=>q.eq("teamId",s.team._id).eq("resourceCode","INFLUENCE")).unique();
   if(!b||!Number.isSafeInteger(b.amount)||b.amount<COST)throw Error("Недостаточно влияния для подсказки");
   await ctx.db.patch(b._id,{amount:b.amount-COST,updatedAt:now});
   await ctx.db.insert("economyLedger",{kind:"purchase",resourceCode:"INFLUENCE",amount:COST,fromTeamId:s.team._id,actor:"archive_hint",reason:"Ранняя архивная подсказка",idempotencyKey:"archive-hint:"+s.game._id+":"+s.team._id+":"+a.objectId,createdAt:now});
  }else if(s.prior)return view(s);
  if(s.prior)await ctx.db.patch(s.prior._id,value);else await ctx.db.insert("archiveHintUnlocks",value);
  return view({...s,prior:value});
 }
});
