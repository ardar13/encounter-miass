import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

async function hash(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function setup() {
  const t = convexTest(schema, modules);
  const teamToken = "a".repeat(64);
  const teamId = await t.run(async (ctx) => ctx.db.insert("teams", {
    name: "Команда теста",
    sessionToken: await hash(teamToken),
    score: 0,
    createdAt: Date.now(),
    active: true,
  }));
  return { t, teamToken, teamId };
}

describe("individual player identity", () => {
  it("registers an individual player and returns only their own profile", async () => {
    const { t, teamToken, teamId } = await setup();
    const playerToken = "b".repeat(64);
    const registered = await t.mutation(api.players.registerPlayer, {
      teamToken, displayName: "  Штурман   1 ", playerToken,
    });
    expect(registered).toMatchObject({
      displayName: "Штурман 1",
      teamName: "Команда теста",
      duplicate: false,
    });
    const profile = await t.query(api.players.myProfile, { playerToken });
    expect(profile).toMatchObject({
      playerId: registered.playerId,
      displayName: "Штурман 1",
      teamId,
      teamName: "Команда теста",
    });
    const stored = await t.run(async (ctx) => ({
      players: await ctx.db.query("players").collect(),
      sessions: await ctx.db.query("playerSessions").collect(),
    }));
    expect(stored.players).toHaveLength(1);
    expect(stored.sessions).toHaveLength(1);
    expect(stored.sessions[0].tokenHash).toBe(await hash(playerToken));
    expect(stored.sessions[0].tokenHash).not.toBe(playerToken);
  });

  it("makes registration idempotent after a lost response", async () => {
    const { t, teamToken } = await setup();
    const args = { teamToken, displayName: "Капитан", playerToken: "c".repeat(64) };
    const first = await t.mutation(api.players.registerPlayer, args);
    const retry = await t.mutation(api.players.registerPlayer, args);
    expect(retry.playerId).toBe(first.playerId);
    expect(retry.duplicate).toBe(true);
    expect(await t.run(async (ctx) => ctx.db.query("players").collect())).toHaveLength(1);
  });

  it("does not allow a player token to be rebound to another team or name", async () => {
    const { t, teamToken } = await setup();
    const playerToken = "d".repeat(64);
    await t.mutation(api.players.registerPlayer, { teamToken, displayName: "Игрок", playerToken });
    const otherTeamToken = "e".repeat(64);
    await t.run(async (ctx) => ctx.db.insert("teams", {
      name: "Другая команда",
      sessionToken: await hash(otherTeamToken),
      score: 0,
      createdAt: Date.now(),
      active: true,
    }));
    await expect(t.mutation(api.players.registerPlayer, {
      teamToken: otherTeamToken, displayName: "Игрок", playerToken,
    })).rejects.toThrow("уже использован или отозван");
    await expect(t.mutation(api.players.registerPlayer, {
      teamToken, displayName: "Другое имя", playerToken,
    })).rejects.toThrow("уже связан с другим именем");
  });

  it("rejects duplicate names within one team and invalid player tokens", async () => {
    const { t, teamToken } = await setup();
    await t.mutation(api.players.registerPlayer, {
      teamToken, displayName: "Игрок", playerToken: "f".repeat(64),
    });
    await expect(t.mutation(api.players.registerPlayer, {
      teamToken, displayName: " игрок ", playerToken: "1".repeat(64),
    })).rejects.toThrow("уже зарегистрирован");
    await expect(t.mutation(api.players.registerPlayer, {
      teamToken, displayName: "Второй", playerToken: "short",
    })).rejects.toThrow("Некорректный ключ регистрации игрока");
  });

  it("revokes the individual session and blocks further profile access", async () => {
    const { t, teamToken } = await setup();
    const playerToken = "2".repeat(64);
    await t.mutation(api.players.registerPlayer, {
      teamToken, displayName: "Игрок", playerToken,
    });
    expect(await t.mutation(api.players.revokeMySession, { playerToken })).toEqual({ ok: true });
    await expect(t.query(api.players.myProfile, { playerToken }))
      .rejects.toThrow("не найдена или отозвана");
  });

  it("rejects player registration when the parent team is inactive", async () => {
    const { t, teamId, teamToken } = await setup();
    await t.run(async (ctx) => ctx.db.patch(teamId, { active: false }));
    await expect(t.mutation(api.players.registerPlayer, {
      teamToken, displayName: "Игрок", playerToken: "3".repeat(64),
    })).rejects.toThrow("Команда не найдена или отключена");
  });
  it("deletes the last location when the player revokes their session", async () => {
    const { t, teamToken } = await setup();
    const playerToken = "8".repeat(64);
    await t.mutation(api.players.registerPlayer, { teamToken, displayName: "Отзыв GPS", playerToken });
    await t.run(async (ctx) => ctx.db.insert("gameConfig", {
      title: "Тест", status: "live", startsAt: Date.now() - 60_000,
      endsAt: Date.now() + 60_000, inventoryLimit: 10,
    }));
    await t.mutation(api.players.shareMyLocation, {
      playerToken, latitude: 55, longitude: 60, accuracy: 10, measuredAt: Date.now(),
    });
    await t.mutation(api.players.revokeMySession, { playerToken });
    expect(await t.run(async (ctx) => ctx.db.query("playerLocations").collect())).toHaveLength(0);
  });


  it("rejects GPS sharing when game configuration is missing or duplicated", async () => {
    const { t, teamToken } = await setup();
    const playerToken = "7".repeat(64);
    await t.mutation(api.players.registerPlayer, { teamToken, displayName: "GPS config", playerToken });
    await expect(t.mutation(api.players.shareMyLocation, {
      playerToken, latitude: 55, longitude: 60, accuracy: 10, measuredAt: Date.now(),
    })).rejects.toThrow("Игровая конфигурация не настроена однозначно");
    await t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 0; i < 2; i++) await ctx.db.insert("gameConfig", {
        title: `Дублирующая игра ${i}`, status: "live",
        startsAt: now - 60_000, endsAt: now + 60_000, inventoryLimit: 10,
      });
    });
    await expect(t.mutation(api.players.shareMyLocation, {
      playerToken, latitude: 55, longitude: 60, accuracy: 10, measuredAt: Date.now(),
    })).rejects.toThrow("Игровая конфигурация не настроена однозначно");
    expect(await t.run(async (ctx) => ctx.db.query("playerLocations").collect())).toHaveLength(0);
  });

  it("shares one explicit current location during a live game and allows deletion", async () => {
    const { t, teamToken, teamId } = await setup();
    const playerToken = "4".repeat(64);
    await t.mutation(api.players.registerPlayer, { teamToken, displayName: "GPS", playerToken });
    await t.run(async (ctx) => ctx.db.insert("gameConfig", {
      title: "Тест", status: "live", startsAt: Date.now() - 60_000,
      endsAt: Date.now() + 60_000, inventoryLimit: 10,
    }));
    await t.mutation(api.players.shareMyLocation, {
      playerToken, latitude: 55.05, longitude: 60.1, accuracy: 15, measuredAt: Date.now(),
    });
    expect(await t.query(api.players.myLocationStatus, { playerToken })).toMatchObject({ sharing: true, accuracy: 15 });
    expect(await t.run(async (ctx) => ctx.db.query("playerLocations").collect())).toHaveLength(1);
    await t.mutation(api.players.shareMyLocation, {
      playerToken, latitude: 55.06, longitude: 60.11, accuracy: 12, measuredAt: Date.now(),
    });
    const rows = await t.run(async (ctx) => ctx.db.query("playerLocations").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ teamId, latitude: 55.06, longitude: 60.11 });
    await t.mutation(api.players.stopSharingLocation, { playerToken });
    expect(await t.query(api.players.myLocationStatus, { playerToken })).toEqual({ sharing: false });
    expect(await t.run(async (ctx) => ctx.db.query("playerLocations").collect())).toHaveLength(0);
  });

  it("rejects location without a player session or outside the live game window", async () => {
    const { t, teamToken } = await setup();
    await expect(t.mutation(api.players.shareMyLocation, {
      playerToken: "5".repeat(64), latitude: 55, longitude: 60, accuracy: 10, measuredAt: Date.now(),
    })).rejects.toThrow("не найдена или отозвана");
    const playerToken = "6".repeat(64);
    await t.mutation(api.players.registerPlayer, { teamToken, displayName: "Игрок GPS", playerToken });
    await t.run(async (ctx) => ctx.db.insert("gameConfig", {
      title: "Тест", status: "setup", startsAt: Date.now(), endsAt: Date.now() + 60_000, inventoryLimit: 10,
    }));
    await expect(t.mutation(api.players.shareMyLocation, {
      playerToken, latitude: 55, longitude: 60, accuracy: 10, measuredAt: Date.now(),
    })).rejects.toThrow("только во время активной игры");
  });

  it("rejects GPS sharing after the configured game end", async () => {
    const { t, teamToken } = await setup();
    const playerToken = "9".repeat(64);
    await t.mutation(api.players.registerPlayer, { teamToken, displayName: "После игры", playerToken });
    await t.run(async (ctx) => ctx.db.insert("gameConfig", {
      title: "Тест", status: "live", startsAt: Date.now() - 120_000,
      endsAt: Date.now() - 1, inventoryLimit: 10,
    }));
    await expect(t.mutation(api.players.shareMyLocation, {
      playerToken, latitude: 55, longitude: 60, accuracy: 10, measuredAt: Date.now(),
    })).rejects.toThrow("только во время активной игры");
    expect(await t.run(async (ctx) => ctx.db.query("playerLocations").collect())).toHaveLength(0);
  });

  it("validates coordinate bounds and accuracy", async () => {
    const { t, teamToken } = await setup();
    const playerToken = "7".repeat(64);
    await t.mutation(api.players.registerPlayer, { teamToken, displayName: "Проверка GPS", playerToken });
    await t.run(async (ctx) => ctx.db.insert("gameConfig", {
      title: "Тест", status: "live", startsAt: Date.now() - 60_000,
      endsAt: Date.now() + 60_000, inventoryLimit: 10,
    }));
    const base = { playerToken, longitude: 60, accuracy: 10, measuredAt: Date.now() };
    await expect(t.mutation(api.players.shareMyLocation, { ...base, latitude: 91 }))
      .rejects.toThrow("Некорректная широта");
    await expect(t.mutation(api.players.shareMyLocation, { ...base, latitude: 55, accuracy: 1001 }))
      .rejects.toThrow("Недопустимая точность GPS");
  });

});
async function liveFixture(){
 const {t,teamToken,teamId}=await setup();
 const adminToken="9".repeat(64),playerToken="2".repeat(64),run="4".repeat(32);
 const game=await t.run(async ctx=>{
   const now=Date.now();
   await ctx.db.insert("adminSessions",{tokenHash:await hash(adminToken),createdAt:now,lastUsedAt:now,expiresAt:now+3600000});
   return ctx.db.insert("gameConfig",{title:"GPS",startsAt:now-600000,endsAt:now+3600000,status:"live",inventoryLimit:12});
 });
 await t.mutation(api.players.registerPlayer,{teamToken,playerToken,displayName:"Пилот"});
 const info={playerToken,teamToken,run};
 const fix={...info,measuredAt:Date.now(),latitude:55.01,longitude:60.01,accuracy:25};
 return {t,teamId,adminToken,game,info,fix};
}
it("rejects delayed GPS after stop and prevents an old tab stopping a new run",async()=>{
 const {t,info,fix}=await liveFixture();
 await expect(t.mutation(api.players.shareMyLocation,fix)).rejects.toThrow("остановлен");
 await t.mutation(api.players.beginGps,info);
 await t.mutation(api.players.shareMyLocation,fix);
 const second={...info,run:"5".repeat(32)};
 await t.mutation(api.players.beginGps,second);
 expect((await t.mutation(api.players.stopSharingLocation,{run:info.run,playerToken:info.playerToken})).ok).toBe(false);
 await t.mutation(api.players.stopSharingLocation,{run:second.run,playerToken:info.playerToken});
 await expect(t.mutation(api.players.shareMyLocation,{...fix,...second})).rejects.toThrow("остановлен");
 expect(await t.run(ctx=>ctx.db.query("playerLocations").collect())).toHaveLength(0);
});
it("limits GPS to the matching team and drops late positions",async()=>{
 const {t,info,fix}=await liveFixture();
 const other="3".repeat(64);
 await t.run(async ctx=>ctx.db.insert("teams",{name:"Другая",sessionToken:await hash(other),createdAt:Date.now(),score:0,active:true}));
 await expect(t.mutation(api.players.beginGps,{...info,teamToken:other})).rejects.toThrow("команду");
 await t.mutation(api.players.beginGps,info);
 await t.mutation(api.players.shareMyLocation,fix);
 await expect(t.mutation(api.players.shareMyLocation,{...fix,measuredAt:fix.measuredAt-5000})).rejects.toThrow("старая");
});
it("shows missing players and expires GPS at game end even if nobody closes the game",async()=>{
 const {t,info,fix,adminToken,game}=await liveFixture();
 await t.mutation(api.players.beginGps,info);
 await t.mutation(api.players.shareMyLocation,fix);
 await t.mutation(api.players.registerPlayer,{teamToken:info.teamToken,displayName:"Второй",playerToken:"f".repeat(64)});
 const live=await t.query(api.admin.liveDispatch,{adminToken});
 expect(live.roster).toHaveLength(2); expect(live.players).toHaveLength(1);
 await t.run(ctx=>ctx.db.patch(game,{endsAt:Date.now()-1}));
 await t.mutation(internal.players.expireGps,{});
 expect(await t.run(ctx=>ctx.db.query("playerLocations").collect())).toHaveLength(0);
});
it("keeps only the latest of two fixes per device for fifty registered players",async()=>{
 const {t,info,adminToken,fix}=await liveFixture();
 const devices=[info];
 for(let i=1;i<50;i++){
   const playerToken=await hash("device-"+i);
   await t.mutation(api.players.registerPlayer,{teamToken:info.teamToken,playerToken,displayName:"Тест "+i});
   devices.push({...info,playerToken});
 }
 await Promise.all(devices.map(d=>t.mutation(api.players.beginGps,d)));
 for(const accuracy of [30,14])await Promise.all(devices.map(d=>t.mutation(api.players.shareMyLocation,{...fix,...d,accuracy,measuredAt:Date.now()})));
 const live=await t.query(api.admin.liveDispatch,{adminToken});
 expect(live.players).toHaveLength(50);
 expect(live.players.every(p=>p.accuracy===14)).toBe(true);
},30000);

