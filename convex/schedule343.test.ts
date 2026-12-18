import {expect,it,vi} from "vitest";
import {convexTest} from "convex-test";
import {anyApi} from "convex/server";
import schema from "./schema";
import {start343,cutoff343,finish343} from "./schedule343";
const modules=import.meta.glob("./**/*.ts");
it("moves only a staged six-team 343 and keeps existing links without opening the game",async()=>{
 const t=convexTest(schema,modules);
 const old=Date.parse("2026-12-19T22:00:00+05:00"),cutoff=old+14400000,finish=cutoff+1800000;
 const target={latitude:55.01,longitude:60.01};
 vi.useFakeTimers();vi.setSystemTime(old-3600000);
 try{
 const fixture=await t.run(async ctx=>{
   const g=await ctx.db.insert("gameConfig",{title:"Двенадцать стульев • В Москве",mandatoryGps:true,unifiedFinish:true,status:"setup",startsAt:old,endsAt:cutoff,finishEndsAt:finish,finishTarget:target,inventoryLimit:12});
   const bank=await ctx.db.insert("bankRates",{version:1,fromResource:"CAPITAL",toResource:"INFLUENCE",rateNumerator:1,rateDenominator:2,feeBasisPoints:0,effectiveFrom:old,effectiveTo:cutoff,active:true});
   for(const tid of ["12427","127458","152174","184450","194825","199752"]){
    const teamId=await ctx.db.insert("teams",{name:tid,sessionToken:"test"+tid,active:true,score:0,createdAt:Date.now()});
    const link=await ctx.db.insert("encounterTeamLinks",{encounterGameId:"83309",encounterTeamId:tid,teamId,status:"verified",linkedAt:Date.now()});
    await ctx.db.insert("encounterLaunchTickets",{encounterGameId:"83309",encounterTeamId:tid,teamId,tokenHash:"ticket"+tid,createdAt:Date.now(),expiresAt:finish});
    if(tid==="12427")await ctx.db.patch(link,{encounterGameId:"83351"});
   }
   return {g,bank};
 });
 const move=()=>t.mutation(anyApi.schedule343.moveToJanuary,{});
 await expect(move()).rejects.toThrow("no data changed");
 expect(await t.run(ctx=>ctx.db.get(fixture.g))).toMatchObject({startsAt:old,endsAt:cutoff,status:"setup"});
 await t.run(async ctx=>{
  const link=(await ctx.db.query("encounterTeamLinks").collect()).find(l=>l.encounterTeamId==="12427")!;
  await ctx.db.patch(link._id,{encounterGameId:"83309"});
 });
 expect(await move()).toMatchObject({status:"setup",changed:true,tickets:6});
 expect(await move()).toMatchObject({status:"setup",changed:false,tickets:6});
 const g=await t.run(ctx=>ctx.db.get(fixture.g));
 expect(g).toMatchObject({status:"setup",startsAt:start343,endsAt:cutoff343,finishEndsAt:finish343,finishTarget:target});
 expect(await t.run(ctx=>ctx.db.get(fixture.bank))).toMatchObject({effectiveFrom:start343,effectiveTo:cutoff343});
 expect((await t.run(ctx=>ctx.db.query("encounterLaunchTickets").collect())).every(x=>x.expiresAt===finish343&&x.tokenHash==="ticket"+x.encounterTeamId)).toBe(true);
 } finally {vi.useRealTimers();}
});
