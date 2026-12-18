import {expect,it,vi} from "vitest";
import {convexTest} from "convex-test";
import {api} from "./_generated/api";
import schema from "./schema";
const modules=import.meta.glob("./**/*.ts");
const h=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
it("arms only the six named crews and keeps all 60 expedition points hidden until the scheduled start",async()=>{
 vi.useFakeTimers();
 try{
  const startsAt=Date.parse("2026-12-19T22:00:00+05:00"), endsAt=startsAt+4*3600000, now=startsAt-3600000;
  vi.setSystemTime(now);
  const t=convexTest(schema,modules),adminToken="3".repeat(64),token="1".repeat(64);
  const gameId=await t.run(async ctx=>{
   await ctx.db.insert("adminSessions",{tokenHash:await h(adminToken),createdAt:now,expiresAt:endsAt,lastUsedAt:now});
   for(const code of ["CAPITAL","INFLUENCE"])await ctx.db.insert("resourceTypes",{code,name:code,unit:"",role:code==="CAPITAL"?"primary":"special",transferable:true,bankable:true,convertible:false,active:true});
   return ctx.db.insert("gameConfig",{title:"Москва",status:"setup",startsAt,endsAt,inventoryLimit:12,mandatoryGps:true,unifiedFinish:true,finishTarget:{latitude:55.01,longitude:60.01},finishEndsAt:endsAt+1800000});
  });
  const slots=Array.from({length:8},(_,i)=>({slot:i+1,name:i<6?"Crew "+i:"",tid:i<6?String(i+1):""}));
  await t.mutation(api.admin.saveRoster343,{adminToken,gameId:"83309",expectedRevision:0,slots});
  await t.mutation(api.admin.activate343,{adminToken,revision:1,accepted:["1","2","3","4","5"]});
  const words=Array.from({length:60},(_,i)=>"СЛОВО"+"АБВГ"[Math.floor(i/20)]+"АБВГДЕЖЗИКЛМНОПРСТУФ"[i%20]);
  const assignments=new Map([[20,21,48],[22,23,49],[24,25,50],[26,27,51]].flatMap((ids,group)=>ids.map(i=>[i,{key:"item"+i,title:"Предмет "+i,setKey:"set"+group,setTitle:"Набор "+group}] as const)));
  const rows=words.map((fieldAnswer,i)=>({number:i+1,latitude:55.047+i*0.0001,longitude:60.109,type:i<48?"word":"puzzle",fieldAnswer,story:i<20,capital:2,checked:true,...(assignments.has(i)?{item:assignments.get(i)}:{})}));
  const arm={adminToken,title:"Москва",status:"live" as const,startsAt,endsAt,inventoryLimit:12};
  await t.mutation(api.expedition.importPoints,{adminToken,prompt:"Куда переехал архив?",answer:"Тест",rows});
  await expect(t.mutation(api.admin.setGameStatus,arm)).rejects.toThrow("шесть активных команд");
  await t.mutation(api.admin.activate343,{adminToken,revision:1,accepted:["6"]});
  await t.run(async ctx=>{
   const team=(await ctx.db.query("teams").collect()).find(x=>x.name==="Crew 0")!;
   const device=await h(token);
   await ctx.db.patch(team._id,{sessionToken:device});
   const player=await ctx.db.insert("players",{teamId:team._id,displayName:"Проверка",normalizedName:"проверка",createdAt:now,active:true});
   await ctx.db.insert("gpsAdmissions",{device,player,team:team._id,game:gameId});
  });
  await expect(t.mutation(api.admin.setGameStatus,{...arm,startsAt:startsAt-1})).rejects.toThrow("утверждённые время");
  expect(await t.mutation(api.admin.setGameStatus,arm)).toEqual({ok:true});
  expect(await t.mutation(api.admin.setGameStatus,arm)).toEqual({ok:true});
  const jobs=await t.run(ctx=>ctx.db.system.query("_scheduled_functions").collect());
  expect(jobs.filter(j=>j.name==="finish:unwindMarket")).toMatchObject([{scheduledTime:endsAt-1000}]);
  expect(await t.query(api.game.listMapObjects,{teamToken:token})).toEqual([]);
  const objects=await t.run(ctx=>ctx.db.query("mapObjects").collect());
  expect(objects).toHaveLength(60);
  expect((await t.run(ctx=>ctx.db.get(gameId)))?.startsAt).toBe(startsAt);
  vi.setSystemTime(startsAt);
  expect(await t.query(api.game.listMapObjects,{teamToken:token})).toHaveLength(60);
 }finally{vi.useRealTimers();}
});
