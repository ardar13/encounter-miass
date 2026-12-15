import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

async function hash(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function setup(options: {
  config?: boolean;
  status?: "setup" | "live" | "finished";
  startsAt?: number;
  endsAt?: number;
} = {}) {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const token = "claim-test-team-token-000000000000";
  const fieldCode = "FIELD-TEST-343";
  const ids = await t.run(async (ctx) => {
    const teamId = await ctx.db.insert("teams", {
      name: "Тестовая команда", sessionToken: await hash(token),
      score: 0, createdAt: now, active: true,
    });
    const objectId = await ctx.db.insert("mapObjects", {
      code: "TEST-01", fieldCodeHash: await hash(fieldCode), title: "Тестовая точка",
      kind: "cache", x: 10, y: 10, status: "available", unique: true,
      points: 7, createdAt: now,
    });
    if (options.config !== false) {
      await ctx.db.insert("gameConfig", {
        title: "Тест", status: options.status ?? "live",
        startsAt: options.startsAt ?? now - 60_000,
        endsAt: options.endsAt ?? now + 60_000,
        inventoryLimit: 12,
      });
    }
    return { teamId, objectId };
  });
  return { t, token, fieldCode, ...ids };
}

describe("public game data access", () => {
  it("does not expose the field map without a valid team session", async () => {
    const { t } = await setup();
    await expect(t.query(api.game.listMapObjects, { teamToken: "invalid-token-that-is-long-enough" }))
      .rejects.toThrow("Команда не найдена или отключена");
  });

  it("allows map preview when live status is outside the configured time window, but keeps capture disabled", async () => {
    const { t, token, objectId } = await setup({
      status: "live",
      startsAt: Date.now() + 60_000,
      endsAt: Date.now() + 3_600_000,
    });
    const map = await t.query(api.game.listMapObjects, { teamToken: token });
    expect(map).toHaveLength(1);
    expect(map[0]).toMatchObject({ _id: objectId, claimEnabled: false });
  });

  it("allows authenticated teams to preview the map during setup without enabling captures", async () => {
    const { t, token, objectId } = await setup({ status: "setup" });
    const map = await t.query(api.game.listMapObjects, { teamToken: token });
    expect(map).toHaveLength(1);
    expect(map[0]).toMatchObject({ _id: objectId, code: "TEST-01", claimEnabled: false });
    expect(await t.query(api.game.captureStats, { teamToken: token })).toEqual([]);
  });

  it("allows safe map preview but disables capture when multiple game configurations exist", async () => {
    const { t, token, objectId } = await setup();
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("gameConfig", {
        title: "Дублирующая игра", status: "live",
        startsAt: now - 60_000, endsAt: now + 60_000, inventoryLimit: 12,
      });
    });
    const map = await t.query(api.game.listMapObjects, { teamToken: token });
    expect(map).toHaveLength(1);
    expect(map[0]).toMatchObject({ _id: objectId, claimEnabled: false });
    expect(await t.query(api.game.captureStats, { teamToken: token })).toEqual([]);
  });

  it("allows map preview without a game configuration and disables capture", async () => {
    const { t, token, objectId } = await setup({ config: false });
    const map = await t.query(api.game.listMapObjects, { teamToken: token });
    expect(map).toHaveLength(1);
    expect(map[0]).toMatchObject({ _id: objectId, claimEnabled: false });
  });

  it("keeps authenticated map preview visible after game end while disabling capture", async () => {
    const { t, token, objectId } = await setup({
      startsAt: Date.now() - 120_000, endsAt: Date.now() - 60_000,
    });
    const map = await t.query(api.game.listMapObjects, { teamToken: token });
    expect(map).toHaveLength(1);
    expect(map[0]).toMatchObject({ _id: objectId, claimEnabled: false });
    expect(await t.query(api.game.captureStats, { teamToken: token })).toEqual([]);
  });

  it("keeps authenticated map preview visible for finished games while disabling capture", async () => {
    const { t, token, objectId } = await setup({ status: "finished" });
    const map = await t.query(api.game.listMapObjects, { teamToken: token });
    expect(map).toHaveLength(1);
    expect(map[0]).toMatchObject({ _id: objectId, claimEnabled: false });
  });

  it("serves map and capture ranking only to an authenticated team during the live window", async () => {
    const { t, token, objectId } = await setup();
    const map = await t.query(api.game.listMapObjects, { teamToken: token });
    expect(map).toHaveLength(1);
    expect(map[0]._id).toBe(objectId);
    expect(map[0].claimEnabled).toBe(true);
    expect(await t.query(api.game.captureStats, { teamToken: token })).toHaveLength(1);
  });
});

