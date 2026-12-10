import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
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

});
