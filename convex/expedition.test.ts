import {it,expect,vi} from "vitest";
import {convexTest} from "convex-test";
import {api} from "./_generated/api";
import schema from "./schema";
const modules=import.meta.glob("./**/*.ts");
const h=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
it("hides private point contents, spends each bonus once, and pays only a complete correct dossier",async()=>{
 vi.useFakeTimers();
 try{
 const now=Date.now(),t=convexTest(schema,modules),adminToken="3".repeat(64),teamToken="1".repeat(64),other="2".repeat(64);
 const {gameId,pts,teamId}=await t.run(async ctx=>{
  await ctx.db.insert("adminSessions",{tokenHash:await h(adminToken),createdAt:now,expiresAt:now+360000,lastUsedAt:now});
  const teamId=await ctx.db.insert("teams",{name:"fixture",sessionToken:await h(teamToken),active:true,score:0,createdAt:now});
  await ctx.db.insert("teams",{name:"other",sessionToken:await h(other),active:true,score:0,createdAt:now});
  const b=await ctx.db.insert("bonusKeys",{code:"KEY-01",title:"bonus",description:"bonus",effectCode:"x",active:true});
  await ctx.db.insert("teamBonusKeys",{teamId,bonusKeyId:b,sourceEventId:"fixture",acquiredAt:now});
  await ctx.db.insert("resourceTypes",{code:"CAPITAL",name:"Capital",unit:"",role:"primary",transferable:true,bankable:true,convertible:false,active:true});
  const gameId=await ctx.db.insert("gameConfig",{title:"fixture",status:"setup",startsAt:now,endsAt:now+180000,inventoryLimit:10});
  const wordHash=await h("СЛОВО");
  const pts=await Promise.all(Array.from({length:60},(_,i)=>ctx.db.insert("mapObjects",{code:"P"+i,title:"PRIVATE",kind:"cache",x:i,y:i,status:"available",unique:false,points:0,createdAt:now,fieldCodeHash:wordHash,field:{latitude:55,longitude:60,hint:"PRIVATE",minutes:5,task:"PRIVATE",zone:"PRIVATE"},reward:{resourceCode:"CAPITAL",amount:1}})));
  return {gameId,pts,teamId};
 });
 await t.mutation(api.expedition.configure,{adminToken,prompt:"Какое слово?",answer:"ключ",points:pts.map((id,i)=>({id,number:i+1,type:i<48?"word":"puzzle",...(i<20?{fragment:"слово"}:{})}))});
 await t.run(ctx=>ctx.db.patch(gameId,{status:"live"}));
 const map=(tkn=teamToken)=>t.query(api.game.listMapObjects,{teamToken:tkn});
 expect(await map()).toHaveLength(60);
 expect((await map())[0]).not.toHaveProperty("reward");expect(JSON.stringify(await map())).not.toContain("PRIVATE");
 const scout=(objectId=pts[0])=>t.mutation(api.expedition.scout,{teamToken,objectId});
 expect(await scout()).toMatchObject({already:false,remaining:0});
 expect(await scout()).toMatchObject({already:true,remaining:0});
 await expect(scout(pts[1])).rejects.toThrow("Не осталось");
 expect((await map())[0]).toMatchObject({story:true,type:"word",reward:{amount:1}});
 expect((await map(other))[0]).not.toHaveProperty("story");
 expect(JSON.stringify(await map())).not.toContain("слово");
 const solve=(answer="ключ")=>t.mutation(api.expedition.solve,{teamToken,answer});
 await expect(solve()).rejects.toThrow("сюжетные слова");
 await t.run(async ctx=>{for(const objectId of pts.slice(0,20))await ctx.db.insert("teamClaims",{teamId,objectId,claimedAt:now,pointsAwarded:0});});
 expect(await solve("мимо")).toMatchObject({solved:false});vi.setSystemTime(now+61000);
 expect(await solve()).toMatchObject({solved:true,already:false});
 expect(await solve()).toMatchObject({solved:true,already:true});
 expect((await t.run(ctx=>ctx.db.query("economyLedger").collect())).map(x=>x.amount)).toEqual([30]);
 vi.setSystemTime(now+180000);await expect(solve()).rejects.toThrow("завершён");
 }finally{vi.useRealTimers();}
});
