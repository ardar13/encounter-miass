import { beforeEach, describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const ADMIN_SECRET = "settlement-test-admin-secret";
const ADMIN_TOKEN = "settlement-admin-session-token-00000000000000000000000000000000";

async function hash(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function setup(status: "setup" | "live" | "finished" = "setup") {
  process.env.ADMIN_SECRET = ADMIN_SECRET;
  const t = convexTest(schema, modules);
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    await ctx.db.insert("adminSessions", { tokenHash: await hash(ADMIN_TOKEN), createdAt: now, expiresAt: now + 60 * 60_000, lastUsedAt: now });
    const activeTeam = await ctx.db.insert("teams", {
      name: "Активная", sessionToken: "active-session-hash", score: 99, createdAt: now, active: true,
    });
    const disabledTeam = await ctx.db.insert("teams", {
      name: "Отключённая", sessionToken: "disabled-session-hash", score: 500, createdAt: now, active: false,
    });
    await ctx.db.insert("resourceTypes", {
      code: "CAPITAL", name: "Капитал", unit: "ед.", role: "primary",
      transferable: true, bankable: true, convertible: true, active: true,
    });
    await ctx.db.insert("resourceTypes", {
      code: "INFLUENCE", name: "Влияние", unit: "ед.", role: "special",
      transferable: false, bankable: false, convertible: false, active: true,
    });
    await ctx.db.insert("teamBalances", {
      teamId: activeTeam, resourceCode: "CAPITAL", amount: 125, updatedAt: now,
    });
    await ctx.db.insert("teamBalances", {
      teamId: activeTeam, resourceCode: "INFLUENCE", amount: 80, updatedAt: now,
    });
    await ctx.db.insert("teamBalances", {
      teamId: disabledTeam, resourceCode: "CAPITAL", amount: 40, updatedAt: now,
    });
    await ctx.db.insert("teamBalances", {
      teamId: disabledTeam, resourceCode: "INFLUENCE", amount: 999, updatedAt: now,
    });
    await ctx.db.insert("gameConfig", {
      title: "Тестовая игра", status, startsAt: now - 60_000, endsAt: now,
      inventoryLimit: 10,
    });
    return { activeTeam, disabledTeam };
  });
  return { t, adminToken: ADMIN_TOKEN, ...ids };
}

async function prepareRule(t: any, adminToken = ADMIN_TOKEN) {
  await t.mutation(api.admin.createSettlementRule, {
    adminToken: ADMIN_TOKEN, version: 1, primaryResourceCode: "CAPITAL",
  });
  await t.mutation(api.admin.lockSettlementRule, {
    adminToken: ADMIN_TOKEN, version: 1,
  });
}

async function setGameStatus(t: any, status: "live" | "finished") {
  await t.run(async (ctx) => {
    const game = await ctx.db.query("gameConfig").first();
    if (!game) throw new Error("Missing test game");
    await ctx.db.patch(game._id, { status });
  });
}

