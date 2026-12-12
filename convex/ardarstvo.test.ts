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
    const ids=[];
    for(let i=0;i<60;i++){
      ids.push(await ctx.db.insert("mapObjects",{code:"M"+i,fieldCodeHash,title:"Москва "+i,
        kind:i<22?"cache":i<40?"complex":i<52?"archive":"rare",x:(i%10)*10+5,y:Math.floor(i/10)*15+5,
        status:"available",unique:i>=52,points:5,createdAt:now}));
    }
    const doc=await ctx.db.insert("lootItems",{title:"Опись",category:"document",weight:1,description:"Лот № 7"});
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
  const args={teamToken,claim:"Подмена наследства подтверждена описью",evidenceLootIds:[items[0]!.lootId],idempotencyKey:"dossier-test-83319"};
  expect((await t.mutation(api.game.submitEvidence,args)).duplicate).toBe(false);
  expect((await t.mutation(api.game.submitEvidence,{...args,teamToken:sessions[0][1]})).duplicate).toBe(true);
  const read=(token:string)=>t.query(api.game.mapDiagnostics,{teamToken:token});
  expect(await read(sessions[0][1])).toMatchObject({gameId,encounterTeamId:"167711",history:[{count:1,claim:args.claim}]});
  expect(await read(sessions[1][1])).toMatchObject({history:[]});
  expect(await t.run(ctx=>ctx.db.query("teamClaims").collect())).toHaveLength(9);
},30000);
