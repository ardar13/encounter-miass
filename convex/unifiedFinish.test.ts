import {afterEach,expect,it,vi} from "vitest";
import {convexTest} from "convex-test";
import {anyApi} from "convex/server";
import {api,internal} from "./_generated/api";
import schema from "./schema";

const modules=import.meta.glob("./**/*.ts");
const start=Date.parse("2026-12-19T22:00:00+05:00"),cutoff=start+4*3_600_000,closes=cutoff+30*60_000;
const target={latitude:55.01,longitude:60.01};
const adminToken="af".repeat(32);
const code="FA1234567890BCDEF";
async function hash(value:string) {
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");
}
async function fixture() {
 vi.useFakeTimers();vi.setSystemTime(start);
 const t=convexTest(schema,modules);
 const ids=await t.run(async ctx=>{
  await ctx.db.insert("adminSessions",{tokenHash:await hash(adminToken),createdAt:start,expiresAt:closes+600000,lastUsedAt:start});
  const game=await ctx.db.insert("gameConfig",{title:"Unified test",status:"live",startsAt:start,endsAt:cutoff,finishEndsAt:closes,finishTarget:target,inventoryLimit:6,mandatoryGps:true,unifiedFinish:true});
  const teams=[];
  for(const [index,cap] of [120,140,100].entries()){
   const token=(index+1).toString().repeat(64),tid=String(index+10);
   const id=await ctx.db.insert("teams",{name:"Crew "+index,sessionToken:await hash(token),active:true,score:0,createdAt:start});
   await ctx.db.insert("encounterTeamLinks",{encounterGameId:"83309",encounterTeamId:tid,teamId:id,status:"verified",linkedAt:start});
   await ctx.db.insert("teamBalances",{teamId:id,resourceCode:"CAPITAL",amount:cap,updatedAt:start});
   teams.push({id,token});
  }
  return {game,teams};
 });
 const players=[];
 for(const i of [0,1]){
  const teamToken=i?"d".repeat(64):ids.teams[0].token;
  if(i)await t.run(async ctx=>await ctx.db.insert("teamSessions",{teamId:ids.teams[0].id,tokenHash:await hash(teamToken),
   encounterGameId:"83309",encounterTeamId:"10",source:"encounter_launch",createdAt:start,expiresAt:closes,lastUsedAt:start}));
  const playerToken=(9+i).toString(16).repeat(64);
  const p=await t.mutation(api.players.registerPlayer,{teamToken,playerToken,displayName:"Player "+i});
  players.push({teamToken,playerToken,id:p.playerId});
 }
 const p=await t.mutation(api.players.registerPlayer,{teamToken:ids.teams[2].token,playerToken:"b".repeat(64),displayName:"Other Player"});
 await t.mutation(api.admin.setFinishRoster,{adminToken,teamId:ids.teams[0].id,captainId:players[0].id,players:players.map(p=>p.id),code});
 await t.mutation(api.admin.setFinishRoster,{adminToken,teamId:ids.teams[2].id,captainId:p.playerId,players:[p.playerId],code:"F0123456789ABCDEF"});
 const status=(i=0)=>t.query(api.finish.status,{teamToken:players[i].teamToken,playerToken:players[i].playerToken,clockTick:Date.now()});
 const protocol=()=>t.query(api.finishProtocol.get,{adminToken,clockTick:Date.now()});
 return {t,...ids,players,status,protocol};
}
afterEach(()=>vi.useRealTimers());