it("rehearses four hours with ten teams, fifty GPS senders and one dispatcher in isolation",async()=>{
 const {t,info,game,adminToken,fix}=await liveFixture();
 const start=Date.now(), end=start+4*3600000;
 const clock=vi.spyOn(Date,"now").mockReturnValue(start);
 try{
  await t.run(async ctx=>{
   await ctx.db.patch(game,{startsAt:start,endsAt:end});
   const admin=await ctx.db.query("adminSessions").unique();
   await ctx.db.patch(admin!._id,{expiresAt:start+8*3600000});
  });
  const devices=[info];
  for(let i=0;i<10;i++){
   const teamToken=i===0?info.teamToken:await hash("crew-"+i);
   if(i)await t.run(async ctx=>ctx.db.insert("teams",{name:"Экипаж "+i,sessionToken:await hash(teamToken),score:0,createdAt:start,active:true}));
   for(let j=i===0?1:0;j<5;j++){
    const playerToken=await hash("test-player-"+i+"-"+j);
    await t.mutation(api.players.registerPlayer,{teamToken,playerToken,displayName:"Пилот "+i+"-"+j});
    devices.push({teamToken,playerToken,run:playerToken.slice(0,32)});
   }
  }
  for(const d of devices)await t.mutation(api.players.beginGps,d);
  for(let n=0;n<480;n++){
   const measuredAt=start+30000*n;
   clock.mockReturnValue(measuredAt);
   await Promise.all(devices.map((d,i)=>t.mutation(api.players.shareMyLocation,{...fix,...d,latitude:55+i/1000,longitude:60+n/10000,measuredAt})));
   if(n%2===0)await t.mutation(internal.players.expireGps,{});
   const view=await t.query(api.admin.liveDispatch,{adminToken});
   expect(view.teams).toHaveLength(10);
   expect(view.players).toHaveLength(50);
   expect(view.players.every(p=>p.measuredAt===measuredAt)).toBe(true);
  }
  clock.mockReturnValue(end);
  await t.mutation(internal.players.expireGps,{});
  expect(await t.run(ctx=>ctx.db.query("playerLocations").collect())).toHaveLength(0);
 }finally{clock.mockRestore();}
},180000);

