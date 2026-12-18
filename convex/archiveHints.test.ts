import {afterEach,it,expect,vi} from "vitest";
import {convexTest} from "convex-test";
import {api} from "./_generated/api";
import schema from "./schema";
const modules=import.meta.glob("./**/*.ts");
async function digest(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");}
afterEach(()=>vi.useRealTimers());
it("honors the corresponding inherited key, three-minute wait and one-time influence charge independently",async()=>{
 vi.useFakeTimers();const now=Date.now(),t=convexTest(schema,modules),adminToken="f".repeat(64),teamToken="e".repeat(64);
 const {gameId,teamId,objects}=await t.run(async ctx=>{
  await ctx.db.insert("adminSessions",{tokenHash:await digest(adminToken),createdAt:now,expiresAt:now+600000,lastUsedAt:now});
  const teamId=await ctx.db.insert("teams",{name:"Archived",sessionToken:await digest(teamToken),active:true,score:0,createdAt:now});
  const gameId=await ctx.db.insert("gameConfig",{title:"Archive fixture",status:"setup",startsAt:now,endsAt:now+500000,inventoryLimit:10});
  const objects=await Promise.all(Array.from({length:8},(_,i)=>ctx.db.insert("mapObjects",{code:"R"+i,title:"R"+i,kind:"archive",x:i,y:i,status:"available",unique:false,points:0,createdAt:now})));
  await ctx.db.insert("teamBalances",{teamId,resourceCode:"INFLUENCE",amount:5,updatedAt:now});
  return {gameId,teamId,objects};
 });
 await t.mutation(api.dossier.configure,{adminToken,prompts:["Стул?","Место?","Улика?"],answers:[["Стул А"],["Место Б"],["Улика Ё"]],archives:objects.slice(0,7),minimum:4,hints:objects.slice(0,7).map((_,i)=>"Ориентир "+i),finalObject:objects[7],capital:40});
 await t.mutation(api.admin.carryArchiveKey,{adminToken,teamId,slot:1});
 await t.run(c=>c.db.patch(gameId,{status:"live"}));
 const args=(i:number)=>({teamToken,objectId:objects[i]});
 expect(await t.query(api.archiveHints.status,args(0))).toMatchObject({hasKey:true,hint:"Ориентир 0"});
 expect(await t.query(api.archiveHints.status,args(1))).toMatchObject({hasKey:false,hint:null});
 await t.mutation(api.archiveHints.unlock,{...args(1),pay:false});
 vi.setSystemTime(now+179999);
 expect(await t.query(api.archiveHints.status,args(1))).toMatchObject({hint:null});
 vi.setSystemTime(now+180000);
 expect(await t.query(api.archiveHints.status,args(1))).toMatchObject({hint:"Ориентир 1"});
 for(let i=0;i<2;i++)expect(await t.mutation(api.archiveHints.unlock,{...args(2),pay:true})).toMatchObject({hint:"Ориентир 2"});
 const state=await t.run(async c=>({bal:await c.db.query("teamBalances").unique(),ledger:await c.db.query("economyLedger").collect()}));
 expect(state.bal?.amount).toBe(3);
 expect(state.ledger).toHaveLength(1);
 expect(await t.query(api.archiveHints.status,args(7))).toBeNull();
});
