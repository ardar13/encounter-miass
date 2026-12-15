import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const secret = "test-admin-secret-that-is-long-enough";

async function hash(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

describe("organizer sessions", () => {
  it("rejects an incorrect secret and issues only a hashed session token on login", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      await expect(t.mutation(api.admin.login, { adminSecret: "wrong-secret" }))
        .rejects.toThrow("Неверный административный ключ");
      const result = await t.mutation(api.admin.login, { adminSecret: secret });
      expect(result.ok).toBe(true);
      expect(result.token).toMatch(/^[a-f0-9]{64}$/);
      const stored = await t.run((ctx) => ctx.db.query("adminSessions").collect());
      expect(stored).toHaveLength(1);
      expect(stored[0].tokenHash).toBe(await hash(result.token));
      expect(stored[0].tokenHash).not.toBe(result.token);
      expect(stored[0].expiresAt - stored[0].createdAt).toBe(8 * 60 * 60_000);
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });

  it("removes expired session records when a new organizer logs in", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      await t.run(async (ctx) => {
        const now = Date.now();
        await ctx.db.insert("adminSessions", {
          tokenHash: "expired-session-hash", createdAt: now - 20_000, expiresAt: now - 1, lastUsedAt: now - 20_000,
        });
        await ctx.db.insert("adminSessions", {
          tokenHash: "active-session-hash", createdAt: now, expiresAt: now + 60_000, lastUsedAt: now,
        });
      });
      await t.mutation(api.admin.login, { adminSecret: secret });
      const sessions = await t.run((ctx) => ctx.db.query("adminSessions").collect());
      expect(sessions.map((session) => session.tokenHash)).toContain("active-session-hash");
      expect(sessions.map((session) => session.tokenHash)).not.toContain("expired-session-hash");
      expect(sessions).toHaveLength(2);
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });

  it("rejects expired sessions and revokes a session on logout", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      const login = await t.mutation(api.admin.login, { adminSecret: secret });
      await t.run(async (ctx) => {
        const session = await ctx.db.query("adminSessions").first();
        if (!session) throw new Error("session missing");
        await ctx.db.patch(session._id, { expiresAt: Date.now() - 1 });
      });
      await expect(t.query(api.admin.overview, { adminToken: login.token }))
        .rejects.toThrow("Административная сессия истекла или отозвана");

      const second = await t.mutation(api.admin.login, { adminSecret: secret });
      await t.mutation(api.admin.logout, { adminToken: second.token });
      await expect(t.query(api.admin.overview, { adminToken: second.token }))
        .rejects.toThrow("Административная сессия истекла или отозвана");
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });

  it("rejects organizer status changes when multiple game configs exist", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      const login = await t.mutation(api.admin.login, { adminSecret: secret });
      await t.run(async (ctx) => {
        const now = Date.now();
        for (let i = 0; i < 2; i++) await ctx.db.insert("gameConfig", {
          title: `Дублирующая игра ${i}`, status: "setup",
          startsAt: now + 60_000, endsAt: now + 3_600_000, inventoryLimit: 10,
        });
      });
      await expect(t.mutation(api.admin.setGameStatus, {
        adminToken: login.token, title: "Новая игра", status: "live",
        startsAt: Date.now() - 1, endsAt: Date.now() + 3_600_000, inventoryLimit: 10,
      })).rejects.toThrow("Игровая конфигурация не настроена однозначно");
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });

  it("exposes voluntarily shared latest coordinates only to a valid organizer during a live game", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      const adminLogin = await t.mutation(api.admin.login, { adminSecret: secret });
      const { teamId, playerId, playerToken } = await t.run(async (ctx) => {
        const teamId = await ctx.db.insert("teams", {
          name: "Команда GPS", score: 0, active: true, createdAt: Date.now(), sessionToken: "team-session",
        });
        const playerId = await ctx.db.insert("players", {
          teamId, displayName: "Игрок 1", normalizedName: "игрок 1", createdAt: Date.now(), active: true,
        });
        const playerToken = "9".repeat(64);
        await ctx.db.insert("playerSessions", {
          playerId, tokenHash: await hash(playerToken), createdAt: Date.now(), lastUsedAt: Date.now(),
        });
        await ctx.db.insert("playerLocations", {
          playerId, teamId, latitude: 55.05, longitude: 60.1, accuracy: 12,
          measuredAt: Date.now(), receivedAt: Date.now(), consentAt: Date.now(),
        });
        await ctx.db.insert("gameConfig", {
          title: "Ночная игра", status: "live", startsAt: Date.now() - 60_000,
          endsAt: Date.now() + 60_000, inventoryLimit: 10,
        });
        return { teamId, playerId, playerToken };
      });
      const result = await t.query(api.admin.liveDispatch, { adminToken: adminLogin.token });
      expect(result.active).toBe(true);
      expect(result.players).toHaveLength(1);
      expect(result.players[0]).toMatchObject({
        playerId, teamId, playerName: "Игрок 1", teamName: "Команда GPS",
        latitude: 55.05, longitude: 60.1, accuracy: 12, signalStatus: "fresh",
      });
      expect(result.teams).toHaveLength(1);
      expect(result.teams[0]).toMatchObject({
        teamId, teamName: "Команда GPS", activePlayerCount: 1,
        sharingPlayerCount: 1, signalStatus: "fresh",
      });
      await expect(t.query(api.admin.liveDispatch, { adminToken: "x".repeat(64) }))
        .rejects.toThrow("Административная сессия истекла или отозвана");
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });

  it("does not expose dispatch coordinates outside the active game window", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      const login = await t.mutation(api.admin.login, { adminSecret: secret });
      await t.run(async (ctx) => {
        await ctx.db.insert("gameConfig", {
          title: "Подготовка", status: "setup", startsAt: Date.now() + 60_000,
          endsAt: Date.now() + 120_000, inventoryLimit: 10,
        });
      });
      expect(await t.query(api.admin.liveDispatch, { adminToken: login.token }))
        .toMatchObject({ active: false, players: [] });
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });


  it("hides stale points and clears all shared coordinates when the organizer finishes the game", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      const login = await t.mutation(api.admin.login, { adminSecret: secret });
      await t.run(async (ctx) => {
        const teamId = await ctx.db.insert("teams", {
          name: "GPS", score: 0, active: true, createdAt: Date.now(), sessionToken: "team-gps",
        });
        const playerId = await ctx.db.insert("players", {
          teamId, displayName: "Старый сигнал", normalizedName: "старый сигнал",
          createdAt: Date.now(), active: true,
        });
        await ctx.db.insert("gameConfig", {
          title: "Тест GPS", status: "live", startsAt: Date.now() - 60_000,
          endsAt: Date.now() + 60_000, inventoryLimit: 10,
        });
        await ctx.db.insert("playerLocations", {
          playerId, teamId, latitude: 55, longitude: 60, accuracy: 10,
          measuredAt: Date.now() - 11 * 60_000, receivedAt: Date.now() - 11 * 60_000,
          consentAt: Date.now() - 11 * 60_000,
        });
      });
      const dispatch = await t.query(api.admin.liveDispatch, { adminToken: login.token });
      expect(dispatch.active).toBe(true);
      expect(dispatch.players).toHaveLength(0);
      await t.mutation(api.admin.setGameStatus, {
        adminToken: login.token, title: "Тест GPS", status: "finished",
        startsAt: Date.now() - 60_000, endsAt: Date.now() + 60_000, inventoryLimit: 10,
      });
      expect(await t.run(async (ctx) => ctx.db.query("playerLocations").collect())).toHaveLength(0);
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });


  it("returns the latest persisted action events only to an authenticated organizer", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      const login = await t.mutation(api.admin.login, { adminSecret: secret });
      const { teamId, objectId } = await t.run(async (ctx) => {
        const teamId = await ctx.db.insert("teams", {
          name: "Команда журнала", score: 0, active: true, createdAt: Date.now(), sessionToken: "audit-team",
        });
        const objectId = await ctx.db.insert("mapObjects", {
          code: "M-17", title: "Точка", kind: "cache", x: 10, y: 20,
          status: "taken", unique: true, points: 5, createdAt: Date.now(),
        });
        await ctx.db.insert("actionLog", {
          teamId, objectId, action: "claim_object", detail: "Команда захватила M-17", createdAt: Date.now() - 1,
        });
        await ctx.db.insert("economyLedger", {
          kind: "transfer", resourceCode: "CAPITAL", amount: 7,
          fromTeamId: teamId, actor: "team", reason: "Тестовый перевод",
          idempotencyKey: "audit-ledger-event", createdAt: Date.now(),
        });
        return { teamId, objectId };
      });
      const events = await t.query(api.admin.activityLog, { adminToken: login.token });
      expect(events).toHaveLength(2);
      expect(events.find((event:any) => event.eventType === "field")).toMatchObject({
        teamId, teamName: "Команда журнала", objectCode: "M-17",
        action: "claim_object", detail: "Команда захватила M-17",
      });
      expect(events.find((event:any) => event.eventType === "economy")).toMatchObject({
        teamId, teamName: "Команда журнала", action: "economy:transfer",
        detail: expect.stringContaining("7 CAPITAL"),
      });
      await expect(t.query(api.admin.activityLog, { adminToken: "x".repeat(64) }))
        .rejects.toThrow("Административная сессия истекла или отозвана");
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });


  it("links Encounter teams one-to-one and supports revocation without deleting history", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      const login = await t.mutation(api.admin.login, { adminSecret: secret });
      const { teamA, teamB } = await t.run(async (ctx) => {
        const teamA = await ctx.db.insert("teams", {
          name: "Команда А", score: 0, active: true, createdAt: Date.now(), sessionToken: "session-a",
        });
        const teamB = await ctx.db.insert("teams", {
          name: "Команда Б", score: 0, active: true, createdAt: Date.now(), sessionToken: "session-b",
        });
        return { teamA, teamB };
      });

      const first = await t.mutation(api.admin.linkEncounterTeam, {
        adminToken: login.token, encounterGameId: "83319", encounterTeamId: "501", teamId: teamA,
      });
      expect(first).toMatchObject({ ok: true, duplicate: false });
      expect(await t.mutation(api.admin.linkEncounterTeam, {
        adminToken: login.token, encounterGameId: "83319", encounterTeamId: "501", teamId: teamA,
      })).toMatchObject({ ok: true, duplicate: true });

      await expect(t.mutation(api.admin.linkEncounterTeam, {
        adminToken: login.token, encounterGameId: "83319", encounterTeamId: "501", teamId: teamB,
      })).rejects.toThrow("Эта команда Encounter уже связана");

      await expect(t.mutation(api.admin.linkEncounterTeam, {
        adminToken: login.token, encounterGameId: "83319", encounterTeamId: "502", teamId: teamA,
      })).rejects.toThrow("Команда приложения уже связана");

      const overview = await t.query(api.admin.encounterLinkOverview, {
        adminToken: login.token, encounterGameId: "83319",
      });
      expect(overview.links).toHaveLength(1);
      expect(overview.links[0]).toMatchObject({
        encounterTeamId: "501", teamId: teamA, teamName: "Команда А", status: "verified",
      });

      const linkId = await t.run(async (ctx) => {
        const link = await ctx.db.query("encounterTeamLinks").first();
        if (!link) throw new Error("link missing");
        return link._id;
      });
      expect(await t.mutation(api.admin.revokeEncounterTeamLink, {
        adminToken: login.token, linkId,
      })).toMatchObject({ ok: true, duplicate: false });
      const afterRevoke = await t.query(api.admin.encounterLinkOverview, {
        adminToken: login.token, encounterGameId: "83319",
      });
      expect(afterRevoke.links[0].status).toBe("revoked");
      expect(await t.run(async (ctx) => ctx.db.query("encounterTeamLinks").collect())).toHaveLength(1);
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });

  it("rejects malformed Encounter identifiers and unauthenticated link management", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      const login = await t.mutation(api.admin.login, { adminSecret: secret });
      await expect(t.query(api.admin.encounterLinkOverview, {
        adminToken: login.token, encounterGameId: "83319;drop",
      })).rejects.toThrow("Некорректный ID игры Encounter");
      await expect(t.query(api.admin.encounterLinkOverview, {
        adminToken: "x".repeat(64), encounterGameId: "83319",
      })).rejects.toThrow("Административная сессия истекла или отозвана");
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });

});
it("imports a complete private route atomically and opens an archive with a solved task",async()=>{
 const t=convexTest(schema,modules),adminToken="b".repeat(64),teamToken="a".repeat(64),now=Date.now();
 await t.run(async ctx=>{
  await ctx.db.insert("adminSessions",{tokenHash:await hash(adminToken),createdAt:now,lastUsedAt:now,expiresAt:now+600000});
  await ctx.db.insert("teams",{name:"Тест",sessionToken:await hash(teamToken),active:true,score:0,createdAt:now});
 });
 const list=await t.query(api.admin.moscowList,{adminToken});
 expect(list).toHaveLength(60);
 expect(list.reduce((sum,p)=>sum+p.amount,0)).toBe(900);
 const rows=await Promise.all(list.map(async p=>({code:p.code,zone:p.zone,latitude:55,longitude:60,hint:"Ориентир",checked:true,hash:await hash("TEST"+p.code),document:p.code.endsWith("-4")?"Закрытый текст":""})));
 await expect(t.mutation(api.admin.importMoscow,{adminToken,rows:rows.map((r,i)=>i===59?{...r,checked:false}:r)})).rejects.toThrow("строку");
 expect(await t.run(ctx=>ctx.db.query("mapObjects").collect())).toHaveLength(0);
 expect(await t.mutation(api.admin.importMoscow,{adminToken,rows})).toBe(60);
 await expect(t.mutation(api.admin.importMoscow,{adminToken,rows})).rejects.toThrow("новая база");
 expect(await t.query(api.game.listMapObjects,{teamToken})).toHaveLength(0);
 await t.run(async ctx=>{const game=await ctx.db.query("gameConfig").unique();await ctx.db.patch(game!._id,{status:"live",startsAt:now-10000,endsAt:now+600000});});
 const device="c".repeat(64),playerToken="d".repeat(64),run="e".repeat(32);
 const credentials={playerToken,teamToken:device,run};
 await t.run(async ctx=>{
   const teamId=(await ctx.db.query("teams").unique())!._id;
   const link={teamId,encounterGameId:"83309",encounterTeamId:"demo"};
   await ctx.db.insert("encounterTeamLinks",{...link,status:"verified",linkedAt:now});
   await ctx.db.insert("teamSessions",{...link,source:"encounter_launch",tokenHash:await hash(device),createdAt:now,lastUsedAt:now,expiresAt:now+3600000});
 });
 await t.mutation(api.players.registerPlayer,{playerToken,teamToken:device,displayName:"Пеший"});
 expect(await t.query(api.game.listMapObjects,{teamToken:device})).toHaveLength(0);
 await t.mutation(api.players.beginGps,credentials);
 expect(await t.query(api.game.listMapObjects,{teamToken:device})).toHaveLength(0);
 await t.mutation(api.players.shareMyLocation,{...credentials,accuracy:20,latitude:55.1,longitude:60.1,measuredAt:Date.now()});
 expect(await t.query(api.game.listMapObjects,{teamToken})).toHaveLength(0);
 const points=await t.query(api.game.listMapObjects,{teamToken:device});
 expect(points).toHaveLength(60);
 const claim=(code:string)=>t.mutation(api.game.claimObject,{teamToken:device,objectId:points.find(p=>p.code===code)!._id,fieldCode:"TEST"+code});
 await claim("К01-4");
 expect((await t.query(api.game.myInventory,{teamToken:device}))[0]?.documentContent).toBeNull();
 await claim("Д01");
 expect((await t.query(api.game.myInventory,{teamToken:device}))[0]?.documentContent).toBe("Закрытый текст");
 for(const p of points)await claim(p.code);
 expect(await t.query(api.game.myInventory,{teamToken:device})).toHaveLength(12);
 await t.mutation(api.players.stopSharingLocation,{run,playerToken});
 await expect(claim("Д01")).rejects.toThrow("GPS");
 expect(await t.query(api.game.listMapObjects,{teamToken:device})).toHaveLength(0);
 expect((await t.run(ctx=>ctx.db.query("teamBalances").unique()))?.amount).toBe(900);
});

