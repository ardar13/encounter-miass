import {afterEach,it,expect,vi} from "vitest";
import {convexTest} from "convex-test";
import {api,internal} from "./_generated/api";
import schema from "./schema";
const modules=import.meta.glob("./**/*.ts");
const h=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
afterEach(()=>vi.useRealTimers());
it("reports five teams privately; ranks tied verified teams only after closure; reads frozen values",async()=>{
 vi.useFakeTimers();
 const t=convexTest(schema,modules),adminToken="f".repeat(64),start=Date.parse("2026-12-19T17:00:00Z");
 const cutoff=start+4*3600000,closes=cutoff+30*60_000;
 vi.setSystemTime(start);
 const {gameId,ids,mutable}=await t.run(async ctx=>{
  await ctx.db.insert("adminSessions",{tokenHash:await h(adminToken),createdAt:start,expiresAt:closes+600000,lastUsedAt:start});
  const gameId=await ctx.db.insert("gameConfig",{title:"Protocol test",status:"live",startsAt:start,endsAt:cutoff,finishEndsAt:closes,inventoryLimit:12});
  const ids=[];
  let mutable;
  for(let i=0;i<5;i++){
   const teamId=await ctx.db.insert("teams",{name:"Crew "+i,sessionToken:await h(String(i).repeat(64)),active:true,score:0,createdAt:start});
   ids.push(teamId);
   const p=await ctx.db.insert("players",{teamId,displayName:"Captain "+i,normalizedName:"captain "+i,createdAt:start,active:true});
   const issuedAt=i===4?closes:cutoff+[12,4,2,0][i]*60_000+500;
   const accepted=i===3?undefined:i===4?closes:issuedAt+60_000;
   await ctx.db.insert("finishRosters",{gameId,teamId,players:[p],captainId:p,code:"DO_NOT_RETURN_"+i,issuedAt,...(accepted!==undefined?{encounterAcceptedAt:accepted}:{})});
   const capital=await ctx.db.insert("teamBalances",{teamId,resourceCode:"CAPITAL",amount:[150,150,140,900,800][i],updatedAt:start});
   if(i===0){
    mutable=capital;
    await ctx.db.insert("teamBalances",{teamId,resourceCode:"INFLUENCE",amount:9,updatedAt:start});
    await ctx.db.insert("teamBalances",{teamId,resourceCode:"PASS",amount:2,updatedAt:start});
   }
  }
  const time=start+500;
  for(const [kind,amount,actor,direction,key] of [
   ["reward",10,"field","in","point"],["reward",30,"dossier","in","dossier"],
   ["trade_reserve",7,"auction","out","reserve"],["trade_release",5,"auction","in","release"],
   ["purchase",4,"store","out","buy"],["sale",15,"expedition","in","expedition-sale:test:set:tea"],
  ] as const)await ctx.db.insert("economyLedger",{kind,resourceCode:"CAPITAL",amount,actor,reason:actor,idempotencyKey:key,createdAt:time,...(direction==="in"?{toTeamId:ids[0]}:{fromTeamId:ids[0]})});
  await ctx.db.insert("economyLedger",{kind:"reward",resourceCode:"INFLUENCE",amount:1,actor:"field",reason:"first",idempotencyKey:"first-word:test:point",createdAt:time,toTeamId:ids[0]});
  await ctx.db.insert("economyLedger",{kind:"reward",resourceCode:"CAPITAL",amount:1000,actor:"field",reason:"late",idempotencyKey:"late",createdAt:cutoff,toTeamId:ids[0]});
  const field=await ctx.db.insert("mapObjects",{code:"Fixture",title:"Fixture",kind:"cache",x:1,y:1,status:"available",unique:false,points:0,createdAt:start});
  await ctx.db.insert("expeditionRules",{gameId,prompt:"SECRET_PROMPT",answerHash:"SECRET_HASH",points:[{id:field,type:"word",number:1,fragment:"SECRET_WORD"}]});
  await ctx.db.insert("teamClaims",{teamId:ids[0],objectId:field,claimedAt:time,pointsAwarded:0});
  await ctx.db.insert("dossierAttempts",{gameId,teamId:ids[0],attemptedAt:time,solved:true,capital:30});
  await ctx.db.insert("expeditionItemSales",{gameId,teamId:ids[0],key:"set:tea",title:"Чаепитие",capital:15,at:time});
  return {gameId,ids,mutable:mutable!};
 });
 const query=()=>t.query(api.finishProtocol.get,{adminToken,clockTick:Date.now()});
 await expect(t.query(api.finishProtocol.get,{adminToken:"0".repeat(64)})).rejects.toThrow("Административная сессия");
 expect((await query())?.rows.every(r=>r.rank===null&&r.capital===null)).toBe(true);
 vi.setSystemTime(cutoff);
 await t.mutation(internal.finish.freezeCapital,{gameId});
 await t.run(ctx=>ctx.db.patch(mutable,{amount:5000,updatedAt:cutoff+1}));
 expect((await query())?.rows.every(r=>r.rank===null)).toBe(true);
 vi.setSystemTime(closes);
 const out=(await query())!;
 expect(out.official).toBe(true);
 expect(out.rows).toHaveLength(5);
 expect(out.rows.map(r=>[r.teamId,r.rank]).slice(0,3)).toEqual([[ids[1],1],[ids[0],2],[ids[2],2]]);
 expect(out.rows.slice(3).map(r=>r.rank)).toEqual([null,null]);
 expect(out.rows[1]).toMatchObject({capitalAtCutoff:150,penalty:12,capital:138,influence:9,pass:2,firstInfluence:1,
  claims:{words:1,puzzles:0,story:1,storyTotal:1,dossierSolved:true},gps:{expected:1,passed:true},
  capitalFlow:{income:55,expense:4,reserved:7,released:5},items:{setsSold:1}});
 expect(out.rows[0]).toMatchObject({capitalAtCutoff:150,penalty:4,capital:146,influence:null,pass:null});
 expect(out.rows.find(r=>r.teamId===ids[4])).toMatchObject({capitalAtCutoff:800,penalty:30,capital:770,rank:null});
 expect(JSON.stringify(out)).not.toMatch(/DO_NOT_RETURN|SECRET_WORD|SECRET_HASH|SECRET_PROMPT|adminToken|latitude|longitude/);
});