it("allows multiple team members to target one point without GPS or leaking plans",async()=>{
 const {t,info}=await liveFixture();
 const other="6".repeat(64),second="8".repeat(64);
 const objectId=await t.run(async ctx=>{
  await ctx.db.insert("teams",{name:"Другая",sessionToken:await hash(other),createdAt:Date.now(),score:0,active:true});
  return ctx.db.insert("mapObjects",{code:"T",title:"Test",x:10,y:15,kind:"cache",points:0,status:"available",unique:false,createdAt:Date.now()});
 });
 const teamToken=info.teamToken;
 await t.mutation(api.players.registerPlayer,{teamToken,playerToken:second,displayName:"Пеший"});
 await t.mutation(api.players.setDestination,{teamToken,playerToken:info.playerToken,objectId,mode:"car"});
 await t.mutation(api.players.setDestination,{teamToken,playerToken:second,objectId,mode:"walk"});
 expect(await t.query(api.players.teamPlans,{teamToken})).toHaveLength(2);
 expect(await t.query(api.players.teamPlans,{teamToken:other})).toHaveLength(0);
 await expect(t.mutation(api.players.setDestination,{teamToken:other,playerToken:second,objectId,mode:"walk"})).rejects.toThrow("команду");
 await t.mutation(api.players.setDestination,{teamToken,playerToken:second,mode:"walk"});
 expect(await t.query(api.players.teamPlans,{teamToken})).toHaveLength(1);
});