it("stages six teams, keeps reserves empty and issues matching links only through finish",async()=>{
 const t=convexTest(schema,modules),adminToken="f".repeat(64),now=Date.now();
 await t.run(async ctx=>{
  await ctx.db.insert("adminSessions",{tokenHash:await hash(adminToken),createdAt:now,lastUsedAt:now,expiresAt:now+3600000});
  await ctx.db.insert("gameConfig",{title:"Москва",mandatoryGps:true,startsAt:now+1000,endsAt:now+14400000,status:"setup",inventoryLimit:12});
 });
 const slots=Array.from({length:8},(_,i)=>({slot:i+1,name:i<6?"Crew "+i:"",tid:i<6?String(i+1):""}));
 const save={adminToken,gameId:"83309",expectedRevision:0,slots};
 await t.mutation(api.admin.saveRoster343,save);
 expect(await t.run(ctx=>ctx.db.query("teams").collect())).toHaveLength(0);
 const accepted=slots.slice(0,6).map(s=>s.tid),bind={adminToken,revision:1,accepted};
 await expect(t.mutation(api.admin.activate343,{...bind,accepted:["1",""]})).rejects.toThrow("резерв");
 expect((await t.mutation(api.admin.activate343,bind)).created).toBe(6);
 expect((await t.mutation(api.admin.activate343,bind)).created).toBe(0);
 const base={adminToken,encounterGameId:"83309",encounterTeamId:"1"};
 await expect(t.mutation(api.admin.issueEncounterLaunchTicket,{...base,expiresInHours:1})).rejects.toThrow("финиша");
 for(const r of slots.slice(0,6)){
  const issued=await t.mutation(api.admin.issueEncounterLaunchTicket,{...base,encounterTeamId:r.tid});
  expect(issued.expiresAt).toBe(now+14400000);
  expect((await t.mutation(api.admin.exchangeEncounterLaunchTicket,{ticket:issued.ticket})).teamName).toBe(r.name);
 }
 await t.run(async ctx=>{
  for(const primary of [true,false])await ctx.db.insert("resourceTypes",{code:primary?"CAPITAL":"INFLUENCE",name:"Test",unit:"ед.",role:primary?"primary":"special",bankable:primary,convertible:true,transferable:true,active:true});
  const g=await ctx.db.query("gameConfig").unique();await ctx.db.patch(g!._id,{startsAt:Date.now()+600000});
 });
 expect((await t.mutation(api.admin.setupEconomy343,{adminToken})).added).toBe(18);
 expect((await t.mutation(api.admin.setupEconomy343,{adminToken})).added).toBe(0);
 const snapshot=await t.query(api.admin.checkpoint343,{adminToken});
 expect(snapshot.teams).toHaveLength(6);
 expect(snapshot.teams.every(t=>t.access&&t.funds.length===3)).toBe(true);
 expect(JSON.stringify(snapshot)).not.toMatch(/sessionToken|tokenHash|latitude|fieldCode/);
 slots[6]={slot:7,name:"Новая",tid:"1"};
 await expect(t.mutation(api.admin.saveRoster343,{...save,expectedRevision:1,slots})).rejects.toThrow("Повтор");
 slots[6].tid="7";
 await t.mutation(api.admin.saveRoster343,{...save,expectedRevision:1,slots});
 await t.mutation(api.admin.activate343,{...bind,revision:2,accepted:["7"]});
 expect((await t.mutation(api.admin.setupEconomy343,{adminToken})).added).toBe(3);
 expect((await t.query(api.admin.checkpoint343,{adminToken})).teams.filter(t=>!t.access)).toHaveLength(1);
 expect(await t.run(ctx=>ctx.db.query("teams").collect())).toHaveLength(7);
 expect(await t.run(ctx=>ctx.db.query("encounterLaunchTickets").collect())).toHaveLength(6);
});

