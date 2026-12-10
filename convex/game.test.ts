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

  it("allows a valid field claim inside the live game window", async () => {
    const { t, token, fieldCode, objectId, teamId } = await setup();
    const result = await t.mutation(api.game.claimObject, { teamToken: token, objectId, fieldCode });
    expect(result).toMatchObject({ ok: true, capturePoints: 7, items: 0 });
    const claim = await t.run(async (ctx) => ctx.db.query("teamClaims")
      .withIndex("by_team_object", (q) => q.eq("teamId", teamId).eq("objectId", objectId)).unique());
    expect(claim).not.toBeNull();
  });
});
