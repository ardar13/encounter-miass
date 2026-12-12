import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const adminToken = "launch-test-admin-token-00000000000000000000000000000000";
const gameId = "83309";
const encounterTeamId = "987654";

async function hash(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function setup() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    const teamId = await ctx.db.insert("teams", {
      name: "Проверочная команда", sessionToken: await hash("legacy-team-token-000000000000000000000000000000000000000000000000"),
      score: 0, createdAt: now, active: true,
    });
    await ctx.db.insert("adminSessions", {
      tokenHash: await hash(adminToken), createdAt: now, expiresAt: now + 60 * 60_000, lastUsedAt: now,
    });
    const linkId = await ctx.db.insert("encounterTeamLinks", {
      encounterGameId: gameId, encounterTeamId, teamId, status: "verified",
      linkedAt: now, verifiedAt: now,
    });
    return { teamId, linkId };
  });
  return { t, ...ids };
}

describe("Encounter launch tickets", () => {
  it("issues only for verified mapping, stores only a digest, and exchanges into a device session", async () => {
    const { t, teamId } = await setup();
    const issued = await t.mutation(api.admin.issueEncounterLaunchTicket, {
      adminToken, encounterGameId: gameId, encounterTeamId, expiresInHours: 24,
    });
    expect(issued.ticket).toMatch(/^[a-f0-9]{64}$/);
    expect(issued.teamName).toBe("Проверочная команда");

    const stored = await t.run((ctx) => ctx.db.query("encounterLaunchTickets").collect());
    expect(stored).toHaveLength(1);
    expect(stored[0].tokenHash).toBe(await hash(issued.ticket));
    expect(stored[0].tokenHash).not.toBe(issued.ticket);

    const exchanged = await t.mutation(api.admin.exchangeEncounterLaunchTicket, { ticket: issued.ticket });
    expect(exchanged.teamToken).toMatch(/^[a-f0-9]{64}$/);
    expect(exchanged.teamName).toBe("Проверочная команда");

    const sessions = await t.run((ctx) => ctx.db.query("teamSessions").collect());
    expect(sessions).toHaveLength(1);
    expect(sessions[0].teamId).toBe(teamId);
    expect(sessions[0].tokenHash).toBe(await hash(exchanged.teamToken));
    expect(sessions[0].tokenHash).not.toBe(exchanged.teamToken);

    // A newly issued device token must reach team-scoped queries that historically
    // resolved sessions directly instead of using requireTeam.
    const now = Date.now();
    await t.run(async (ctx) => {
      const objectId = await ctx.db.insert("mapObjects", {
        code: "INV-01", title: "Тестовый объект", kind: "cache", x: 10, y: 10,
        status: "taken", unique: false, points: 1, createdAt: now,
      });
      const lootId = await ctx.db.insert("lootItems", {
        title: "Тестовый документ", category: "document", weight: 1, description: "Проверка сессии",
        documentContent: "Секрет",
      });
      await ctx.db.insert("teamInventory", { teamId, lootId, objectId, acquiredAt: now });
    });
    const inventory = await t.query(api.game.myInventory, { teamToken: exchanged.teamToken });
    expect(inventory).toHaveLength(1);
    expect(inventory[0].title).toBe("Тестовый документ");

    // Reusable team ticket mints a separate token for another teammate/device.
    const second = await t.mutation(api.admin.exchangeEncounterLaunchTicket, { ticket: issued.ticket });
    expect(second.teamToken).not.toBe(exchanged.teamToken);
    expect(await t.run((ctx) => ctx.db.query("teamSessions").collect())).toHaveLength(2);
  });

  it("lists Encounter mappings for admins and safely reassigns an existing mapping", async () => {
    const { t, teamId, linkId } = await setup();
    const secondTeamId = await t.run((ctx) => ctx.db.insert("teams", {
      name: "Позорища1", sessionToken: "another-team-session", score: 0,
      createdAt: Date.now(), active: true,
    }));
    const before = await t.query(api.admin.encounterTeamLinksOverview, { adminToken });
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({
      encounterGameId: gameId, encounterTeamId, teamId,
      teamName: "Проверочная команда", status: "verified", teamActive: true,
    });

    const issuedBefore = await t.mutation(api.admin.issueEncounterLaunchTicket, {
      adminToken, encounterGameId: gameId, encounterTeamId,
    });
    const moved = await t.mutation(api.admin.reassignEncounterTeamLink, {
      adminToken, linkId, teamId: secondTeamId,
    });
    expect(moved).toMatchObject({ ok: true, duplicate: false });
    const after = await t.query(api.admin.encounterTeamLinksOverview, { adminToken });
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ _id: linkId, teamId: secondTeamId, teamName: "Позорища1" });
    await expect(t.mutation(api.admin.exchangeEncounterLaunchTicket, { ticket: issuedBefore.ticket }))
      .rejects.toThrow("Связь команды отозвана");

    const audit = await t.run((ctx) => ctx.db.query("actionLog").collect());
    expect(audit.some((entry) => entry.action === "encounter_team_link_reassigned")).toBe(true);
  });

  it("rejects reassignment when the target app team is already linked to another Encounter team in the same game", async () => {
    const { t, linkId } = await setup();
    const secondTeamId = await t.run(async (ctx) => {
      const teamId = await ctx.db.insert("teams", {
        name: "Другая команда", sessionToken: "different-team-session", score: 0,
        createdAt: Date.now(), active: true,
      });
      await ctx.db.insert("encounterTeamLinks", {
        encounterGameId: gameId, encounterTeamId: "another-encounter-team",
        teamId, status: "verified", linkedAt: Date.now(), verifiedAt: Date.now(),
      });
      return teamId;
    });
    await expect(t.mutation(api.admin.reassignEncounterTeamLink, {
      adminToken, linkId, teamId: secondTeamId,
    })).rejects.toThrow("уже связана с другой командой");
  });

  it("rejects tickets when the organizer mapping is revoked", async () => {
    const { t, linkId } = await setup();
    const issued = await t.mutation(api.admin.issueEncounterLaunchTicket, {
      adminToken, encounterGameId: gameId, encounterTeamId,
    });
    await t.run(async (ctx) => { await ctx.db.patch(linkId, { status: "revoked" }); });
    await expect(t.mutation(api.admin.exchangeEncounterLaunchTicket, { ticket: issued.ticket }))
      .rejects.toThrow("Связь команды отозвана");
  });

  it("rejects a revoked ticket", async () => {
    const { t } = await setup();
    const issued = await t.mutation(api.admin.issueEncounterLaunchTicket, {
      adminToken, encounterGameId: gameId, encounterTeamId,
    });
    const ticketId = await t.run(async (ctx) => {
      const row = await ctx.db.query("encounterLaunchTickets").first();
      if (!row) throw new Error("ticket missing");
      return row._id;
    });
    await t.mutation(api.admin.revokeEncounterLaunchTicket, { adminToken, ticketId });
    await expect(t.mutation(api.admin.exchangeEncounterLaunchTicket, { ticket: issued.ticket }))
      .rejects.toThrow("Ссылка запуска недействительна или истекла");
  });

  it("rejects unverified or missing Encounter team mappings", async () => {
    const { t, linkId } = await setup();
    await t.run(async (ctx) => { await ctx.db.patch(linkId, { status: "pending" }); });
    await expect(t.mutation(api.admin.issueEncounterLaunchTicket, {
      adminToken, encounterGameId: gameId, encounterTeamId,
    })).rejects.toThrow("Сначала подтвердите связь");
  });
});


  it("invalidates already issued device sessions when the Encounter mapping is revoked", async () => {
    const { t, linkId } = await setup();
    const issued = await t.mutation(api.admin.issueEncounterLaunchTicket, {
      adminToken, encounterGameId: gameId, encounterTeamId,
    });
    const exchanged = await t.mutation(api.admin.exchangeEncounterLaunchTicket, { ticket: issued.ticket });
    await t.run(async (ctx) => { await ctx.db.patch(linkId, { status: "revoked" }); });
    await expect(t.query(api.game.captureStats, { teamToken: exchanged.teamToken }))
      .rejects.toThrow("Связь команды Encounter отозвана");
  });

  it("rejects expired device sessions even while the launch ticket remains valid", async () => {
    const { t, teamId } = await setup();
    const issued = await t.mutation(api.admin.issueEncounterLaunchTicket, {
      adminToken, encounterGameId: gameId, encounterTeamId,
    });
    const exchanged = await t.mutation(api.admin.exchangeEncounterLaunchTicket, { ticket: issued.ticket });
    await t.run(async (ctx) => {
      const session = await ctx.db.query("teamSessions").first();
      if (!session) throw new Error("session missing");
      await ctx.db.patch(session._id, { expiresAt: Date.now() - 1 });
    });
    await expect(t.query(api.game.captureStats, { teamToken: exchanged.teamToken }))
      .rejects.toThrow("Сессия команды не найдена, истекла или отозвана");
    expect(teamId).toBeTruthy();
  });


describe("Organizer-managed app teams", () => {
  it("creates a team only for an authenticated admin and returns no reusable team secret", async () => {
    const { t } = await setup();
    const created = await t.mutation(api.admin.createTeam, { adminToken, name: "Тестовая команда 2" });
    expect(created.name).toBe("Тестовая команда 2");
    expect(created.teamId).toBeTruthy();
    expect(Object.keys(created).sort()).toEqual(["name", "teamId"]);
    const team = await t.run((ctx) => ctx.db.get(created.teamId));
    expect(team?.active).toBe(true);
    expect(team?.score).toBe(0);
    expect(team?.sessionToken).toMatch(/^[a-f0-9]{64}$/);
    await expect(t.mutation(api.admin.createTeam, { adminToken: "invalid", name: "Новая команда" }))
      .rejects.toThrow("Административная сессия недействительна");
  });

  it("rejects app team names outside the allowed length", async () => {
    const { t } = await setup();
    await expect(t.mutation(api.admin.createTeam, { adminToken, name: "x" }))
      .rejects.toThrow("Название команды должно содержать от 2 до 40 символов");
  });
});
