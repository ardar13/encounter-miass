import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { finishDistance,withinFinish } from "./finishGeometry";

const modules=import.meta.glob("./**/*.ts");
const cutoff=Date.parse("2026-12-19T21:00:00Z");
const closes=cutoff+30*60_000;
const code="FA1234567890BCDEF";
const target={latitude:55.047,longitude:60.109};
const metersPerDegree=6_371_008.8*Math.PI/180;
const coordinate=(east:number,north=0,accuracy=6)=>({latitude:55.047+north/metersPerDegree,longitude:60.109+east/(metersPerDegree*Math.cos(55.047*Math.PI/180)),accuracy});
async function hash(value:string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");
}
async function fixture() {
  vi.useFakeTimers();
  vi.setSystemTime(cutoff-100_000);
  const t=convexTest(schema,modules);
  const adminToken="9".repeat(64), secret="1".repeat(64);
  const ids = await t.run(async ctx=>{
    await ctx.db.insert("adminSessions",{tokenHash:await hash(adminToken),createdAt:Date.now(),expiresAt:closes+60_000,lastUsedAt:Date.now()});
    const game=await ctx.db.insert("gameConfig",{title:"Test finish",status:"live",startsAt:cutoff-4*3600000,endsAt:cutoff,inventoryLimit:10});
    const team=await ctx.db.insert("teams",{name:"Finish fixture",sessionToken:await hash(secret),active:true,score:0,createdAt:Date.now()});
    const link=await ctx.db.insert("encounterTeamLinks",{encounterGameId:"83319",encounterTeamId:"101",teamId:team,status:"verified",linkedAt:Date.now()});
    expect(link).toBeTruthy();
    const tokens=Array.from({length:6},(_,i)=>(i+2).toString().repeat(64));
    for (const token of tokens) await ctx.db.insert("teamSessions",{
      teamId:team,tokenHash:await hash(token),encounterGameId:"83319",encounterTeamId:"101",source:"encounter_launch",createdAt:Date.now(),expiresAt:closes+60_000,lastUsedAt:Date.now(),
    });
    await ctx.db.insert("teamBalances",{teamId:team,resourceCode:"CAPITAL",amount:110,updatedAt:Date.now()});
    return {game,team,tokens};
  });
  const units=await Promise.all(ids.tokens.map((teamToken,i)=>{
    const playerToken=(i+10).toString(16).repeat(64);
    return t.mutation(api.players.registerPlayer,{teamToken,playerToken,displayName:"Player "+i})
      .then(p=>({teamToken,playerToken,id:p.playerId}));
  }));
  await t.mutation(api.admin.configureFinish,{adminToken,closes,...target});
  await t.mutation(api.admin.setFinishRoster,{adminToken,teamId:ids.team,players:units.slice(0,5).map(u=>u.id),captainId:units[0].id,code});
  const args=(i:number)=>({teamToken:units[i].teamToken,playerToken:units[i].playerToken});
  return {t,units,args,adminToken,ids,fix:(i:number,east:number,north=0,accuracy=6,measuredAt=Date.now())=>t.mutation(api.finish.checkIn,{...args(i),...coordinate(east,north,accuracy),measuredAt})};
}
afterEach(()=>vi.useRealTimers());
describe("finish circle",()=>{
  it("accepts exactly 30 m from the fixed center and rejects any material excess",()=>{
    expect(finishDistance(target,coordinate(0,30))).toBeCloseTo(30,8);
    expect(withinFinish(finishDistance(target,coordinate(0,30)))).toBe(true);
    expect(withinFinish(finishDistance(target,coordinate(0,30.0001)))).toBe(false);
  });
  it("requires five fresh fixes at the fixed point and delivers the same code to all five",async()=>{
    const {t,args,fix}=await fixture();
    await expect(fix(0,0)).rejects.toThrow("окно финиша");
    expect((await t.query(api.finish.status,args(0))).target).toBeNull();
    vi.setSystemTime(cutoff+100);
    for(const i of [0,1,2,3])await fix(i,90);
    expect(await t.query(api.finish.status,args(0))).toMatchObject({present:4,inside:0,expected:5,code:null,target});
    expect(await fix(4,90)).toMatchObject({present:5,inside:0,code:null});
    vi.setSystemTime(cutoff+150);
    for(const i of [0,1,2,3])expect((await fix(i,0)).code).toBeNull();
    vi.setSystemTime(cutoff+200);
    expect(await fix(4,0,30.001)).toMatchObject({present:5,inside:4,code:null});
    await expect(fix(4,0,0,6,cutoff+190)).rejects.toThrow("более старая");
    vi.setSystemTime(cutoff+300);
    expect(await fix(4,0,30)).toMatchObject({code,present:5,inside:5});
    for(const i of [0,1,2,3,4])expect((await t.query(api.finish.status,args(i))).code).toBe(code);
    expect(await t.query(api.finish.status,args(5))).toMatchObject({code:null,target:null,inside:0});
    const outsider="9".repeat(64), outsiderMember="8".repeat(64);
    await t.run(async ctx=>{await ctx.db.insert("teams",{name:"Outside",sessionToken:await hash(outsider),active:true,score:0,createdAt:Date.now()});});
    await t.mutation(api.players.registerPlayer,{teamToken:outsider,playerToken:outsiderMember,displayName:"Outside"});
    expect(await t.query(api.finish.status,{teamToken:outsider,playerToken:outsiderMember})).toMatchObject({code:null,target:null,inside:0});
    await expect(t.query(api.finish.status,{...args(2),playerToken:outsiderMember})).rejects.toThrow("команду и профиль");
    const persisted=await t.run(async ctx=>({fixes:await ctx.db.query("finishFixes").collect(),rows:await ctx.db.query("finishRosters").collect()}));
    expect(persisted.fixes).toHaveLength(0);
    expect(persisted.rows[0].finishCapital).toBe(110);
  });
  it("cannot use stale in-circle fixes from another moment",async()=>{
    const {t,args,fix}=await fixture();
    vi.setSystemTime(cutoff+100);
    for(const i of [0,1,2,3])await fix(i,0);
    vi.setSystemTime(cutoff+46_000);
    expect(await fix(4,0)).toMatchObject({present:1,inside:1,code:null});
    expect((await t.query(api.finish.status,args(0))).code).toBeNull();
  });
  it("uses the cutoff snapshot, not an altered balance later in the finish window",async()=>{
    const {t,ids,args,fix,adminToken}=await fixture();
    vi.setSystemTime(cutoff);
    await t.mutation(internal.finish.freezeCapital,{gameId:ids.game});
    await t.run(async ctx=>{
      const bal=await ctx.db.query("teamBalances").withIndex("by_team_resource",q=>q.eq("teamId",ids.team).eq("resourceCode","CAPITAL")).unique();
      await ctx.db.patch(bal!._id,{amount:999});
    });
    vi.setSystemTime(cutoff+12*60_000+40_000);
    for(let i=0;i<5;i++)await fix(i,0);
    expect(await t.query(api.finish.status,args(0))).toMatchObject({code,penalty:12});
    vi.setSystemTime(cutoff+18*60_000);
    expect(await t.query(api.finish.status,args(4))).toMatchObject({code,penalty:12});
    const results=await t.run(ctx=>ctx.db.query("finishRosters").collect());
    expect(results[0].finishCapital).toBe(98);
    expect((await t.query(api.admin.finishStandings,{adminToken}))?.rows[0].acceptedAt).toBeNull();
    vi.setSystemTime(closes+2000);
    await expect(t.mutation(api.admin.confirmEncounterFinish,{adminToken,teamId:ids.team,acceptedAt:closes+1000})).rejects.toThrow("окно финиша");
    await t.mutation(api.admin.confirmEncounterFinish,{adminToken,teamId:ids.team,acceptedAt:cutoff+12*60_000+40_000});
    expect((await t.query(api.admin.finishStandings,{adminToken}))?.rows[0]).toMatchObject({capital:98,penalty:12,acceptedAt:cutoff+12*60_000+40_000});
  });
  it("does not accept stale, inaccurate, unrostered, reused-device, or after-window check-ins",async()=>{
    const {t,args,fix,adminToken,ids,units}=await fixture();
    vi.setSystemTime(cutoff+50_000);
    await expect(fix(5,0)).rejects.toThrow("заявленный состав");
    await expect(fix(0,0,0,30)).rejects.toThrow("GPS неточен");
    await expect(fix(0,0,0,5,cutoff+500)).rejects.toThrow("свежая координата");
    await fix(0,0);
    await expect(t.mutation(api.finish.checkIn,{...args(0),playerToken:args(1).playerToken,...coordinate(0),measuredAt:Date.now()})).rejects.toThrow("своего устройства");
    await expect(t.mutation(api.admin.setFinishRoster,{adminToken,teamId:ids.team,players:[units[0].id],captainId:units[0].id,code})).rejects.toThrow("состав уже зафиксирован");
    await expect(t.mutation(api.game.submitEvidence,{teamToken:args(0).teamToken,claim:"Valid submission",evidenceLootIds:[],idempotencyKey:"test-after-cutoff"})).rejects.toThrow("Приём досье завершён");
    vi.setSystemTime(closes);
    await expect(fix(0,0)).rejects.toThrow("окно финиша");
  });
});