it("switches in place, freezes at observed manual arrival, and ranks without relying on Encounter answer time",async()=>{
 const {t,game,teams,players,status,protocol}=await fixture();
 const manual=(at:number,token=adminToken)=>t.mutation(anyApi.admin.confirmManualFinish,{adminToken:token,teamId:teams[0].id,arrivedAt:at});
 expect(await status()).toMatchObject({phase:"pending",serverNow:start,unifiedFinish:true,capitalAtCutoff:null,target:null});
 expect(await t.query(api.players.admission,{teamToken:teams[0].token})).toMatchObject({unifiedFinish:true,finishEnd:closes});
 await expect(t.mutation(anyApi.admin.waiveGpsFinish,{adminToken})).rejects.toThrow("начала финиша");
 await expect(manual(cutoff)).rejects.toThrow("окна финиша");
 vi.setSystemTime(cutoff);
 await t.mutation(internal.finish.freezeCapital,{gameId:game});
 expect(await status()).toMatchObject({phase:"gather",capitalAtCutoff:120,finishCapital:120,penalty:0,target,code:null});
 expect(await t.query(api.finish.status,{teamToken:teams[1].token,playerToken:""})).toMatchObject({target,code:null,capitalAtCutoff:140});
 vi.setSystemTime(cutoff+59_999);
 expect(await status()).toMatchObject({finishCapital:120,penalty:0});
 vi.setSystemTime(cutoff+60_000);
 expect(await status()).toMatchObject({finishCapital:119,penalty:1});
 vi.setSystemTime(cutoff+13*60_000);
 const arrivedAt=cutoff+12*60_000+40_000;
 await expect(manual(arrivedAt,"c".repeat(64))).rejects.toThrow("Административная сессия");
 await expect(manual(Date.now()+1)).rejects.toThrow("окна финиша");
 expect(await t.mutation(api.finish.checkIn,{teamToken:players[0].teamToken,playerToken:players[0].playerToken,...target,accuracy:6,measuredAt:Date.now()})).toMatchObject({present:1,code:null});
 await manual(arrivedAt);
 await manual(arrivedAt);
 await expect(manual(arrivedAt+1000)).rejects.toThrow("нельзя заменить");
 vi.setSystemTime(cutoff+20*60_000);
 expect(await status(1)).toMatchObject({phase:"gather",capitalAtCutoff:120,finishCapital:108,penalty:12,issuedAt:arrivedAt,finishMethod:"manual",code});
 expect(await t.run(ctx=>ctx.db.query("finishFixes").collect())).toHaveLength(0);
 vi.setSystemTime(closes);
 expect(await status()).toMatchObject({phase:"closed",code:null,finishCapital:108,penalty:12,finishMethod:"manual"});
 expect((await protocol())!.rows.map(r=>[r.teamId,r.rank,r.capital,r.gps.method,r.gps.acceptedAt])).toEqual([
  [teams[0].id,1,108,"manual",null],[teams[1].id,null,110,null,null],[teams[2].id,null,70,null,null],
 ]);
 const waived=await t.mutation(anyApi.admin.waiveGpsFinish,{adminToken});
 expect(await t.mutation(anyApi.admin.waiveGpsFinish,{adminToken})).toEqual(waived);
 expect((await protocol())!).toMatchObject({gpsWaived:true,official:true,rows:[
  {teamId:teams[1].id,rank:1,capital:140,penalty:0,gps:{passed:false,method:null}},
  {teamId:teams[0].id,rank:2,capital:120,penalty:0,gps:{passed:true,method:"manual"}},
  {teamId:teams[2].id,rank:3,capital:100,penalty:0},
 ]});
 expect(await status()).toMatchObject({gpsWaived:true,finishCapital:120,penalty:0,code:null});
 const log=await t.run(ctx=>ctx.db.query("actionLog").collect());
 expect(log.filter(l=>l.action==="finish_manual_confirmed")).toHaveLength(1);
 expect(log.filter(l=>l.action==="finish_gps_waived")).toHaveLength(1);
});

it("issues the GPS code only after all rostered players arrive and preserves the first verified finish",async()=>{
 const {t,players,teams,status}=await fixture();
 vi.setSystemTime(cutoff+5*60_000);
 const gps=(i:number)=>t.mutation(api.finish.checkIn,{teamToken:players[i].teamToken,playerToken:players[i].playerToken,...target,accuracy:6,measuredAt:Date.now()});
 expect(await gps(0)).toMatchObject({code:null,inside:1,expected:2});
 expect(await gps(1)).toMatchObject({code,inside:2,penalty:5,finishCapital:115,finishMethod:"gps",issuedAt:Date.now()});
 await expect(t.mutation(anyApi.admin.confirmManualFinish,{adminToken,teamId:teams[0].id,arrivedAt:cutoff+60_000})).rejects.toThrow("нельзя заменить");
 expect(await status()).toMatchObject({code,penalty:5,finishCapital:115,finishMethod:"gps"});
});

it("enables the mode without launching only on the exact staged game and six verified teams",async()=>{
 vi.useFakeTimers();vi.setSystemTime(start-1);
 const t=convexTest(schema,modules);
 const game=await t.run(ctx=>ctx.db.insert("gameConfig",{title:"Staged test",status:"setup",startsAt:start,endsAt:cutoff,finishEndsAt:closes,finishTarget:target,mandatoryGps:true,inventoryLimit:6}));
 const change=()=>t.mutation(anyApi.finish.enableUnified343,{});
 await expect(change()).rejects.toThrow("expected pre-start");
 await t.run(async ctx=>{
  for(const tid of ["12427","127458","152174","184450","194825","199752"]){
   const teamId=await ctx.db.insert("teams",{name:tid,sessionToken:"seed"+tid,active:true,score:0,createdAt:start-100});
   await ctx.db.insert("encounterTeamLinks",{encounterGameId:"83309",encounterTeamId:tid,teamId,status:"verified",linkedAt:start-100});
  }
 });
 expect(await change()).toEqual({status:"setup",unifiedFinish:true,cutoff,closes});
 expect(await t.run(ctx=>ctx.db.get(game))).toMatchObject({status:"setup",unifiedFinish:true,startsAt:start,endsAt:cutoff,finishEndsAt:closes});
 vi.setSystemTime(start);
 await expect(change()).rejects.toThrow("expected pre-start");
});