describe("claimObject game window", () => {
  it("rejects claims when no unique game configuration exists", async () => {
    const { t, token, fieldCode, objectId } = await setup({ config: false });
    await expect(t.mutation(api.game.claimObject, { teamToken: token, objectId, fieldCode }))
      .rejects.toThrow("Игровая конфигурация не настроена однозначно");
  });

  it("rejects claims before the scheduled start", async () => {
    const { t, token, fieldCode, objectId } = await setup({
      startsAt: Date.now() + 60_000, endsAt: Date.now() + 120_000,
    });
    await expect(t.mutation(api.game.claimObject, { teamToken: token, objectId, fieldCode }))
      .rejects.toThrow("Игра ещё не началась");
  });

  it("rejects claims after the scheduled end", async () => {
    const { t, token, fieldCode, objectId } = await setup({
      startsAt: Date.now() - 120_000, endsAt: Date.now() - 60_000,
    });
    await expect(t.mutation(api.game.claimObject, { teamToken: token, objectId, fieldCode }))
      .rejects.toThrow("Время игры завершено");
  });

  it("rejects claims unless the game status is live", async () => {
    const { t, token, fieldCode, objectId } = await setup({ status: "setup" });
    await expect(t.mutation(api.game.claimObject, { teamToken: token, objectId, fieldCode }))
      .rejects.toThrow("Игра сейчас не активна");
  });

  it("awards a unique object to at most one team when claims arrive together", async () => {
    const { t, token, fieldCode, objectId } = await setup();
    const secondToken = "claim-test-second-team-token-000000";
    await t.run(async (ctx) => {
      await ctx.db.insert("teams", {
        name: "Вторая команда", sessionToken: await hash(secondToken),
        score: 0, createdAt: Date.now(), active: true,
      });
    });

    const results = await Promise.allSettled([
      t.mutation(api.game.claimObject, { teamToken: token, objectId, fieldCode }),
      t.mutation(api.game.claimObject, { teamToken: secondToken, objectId, fieldCode }),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    expect(fulfilled).toHaveLength(1);

    const state = await t.run(async (ctx) => ({
      object: await ctx.db.get(objectId),
      claims: await ctx.db.query("teamClaims").withIndex("by_object", (q) => q.eq("objectId", objectId)).collect(),
      teams: await ctx.db.query("teams").collect(),
    }));
    expect(state.object?.status).toBe("taken");
    expect(state.claims).toHaveLength(1);
    expect(state.teams.reduce((sum, team) => sum + team.score, 0)).toBe(7);
  });

  it("allows a valid field claim inside the live game window", async () => {
    const { t, token, fieldCode, objectId, teamId } = await setup();
    const result = await t.mutation(api.game.claimObject, { teamToken: token, objectId, fieldCode });
    expect(result).toMatchObject({ ok: true, capturePoints: 7, items: 0 });
    const claim = await t.run(async (ctx) => ctx.db.query("teamClaims")
      .withIndex("by_team_object", (q) => q.eq("teamId", teamId).eq("objectId", objectId)).unique());
    expect(claim).not.toBeNull();
  });
});

describe("registerTeam idempotency", () => {
  it("returns the same team when the identical registration request is retried", async () => {
    const t = convexTest(schema, modules);
    process.env.GAME_JOIN_CODE = "test-join-code";
    const args = { name: "Остап Бендер", accessCode: "test-join-code", teamToken: "a".repeat(64) };
    const first = await t.mutation(api.game.registerTeam, args);
    const retry = await t.mutation(api.game.registerTeam, args);
    expect(retry.teamId).toBe(first.teamId);
    expect(retry.teamToken).toBe(first.teamToken);
    expect(retry.duplicate).toBe(true);
    const teams = await t.run(async (ctx) => ctx.db.query("teams").collect());
    expect(teams).toHaveLength(1);
  });

  it("rejects reuse of a registration token with a different team name", async () => {
    const t = convexTest(schema, modules);
    process.env.GAME_JOIN_CODE = "test-join-code";
    const token = "b".repeat(64);
    await t.mutation(api.game.registerTeam, { name: "Первая команда", accessCode: "test-join-code", teamToken: token });
    await expect(t.mutation(api.game.registerTeam, { name: "Другая команда", accessCode: "test-join-code", teamToken: token }))
      .rejects.toThrow("Этот ключ уже связан с другой командой");
    const teams = await t.run(async (ctx) => ctx.db.query("teams").collect());
    expect(teams).toHaveLength(1);
  });

  it("rejects malformed client-generated registration tokens", async () => {
    const t = convexTest(schema, modules);
    process.env.GAME_JOIN_CODE = "test-join-code";
    await expect(t.mutation(api.game.registerTeam, { name: "Тест", accessCode: "test-join-code", teamToken: "short" }))
      .rejects.toThrow("Некорректный ключ регистрации команды");
  });
});