it("limits GPS to the chosen audience and drops team visibility on restart and stop",async()=>{
 const {t,info,fix,adminToken}=await liveFixture();
 const teammate={teamToken:info.teamToken,playerToken:"b".repeat(64)};
 const enemy={teamToken:"d".repeat(64),playerToken:"e".repeat(64)};
 await t.run(async ctx=>ctx.db.insert("teams",{name:"Другая",sessionToken:await hash(enemy.teamToken),createdAt:Date.now(),score:0,active:true}));
 await t.mutation(api.players.registerPlayer,{...teammate,displayName:"Пеший"});
 await t.mutation(api.players.registerPlayer,{...enemy,displayName:"Другой"});
 const read=async()=> (await t.query(api.players.squadPositions,teammate)).points;
 await t.mutation(api.players.beginGps,info);
 await t.mutation(api.players.shareMyLocation,fix);
 expect(await read()).toHaveLength(0);
 expect((await t.query(api.admin.liveDispatch,{adminToken})).players).toHaveLength(1);
 const run="8".repeat(32);
 await t.mutation(api.players.beginGps,{...info,run,shareTeam:true});
 expect(await read()).toHaveLength(0);
 await t.mutation(api.players.shareMyLocation,{...fix,run});
 expect(await read()).toMatchObject([{name:"Пилот",lat:fix.latitude,lon:fix.longitude}]);
 expect((await t.query(api.players.squadPositions,enemy)).points).toHaveLength(0);
 await expect(t.query(api.players.squadPositions,{...enemy,teamToken:info.teamToken})).rejects.toThrow("команду");
 await t.mutation(api.players.beginGps,info);
 expect(await read()).toHaveLength(0);
 await t.mutation(api.players.shareMyLocation,fix);
 expect(await read()).toHaveLength(0);
 await t.mutation(api.players.beginGps,{...info,run,shareTeam:true});
 await t.mutation(api.players.shareMyLocation,{...fix,run});
 await t.mutation(api.players.stopSharingLocation,{run,playerToken:info.playerToken});
 expect(await read()).toHaveLength(0);
});