describe("admin economy setup", () => {
  it("creates a special resource and assigns an initial balance only once during setup", async () => {
    const { t, activeTeam } = await setup("setup");
    const resource = await t.mutation(api.admin.createResource, {
      adminToken: ADMIN_TOKEN, code: "BONUS", name: "Бонус", unit: "ед.",
      role: "special", transferable: false, bankable: false, convertible: false,
    });
    expect(resource.ok).toBe(true);
    const args = {
      adminToken: ADMIN_TOKEN, teamId: activeTeam, resourceCode: "BONUS",
      amount: 25, idempotencyKey: "initial-balance-test-01",
    };
    const first = await t.mutation(api.admin.setInitialBalance, args);
    expect(first).toMatchObject({ ok: true, duplicate: false });
    const retry = await t.mutation(api.admin.setInitialBalance, args);
    expect(retry).toMatchObject({ ok: true, duplicate: true });
    const row = await t.run(async (ctx) => ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", activeTeam).eq("resourceCode", "BONUS")).unique());
    expect(row?.amount).toBe(25);
  });

  it("does not allow resource or starting-balance setup after game launch", async () => {
    const { t, activeTeam } = await setup("live");
    await expect(t.mutation(api.admin.createResource, {
      adminToken: ADMIN_TOKEN, code: "LATE", name: "Поздний", unit: "ед.",
      role: "special", transferable: false, bankable: false, convertible: false,
    })).rejects.toThrow("только до старта");
    await expect(t.mutation(api.admin.setInitialBalance, {
      adminToken: ADMIN_TOKEN, teamId: activeTeam, resourceCode: "CAPITAL",
      amount: 10, idempotencyKey: "initial-balance-test-02",
    })).rejects.toThrow("только до старта");
  });
});

describe("admin bank rate management", () => {
  beforeEach(() => { process.env.ADMIN_SECRET = ADMIN_SECRET; });

  it("creates an immutable versioned one-way rate and schedules its cutoff", async () => {
    const { t } = await setup();
    const effectiveFrom = Date.now() + 60_000;
    const created = await t.mutation(api.admin.createBankRate, {
      adminToken: ADMIN_TOKEN, version: 1, fromResource: "CAPITAL", toResource: "INFLUENCE",
      rateNumerator: 3, rateDenominator: 2, effectiveFrom,
    });
    expect(created.ok).toBe(true);
    await expect(t.mutation(api.admin.createBankRate, {
      adminToken: ADMIN_TOKEN, version: 2, fromResource: "CAPITAL", toResource: "INFLUENCE",
      rateNumerator: 2, rateDenominator: 1, effectiveFrom,
    })).rejects.toThrow("уже есть активный курс");
    const closeAt = Date.now() + 120_000;
    await t.mutation(api.admin.closeBankRate, {
      adminToken: ADMIN_TOKEN, version: 1, effectiveTo: closeAt,
    });
    const rate = await t.run(async (ctx) => ctx.db.query("bankRates")
      .withIndex("by_version", (q) => q.eq("version", 1)).unique());
    expect(rate).toMatchObject({ active: true, effectiveFrom, effectiveTo: closeAt, feeBasisPoints: 0 });
  });

  it("rejects a bank rate if multiple active primary resources exist", async () => {
    const { t } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("resourceTypes", {
        code: "CAPITAL2", name: "Второй капитал", unit: "ед.", role: "primary",
        transferable: true, bankable: true, convertible: true, active: true,
      });
    });
    await expect(t.mutation(api.admin.createBankRate, {
      adminToken: ADMIN_TOKEN, version: 1, fromResource: "CAPITAL", toResource: "INFLUENCE",
      rateNumerator: 1, rateDenominator: 1, effectiveFrom: Date.now() + 60_000,
    })).rejects.toThrow("ровно один активный основной ресурс");
  });
});

