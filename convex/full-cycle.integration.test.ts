import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const ADMIN_SECRET = "full-cycle-integration-admin-secret";
const ADMIN_TOKEN = "full-cycle-admin-session-token-00000000000000000000000000000000";
const JOIN_CODE = "full-cycle-integration-join-code";

async function hash(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("full game cycle integration", () => {
  it("registers teams, awards a field find, disables a team and fixes the final ranking once", async () => {
    process.env.ADMIN_SECRET = ADMIN_SECRET;
    process.env.GAME_JOIN_CODE = JOIN_CODE;
    const t = convexTest(schema, modules);
    const startsAt = Date.now() - 60_000;
    const endsAt = Date.now() + 60 * 60_000;

    const first = await t.mutation(api.game.registerTeam, {
      name: "Команда Бендера", accessCode: JOIN_CODE, teamToken: "1".repeat(64),
    });
    const second = await t.mutation(api.game.registerTeam, {
      name: "Команда Воробьянинова", accessCode: JOIN_CODE, teamToken: "2".repeat(64),
    });

    await t.run(async (ctx) => {
      await ctx.db.insert("adminSessions", {
        tokenHash: await hash(ADMIN_TOKEN), createdAt: Date.now(), expiresAt: Date.now() + 60 * 60_000, lastUsedAt: Date.now(),
      });
      await ctx.db.insert("gameConfig", {
        title: "Двенадцать стульев — интеграционный тест",
        status: "setup", startsAt, endsAt, inventoryLimit: 12,
      });
      await ctx.db.insert("resourceTypes", {
        code: "CAPITAL", name: "Капитал", unit: "ед.", role: "primary",
        transferable: true, bankable: true, convertible: true, active: true,
      });
      await ctx.db.insert("resourceTypes", {
        code: "INFLUENCE", name: "Влияние", unit: "ед.", role: "special",
        transferable: false, bankable: false, convertible: false, active: true,
      });
      await ctx.db.insert("resourceTypes", {
        code: "HINT", name: "Подсказки", unit: "ед.", role: "special",
        transferable: false, bankable: false, convertible: false, active: true,
      });
      await ctx.db.insert("bankRates", {
        version: 1, fromResource: "CAPITAL", toResource: "INFLUENCE",
        rateNumerator: 1, rateDenominator: 2, feeBasisPoints: 0,
        effectiveFrom: Date.now() - 1000, active: true,
      });
      await ctx.db.insert("teamBalances", {
        teamId: first.teamId, resourceCode: "CAPITAL", amount: 125, updatedAt: Date.now(),
      });
      await ctx.db.insert("teamBalances", {
        teamId: second.teamId, resourceCode: "CAPITAL", amount: 40, updatedAt: Date.now(),
      });
    });

    await t.mutation(api.admin.createSettlementRule, {
      adminToken: ADMIN_TOKEN, version: 1, primaryResourceCode: "CAPITAL",
    });
    await t.mutation(api.admin.lockSettlementRule, {
      adminToken: ADMIN_TOKEN, version: 1,
    });

    const fieldCode = "MOSCOW-343-FIELD";
    const objectId = await t.run(async (ctx) => ctx.db.insert("mapObjects", {
      code: "MOS-01", fieldCodeHash: await hash(fieldCode), title: "Папка аукциона",
      kind: "archive", x: 50, y: 50, status: "available", unique: true,
      points: 7, createdAt: Date.now(),
    }));

    await t.mutation(api.admin.setGameStatus, {
      adminToken: ADMIN_TOKEN, title: "Двенадцать стульев — интеграционный тест",
      status: "live", startsAt, endsAt, inventoryLimit: 12,
    });

    const storeItemId = await t.run(async (ctx) => ctx.db.insert("storeCatalog", {
      code: "FIELD_HINT", title: "Полевой намёк", description: "Интеграционный товар",
      priceResourceCode: "INFLUENCE", priceAmount: 2,
      rewardResourceCode: "HINT", rewardAmount: 1,
      stockLimit: 2, stockSold: 0, perTeamLimit: 1, active: true, createdAt: Date.now(),
    }));
    const exchangeArgs = {
      teamToken: first.teamToken, rateVersion: 1, amountIn: 10,
      idempotencyKey: "full-cycle-bank-exchange-001",
    };
    const exchange = await t.mutation(api.economy.exchangeAtBank, exchangeArgs);
    expect(exchange).toMatchObject({ ok: true, duplicate: false, amountOut: 5 });
    const exchangeRetry = await t.mutation(api.economy.exchangeAtBank, exchangeArgs);
    expect(exchangeRetry).toMatchObject({ ok: true, duplicate: true, amountOut: 5 });

    const purchaseArgs = {
      teamToken: first.teamToken, catalogItemId: storeItemId,
      idempotencyKey: "full-cycle-store-purchase-001",
    };
    const purchase = await t.mutation(api.economy.purchaseStoreItem, purchaseArgs);
    expect(purchase).toMatchObject({ ok: true, duplicate: false, rewardAmount: 1 });
    const purchaseRetry = await t.mutation(api.economy.purchaseStoreItem, purchaseArgs);
    expect(purchaseRetry).toMatchObject({ ok: true, duplicate: true, rewardAmount: 1 });

    const economyState = await t.run(async (ctx) => ({
      capital: await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", first.teamId).eq("resourceCode", "CAPITAL")).unique(),
      influence: await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", first.teamId).eq("resourceCode", "INFLUENCE")).unique(),
      hints: await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", first.teamId).eq("resourceCode", "HINT")).unique(),
      storeItem: await ctx.db.get(storeItemId),
      purchases: await ctx.db.query("storePurchases").collect(),
      bankOperations: await ctx.db.query("bankOperations").collect(),
    }));
    expect(economyState.capital?.amount).toBe(115);
    expect(economyState.influence?.amount).toBe(3);
    expect(economyState.hints?.amount).toBe(1);
    expect(economyState.storeItem?.stockSold).toBe(1);
    expect(economyState.purchases).toHaveLength(1);
    expect(economyState.bankOperations).toHaveLength(1);

    const claim = await t.mutation(api.game.claimObject, {
      teamToken: first.teamToken, objectId, fieldCode,
    });
    expect(claim).toMatchObject({ ok: true, capturePoints: 7, items: 0, duplicate: false });

    // Simulate the client losing the successful response and retrying the same capture.
    const claimRetry = await t.mutation(api.game.claimObject, {
      teamToken: first.teamToken, objectId, fieldCode,
    });
    expect(claimRetry).toMatchObject({ ok: true, capturePoints: 7, items: 0, duplicate: true });

    // Concurrent duplicate taps/requests must converge to one committed claim.
    const concurrent = await Promise.all([
      t.mutation(api.game.claimObject, { teamToken: first.teamToken, objectId, fieldCode }),
      t.mutation(api.game.claimObject, { teamToken: first.teamToken, objectId, fieldCode }),
    ]);
    expect(concurrent.every((result) => result.ok && result.duplicate)).toBe(true);
    const claimRowsAfterConcurrentRetry = await t.run(async (ctx) => ctx.db.query("teamClaims").collect());
    expect(claimRowsAfterConcurrentRetry).toHaveLength(1);
    await expect(t.mutation(api.game.claimObject, {
      teamToken: second.teamToken, objectId, fieldCode,
    })).rejects.toThrow("Объект уже недоступен");

    const evidenceArgs = {
      teamToken: first.teamToken,
      claim: "Проверочная версия расследования с достаточной длиной",
      evidenceLootIds: [],
      idempotencyKey: "full-cycle-evidence-retry-001",
    };
    const evidenceFirst = await t.mutation(api.game.submitEvidence, evidenceArgs);
    expect(evidenceFirst).toMatchObject({ ok: true, duplicate: false });
    const evidenceRetry = await t.mutation(api.game.submitEvidence, evidenceArgs);
    expect(evidenceRetry).toMatchObject({ ok: true, duplicate: true });

    await t.mutation(api.admin.setTeamActive, {
      adminToken: ADMIN_TOKEN, teamId: second.teamId, active: false,
    });
    await t.mutation(api.admin.setGameStatus, {
      adminToken: ADMIN_TOKEN, title: "Двенадцать стульев — интеграционный тест",
      status: "finished", startsAt, endsAt, inventoryLimit: 12,
    });
    const lateClaimRetry = await t.mutation(api.game.claimObject, {
      teamToken: first.teamToken, objectId, fieldCode: "STALE-CLIENT-CODE",
    });
    expect(lateClaimRetry).toMatchObject({ ok: true, duplicate: true, capturePoints: 7 });

    const settled = await t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    });
    expect(settled).toMatchObject({ ok: true, duplicate: false, teamCount: 2, totalScore: 155 });

    const retry = await t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    });
    expect(retry).toMatchObject({ ok: true, duplicate: true, totalScore: 165 });

    const final = await t.run(async (ctx) => ({
      teams: await ctx.db.query("teams").collect(),
      claims: await ctx.db.query("teamClaims").collect(),
      results: await ctx.db.query("settlementResults").collect(),
    }));
    expect(final.teams).toHaveLength(2);
    expect(final.claims).toHaveLength(1);
    expect(final.results).toHaveLength(2);
    expect(final.results.find((row) => row.teamId === first.teamId)?.totalScore).toBe(115);
    expect(final.results.find((row) => row.teamId === second.teamId)?.totalScore).toBe(40);
    await expect(t.mutation(api.game.claimObject, {
      teamToken: second.teamToken, objectId, fieldCode,
    })).rejects.toThrow("Команда не найдена или отключена");
  });
});