it("prepares 343 before route delivery but refuses to start until all checked points are imported",async()=>{
 const t=convexTest(schema,modules),adminToken="3".repeat(64),now=Date.now();
 await t.run(async ctx=>{
  await ctx.db.insert("adminSessions",{tokenHash:await hash(adminToken),createdAt:now,lastUsedAt:now,expiresAt:now+3600000});
 });
 const startsAt=Date.parse("2026-12-19T22:00:00+05:00"),endsAt=Date.parse("2026-12-20T02:00:00+05:00");
 expect(await t.mutation(api.admin.prepareMoscow343,{adminToken})).toEqual({created:true});
 expect(await t.mutation(api.admin.prepareMoscow343,{adminToken})).toEqual({created:false});
 const slots=Array.from({length:8},(_,i)=>({slot:i+1,name:i<6?"Crew "+i:"",tid:i<6?String(i+1):""}));
 await t.mutation(api.admin.saveRoster343,{adminToken,gameId:"83309",expectedRevision:0,slots});
 expect((await t.mutation(api.admin.activate343,{adminToken,revision:1,accepted:["1"]})).created).toBe(1);
 const live={adminToken,title:"В Москве",status:"live" as const,startsAt,endsAt,inventoryLimit:12};
 await expect(t.mutation(api.admin.setGameStatus,live)).rejects.toThrow("60 проверенных точек");
 const list=await t.query(api.admin.moscowList,{adminToken});
 const rows=await Promise.all(list.map(async p=>({code:p.code,zone:p.zone,latitude:55,longitude:60,hint:"Ориентир",checked:true,hash:await hash("TEST"+p.code),document:p.code.endsWith("-4")?"Закрытый текст":""})));
 expect(await t.mutation(api.admin.importMoscow,{adminToken,rows})).toBe(60);
 expect(await t.run(ctx=>ctx.db.query("teams").collect())).toHaveLength(1);
 expect(await t.mutation(api.admin.setGameStatus,live)).toEqual({ok:true});
});