describe("final settlement", () => {
  beforeEach(() => {
    process.env.ADMIN_SECRET = ADMIN_SECRET;
  });

  it("calculates only the remaining primary resource and includes disabled teams", async () => {
    const { t, activeTeam, disabledTeam } = await setup();
    await prepareRule(t);
    await setGameStatus(t, "finished");
    const result = await t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    });
    expect(result).toMatchObject({ ok: true, duplicate: false, teamCount: 2, totalScore: 165 });

    const rows = await t.run(async (ctx) => ctx.db.query("settlementResults").collect());
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.teamId === activeTeam)?.totalScore).toBe(125);
    expect(rows.find((row) => row.teamId === disabledTeam)?.totalScore).toBe(40);
    expect(rows.every((row) => row.breakdown.length === 1)).toBe(true);
    expect(rows.every((row) => row.gameConfigId !== undefined)).toBe(true);
  });

  it("returns the immutable snapshot on repeat and ignores later balance changes", async () => {
    const { t, activeTeam } = await setup();
    await prepareRule(t);
    await setGameStatus(t, "finished");
    const first = await t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    });
    await t.run(async (ctx) => {
      const row = await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", activeTeam).eq("resourceCode", "CAPITAL"))
        .unique();
      if (!row) throw new Error("Missing test balance");
      await ctx.db.patch(row._id, { amount: 1 });
    });
    const second = await t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    });
    expect(second).toMatchObject({ ok: true, duplicate: true, totalScore: first.totalScore });
    const rows = await t.run(async (ctx) => ctx.db.query("settlementResults").collect());
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.teamId === activeTeam)?.totalScore).toBe(125);
  });

  it("refuses settlement while auction or trade escrow is still open", async () => {
    const { t, activeTeam, disabledTeam } = await setup();
    await prepareRule(t);
    await setGameStatus(t, "finished");
    const now = Date.now();
    const auctionId = await t.run(async (ctx) => ctx.db.insert("auctions", {
      sellerTeamId: activeTeam, lotResourceCode: "CAPITAL", lotAmount: 10,
      bidResourceCode: "CAPITAL", startingBid: 5, minIncrement: 1,
      status: "open", endsAt: now + 60_000, extensionCount: 0,
      idempotencyKey: "settlement-open-auction-01", createdAt: now,
    }));
    await expect(t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    })).rejects.toThrow("закройте все открытые аукционы");
    await t.run(async (ctx) => {
      await ctx.db.patch(auctionId, { status: "cancelled", closedAt: Date.now() });
      await ctx.db.insert("tradeOffers", {
        fromTeamId: activeTeam, toTeamId: disabledTeam,
        offeredResources: [{ resourceCode: "CAPITAL", amount: 10 }],
        requestedResources: [{ resourceCode: "CAPITAL", amount: 5 }],
        offeredLootIds: [], requestedLootIds: [], status: "pending",
        expiresAt: Date.now() + 60_000, idempotencyKey: "settlement-pending-trade-01",
        createdAt: Date.now(),
      });
    });
    await expect(t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    })).rejects.toThrow("завершите или отмените торговые предложения");
    const rows = await t.run(async (ctx) => ctx.db.query("settlementResults").collect());
    expect(rows).toHaveLength(0);
  });

  it("refuses to settle before the game is finished", async () => {
    const { t } = await setup();
    await prepareRule(t);
    await setGameStatus(t, "live");
    await expect(t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    })).rejects.toThrow("только после завершения игры");
    const rows = await t.run(async (ctx) => ctx.db.query("settlementResults").collect());
    expect(rows).toHaveLength(0);
  });

  it("requires an explicit primary resource and a locked rule", async () => {
    const { t } = await setup();
    await expect(t.mutation(api.admin.createSettlementRule, {
      adminToken: ADMIN_TOKEN, version: 1, primaryResourceCode: "INFLUENCE",
    })).rejects.toThrow("активный основной ресурс");
    await t.mutation(api.admin.createSettlementRule, {
      adminToken: ADMIN_TOKEN, version: 1, primaryResourceCode: "CAPITAL",
    });
    await setGameStatus(t, "finished");
    await expect(t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    })).rejects.toThrow("заблокированные правила");
  });


  it("freezes game configuration after settlement", async () => {
    const { t } = await setup();
    await prepareRule(t);
    await setGameStatus(t, "finished");
    await t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    });
    await expect(t.mutation(api.admin.setGameStatus, {
      adminToken: ADMIN_TOKEN,
      title: "Тестовая игра",
      status: "finished",
      startsAt: Date.now() - 120_000,
      endsAt: Date.now() + 60_000,
      inventoryLimit: 10,
    })).rejects.toThrow("неизменяема");
  });

  it("rejects a primary resource disabled after the rule was locked", async () => {
    const { t } = await setup();
    await prepareRule(t);
    await setGameStatus(t, "finished");
    await t.run(async (ctx) => {
      const resource = await ctx.db.query("resourceTypes")
        .withIndex("by_code", (q) => q.eq("code", "CAPITAL")).unique();
      if (!resource) throw new Error("Missing test resource");
      await ctx.db.patch(resource._id, { active: false });
    });
    await expect(t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    })).rejects.toThrow("отключён");
    const rows = await t.run(async (ctx) => ctx.db.query("settlementResults").collect());
    expect(rows).toHaveLength(0);
  });

  it("rejects malformed or negative primary balances without writing partial results", async () => {
    const { t, activeTeam } = await setup();
    await prepareRule(t);
    await setGameStatus(t, "finished");
    await t.run(async (ctx) => {
      const row = await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", activeTeam).eq("resourceCode", "CAPITAL"))
        .unique();
      if (!row) throw new Error("Missing test balance");
      await ctx.db.patch(row._id, { amount: -1 });
    });
    await expect(t.mutation(api.admin.runSettlement, {
      adminToken: ADMIN_TOKEN, rulesVersion: 1,
    })).rejects.toThrow("Некорректный остаток");
    const rows = await t.run(async (ctx) => ctx.db.query("settlementResults").collect());
    expect(rows).toHaveLength(0);
  });
});