it("checks in before kickoff, isolates two phones and resumes only with fresh GPS",async()=>{
 const {t,info,fix,teamId,game}=await liveFixture();
 const start=Date.now()+700000;
 const a={...info,teamToken:"5".repeat(64)},b={teamToken:"6".repeat(64),playerToken:"7".repeat(64),run:"8".repeat(32)};
 const obj=await t.run(async ctx=>{
   await ctx.db.patch(game,{mandatoryGps:true,startsAt:start,endsAt:start+14400000});
   const link={teamId,encounterGameId:"83309",encounterTeamId:"demo"};
   await ctx.db.insert("encounterTeamLinks",{...link,status:"verified",linkedAt:Date.now()});
   for(const user of [a,b])await ctx.db.insert("teamSessions",{...link,source:"encounter_launch",tokenHash:await hash(user.teamToken),createdAt:Date.now(),lastUsedAt:Date.now(),expiresAt:start+20000000});
   return ctx.db.insert("mapObjects",{code:"T",title:"Test",x:10,y:15,kind:"cache",points:0,status:"available",unique:false,createdAt:Date.now()});
 });
 await t.mutation(api.players.registerPlayer,{teamToken:b.teamToken,playerToken:b.playerToken,displayName:"Пеший"});
 const clock=vi.spyOn(Date,"now").mockReturnValue(start-600001);
 const send=(who:typeof a)=>t.mutation(api.players.shareMyLocation,{...fix,...who,measuredAt:Date.now()});
 const action=(who:typeof a)=>t.mutation(api.players.setDestination,{teamToken:who.teamToken,playerToken:who.playerToken,mode:"walk",objectId:obj});
 const map=(who:typeof a)=>t.query(api.game.listMapObjects,{teamToken:who.teamToken});
 try{
  await expect(t.mutation(api.players.beginGps,a)).rejects.toThrow("GPS");
  clock.mockReturnValue(start-600000);
  await t.mutation(api.players.beginGps,a);
  await send(a);
  await t.mutation(internal.players.expireGps,{});
  expect(await t.query(api.players.admission,a)).toMatchObject({required:true,expires:start-480000});
  expect(await map(a)).toHaveLength(0);
  clock.mockReturnValue(start-15000);
  await send(a);
  await expect(send({...a,teamToken:b.teamToken})).rejects.toThrow("GPS");
  clock.mockReturnValue(start);
  expect(await map(a)).toHaveLength(1);
  expect(await map(b)).toHaveLength(0);
  await expect(action(b)).rejects.toThrow("GPS");
  await t.mutation(api.players.beginGps,b);
  await send(b);
  await action(b);
  clock.mockReturnValue(start+105000);
  await expect(action(a)).rejects.toThrow("GPS");
  await action(b);
  await t.mutation(internal.players.expireGps,{});
  expect(await map(a)).toHaveLength(0);
  await send(a);await action(a);
  await t.mutation(api.players.stopSharingLocation,{run:a.run,playerToken:a.playerToken});
  await expect(action(a)).rejects.toThrow("GPS");
  await action(b);
  clock.mockReturnValue(start+14400000);
  await expect(send(b)).rejects.toThrow("активной игры");
  await expect(action(b)).rejects.toThrow("GPS");
 }finally{clock.mockRestore();}
});