describe("private release staging", () => {
  const request = () => ({
    gameId:"83309", revision:1,
    slots:Array.from({length:8},(_,i)=>({slot:i+1,name:i<6?"Crew "+i:"",tid:i<6?String(i+1):""})),
  });

  it("can safely repeat a six plus two import with GPS, no accounts and no access", async()=>{
    const t=convexTest(schema,modules), input=request();
    const before=process.env.ADMIN_SECRET;
    try {
      delete process.env.ADMIN_SECRET;
      for(let i=0;i<2;i++) expect(await t.mutation(internal.admin.stage343,input)).toBe("STAGED_343");
      expect(await t.query(internal.admin.verifyStaged343,input)).toBe("NO_ADMIN_343");
      process.env.ADMIN_SECRET=secret;
      expect(await t.query(internal.admin.verifyStaged343,input)).toBe("SETUP_343_6_PLUS_2_NO_ACCESS");
      await t.run(async ctx=>{
        const cfg=await ctx.db.query("gameConfig").unique();
        expect(cfg).toMatchObject({status:"setup",mandatoryGps:true,startsAt:Date.parse("2026-12-19T22:00:00+05:00"), endsAt:Date.parse("2026-12-20T02:00:00+05:00")});
        expect(await ctx.db.query("moscowRosters").unique()).toMatchObject(input);
        for (const k of ["teams","players","encounterLaunchTickets","encounterTeamLinks","mapObjects","adminSessions"] as const) {
          expect(await ctx.db.query(k).first()).toBeNull();
        }
      });
      const changed=request();changed.slots[2].name="Edited";
      await expect(t.mutation(internal.admin.stage343,changed)).rejects.toThrow("Перезапись");
      expect(await t.query(internal.admin.verifyStaged343,input)).toBe("SETUP_343_6_PLUS_2_NO_ACCESS");
    } finally { if(before===undefined)delete process.env.ADMIN_SECRET;else process.env.ADMIN_SECRET=before; }
  });
  it("fails closed on other games, duplicate IDs, occupied reserves or a populated database",async()=>{
    const t=convexTest(schema,modules);
    const wrong=request(); wrong.slots[1].tid="1";
    const extra=request();extra.slots[7]={name:"New",tid:"12",slot:8};
    for (const invalid of [wrong,extra,{...request(),gameId:"0"},{...request(),revision:2}]) {
      await expect(t.mutation(internal.admin.stage343,invalid)).rejects.toThrow();
    }
    await t.run(ctx=>ctx.db.insert("teams",{name:"Existing",sessionToken:"unit",active:true,score:0,createdAt:Date.now()}));
    await expect(t.mutation(internal.admin.stage343,request())).rejects.toThrow("уже есть");
    await t.run(async ctx=>{
      expect(await ctx.db.query("gameConfig").first()).toBeNull();
      expect(await ctx.db.query("moscowRosters").first()).toBeNull();
      expect((await ctx.db.query("teams").unique())?.name).toBe("Existing");
    });
  });
});
