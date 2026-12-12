import { expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const adminToken = "launch-test-admin-token-00000000000000000000000000000000";
const gameId = "83319";


async function hash(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}


it("Ардарство: 8 teams, 60 points, 2 devices, simultaneous claims, dossier and retry", async()=>{
  const t=convexTest(schema,modules);
  const now=Date.now();
  const fieldCodeHash=await hash("MOSCOW");
  const {common,rare,doc}=await t.run(async ctx=>{
    await ctx.db.insert("adminSessions",{tokenHash:await hash(adminToken),createdAt:now,expiresAt:now+3600000,lastUsedAt:now});
    await ctx.db.insert("gameConfig",{title:"Ардарство",startsAt:now-10000,endsAt:now+3600000,inventoryLimit:12,status:"live"});
    await ctx.db.insert("resourceTypes",{code:"RUB",name:"Капитал",unit:"руб.",role:"primary",transferable:true,bankable:true,convertible:false,active:true});
    const ids=[];
    for(let i=0;i<60;i++){
      ids.push(await ctx.db.insert("mapObjects",{code:"M"+i,reward:{resourceCode:"RUB",amount:10},fieldCodeHash,title:"Москва "+i,
        kind:i<22?"cache":i<40?"complex":i<52?"archive":"rare",x:(i%10)*10+5,y:Math.floor(i/10)*15+5,
        status:"available",unique:i>=52,points:5,createdAt:now}));
    }
    const doc=await ctx.db.insert("lootItems",{title:"Опись",category:"document",weight:1,description:"Лот № 7",requiredBonusKeyCode:"KEY-07",documentContent:"Скрытая опись"});
    await ctx.db.insert("objectLoot",{objectId:ids[0],lootId:doc});
    return {common:ids[0],rare:ids[59],doc};
  });
  const sessions=[];
  for(let i=0;i<8;i++){
    const encounterTeamId=String(167711+i);
    const teamId=await t.run(async ctx=>ctx.db.insert("teams",{name:"Экипаж "+i,sessionToken:await hash("unused"+i),score:0,createdAt:now,active:true}));
    await t.run(async ctx=>ctx.db.insert("encounterTeamLinks",{encounterGameId:gameId,encounterTeamId,teamId,status:"verified",linkedAt:now,verifiedAt:now}));
    const {ticket}=await t.mutation(api.admin.issueEncounterLaunchTicket,{adminToken,encounterGameId:gameId,encounterTeamId});
    const login=async()=> (await t.mutation(api.admin.exchangeEncounterLaunchTicket,{ticket})).teamToken;
    sessions.push([await login(),await login()]);
  }
  const teamToken=sessions[0][0];
  expect(await t.query(api.game.listMapObjects,{teamToken})).toHaveLength(60);
  const claim=(token:string,objectId:typeof common)=>t.mutation(api.game.claimObject,{teamToken:token,objectId,fieldCode:" moscow "});
  const all=await Promise.all(sessions.flat().map(token=>claim(token,common)));
  expect(all.filter(x=>!x.duplicate)).toHaveLength(8);
  const race=await Promise.allSettled(sessions.map(pair=>claim(pair[0],rare)));
  expect(race.filter(x=>x.status==="fulfilled")).toHaveLength(1);
  const items=await t.query(api.game.myInventory,{teamToken});
  expect(items).toHaveLength(1);
  expect(items[0]!.lootId).toBe(doc);
  expect(items[0]!.documentContent).toBeNull();
  const teamId=await t.run(async ctx=>(await ctx.db.query("teams").first())!._id);
  const award=(slot:number)=>t.mutation(api.admin.carryArchiveKey,{adminToken,teamId,slot});
  await expect(award(8)).rejects.toThrow();
  for(let i=1;i<=7;i++)expect((await award(i)).duplicate).toBe(false);
  expect((await award(7)).duplicate).toBe(true);
  expect((await t.query(api.game.myInventory,{teamToken}))[0]!.documentContent).toBe("Скрытая опись");
  expect((await t.query(api.game.myInventory,{teamToken:sessions[1][0]}))[0]!.documentContent).toBeNull();
  const balances=await t.run(ctx=>ctx.db.query("teamBalances").collect());
  expect(balances.reduce((sum,row)=>sum+row.amount,0)).toBe(90);
  expect(await t.run(ctx=>ctx.db.query("economyLedger").collect())).toHaveLength(9);
  const args={teamToken,claim:"Подмена наследства подтверждена описью",evidenceLootIds:[items[0]!.lootId],idempotencyKey:"dossier-test-83319"};
  expect((await t.mutation(api.game.submitEvidence,args)).duplicate).toBe(false);
  expect((await t.mutation(api.game.submitEvidence,{...args,teamToken:sessions[0][1]})).duplicate).toBe(true);
  const read=(token:string)=>t.query(api.game.mapDiagnostics,{teamToken:token});
  expect(await read(sessions[0][1])).toMatchObject({gameId,encounterTeamId:"167711",history:[{count:1,claim:args.claim}]});
  expect(await read(sessions[1][1])).toMatchObject({history:[]});
  expect(await t.run(ctx=>ctx.db.query("teamClaims").collect())).toHaveLength(9);
},30000);

it("50 device sessions in one simulated round, rejecting new claims after expiry",async()=>{
 const t=convexTest(schema,modules);
 const now=Date.now();
 const {id,game,devices}=await t.run(async ctx=>{
   const game=await ctx.db.insert("gameConfig",{title:"Москва",startsAt:now-1000,endsAt:now+14400000,inventoryLimit:12,status:"live"});
   const id=await ctx.db.insert("mapObjects",{code:"A",title:"Архив",kind:"cache",fieldCodeHash:await hash("FIELD"),x:10,y:15,status:"available",unique:false,points:0,createdAt:now});
   const devices=[];
   for(let i=0;i<10;i++){
     const encounterTeamId=String(i+1);
     const teamId=await ctx.db.insert("teams",{name:"Экипаж "+i,sessionToken:await hash("team"+i),score:0,active:true,createdAt:now});
     await ctx.db.insert("encounterTeamLinks",{encounterGameId:gameId,encounterTeamId,teamId,status:"verified",linkedAt:now});
     for(let j=0;j<5;j++){
       const token=await hash("device"+i+"-"+j);
       await ctx.db.insert("teamSessions",{tokenHash:await hash(token),teamId,encounterTeamId,encounterGameId:gameId,source:"encounter_launch",createdAt:now,expiresAt:now+16000000,lastUsedAt:now});
       devices.push(token);
     }
   }
   return {id,game,devices};
 });
 const rounds=await Promise.all(devices.map(teamToken=>t.mutation(api.game.claimObject,{teamToken,objectId:id,fieldCode:"FIELD"})));
 expect(rounds.filter(row=>row.duplicate)).toHaveLength(40);
 expect(await t.run(ctx=>ctx.db.query("teamClaims").collect())).toHaveLength(10);
 const other=await t.run(async ctx=>{
   await ctx.db.patch(game,{endsAt:now-1});
   return ctx.db.insert("mapObjects",{code:"B",title:"Опись",kind:"archive",fieldCodeHash:await hash("NEXT"),x:20,y:25,status:"available",unique:false,points:0,createdAt:now});
 });
 await expect(t.mutation(api.game.claimObject,{teamToken:devices[0],objectId:other,fieldCode:"NEXT"})).rejects.toThrow("Время игры завершено");
},30000);
