import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

async function tokenHash(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function setup() {
  const t = convexTest(schema, modules);
  const senderToken = "sender-test-token-000000000001";
  const recipientToken = "recipient-test-token-0000000002";
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    await ctx.db.insert("gameConfig", {
      title: "Тест экономики", status: "live", startsAt: now - 60_000,
      endsAt: now + 60 * 60_000, inventoryLimit: 12,
    });
    const senderId = await ctx.db.insert("teams", {
      name: "Отправитель", sessionToken: await tokenHash(senderToken), score: 0, createdAt: now, active: true,
    });
    const recipientId = await ctx.db.insert("teams", {
      name: "Получатель", sessionToken: await tokenHash(recipientToken), score: 0, createdAt: now, active: true,
    });
    await ctx.db.insert("resourceTypes", {
      code: "CAPITAL", name: "Капитал", unit: "ед.", role: "primary", transferable: true,
      bankable: true, convertible: true, active: true,
    });
    await ctx.db.insert("resourceTypes", {
      code: "INFLUENCE", name: "Влияние", unit: "ед.", role: "special",
      transferable: true, bankable: false, convertible: false, active: true,
    });
    await ctx.db.insert("teamBalances", { teamId: senderId, resourceCode: "CAPITAL", amount: 100, updatedAt: now });
    await ctx.db.insert("teamBalances", { teamId: recipientId, resourceCode: "CAPITAL", amount: 50, updatedAt: now });
    return { senderId, recipientId };
  });
  return { t, senderToken, recipientToken, ...ids };
}

async function balance(t: any, teamId: any) {
  return t.run(async (ctx) => {
    const row = await ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", teamId).eq("resourceCode", "CAPITAL"))
      .unique();
    return row?.amount ?? 0;
  });
}

describe("economy trade offers", () => {
  it("fails closed when the game configuration is missing or ambiguous", async () => {
    const { t, senderToken, recipientId } = await setup();
    await t.run(async (ctx) => {
      const configs = await ctx.db.query("gameConfig").collect();
      for (const config of configs) await ctx.db.delete(config._id);
    });
    await expect(t.mutation(api.economy.transferResource, {
      teamToken: senderToken, recipientTeamId: recipientId, resourceCode: "CAPITAL",
      amount: 5, idempotencyKey: "transfer-no-game-config-01",
    })).rejects.toThrow("Игровая конфигурация не настроена однозначно");
    await t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 0; i < 2; i++) await ctx.db.insert("gameConfig", {
        title: `Дублирующая конфигурация ${i}`, status: "live",
        startsAt: now - 60_000, endsAt: now + 60_000, inventoryLimit: 12,
      });
    });
    await expect(t.mutation(api.economy.transferResource, {
      teamToken: senderToken, recipientTeamId: recipientId, resourceCode: "CAPITAL",
      amount: 5, idempotencyKey: "transfer-duplicate-game-config-01",
    })).rejects.toThrow("Игровая конфигурация не настроена однозначно");
  });

  it("blocks new operations before start and after the configured end time", async () => {
    const { t, senderToken, recipientId, senderId } = await setup();
    const gameId = await t.run(async (ctx) => {
      const game = await ctx.db.query("gameConfig").first();
      if (!game) throw new Error("missing game");
      await ctx.db.patch(game._id, { startsAt: Date.now() + 60_000 });
      return game._id;
    });
    await expect(t.mutation(api.economy.transferResource, {
      teamToken: senderToken, recipientTeamId: recipientId, resourceCode: "CAPITAL",
      amount: 5, idempotencyKey: "transfer-before-start-01",
    })).rejects.toThrow("только во время игры");
    await t.run(async (ctx) => {
      await ctx.db.patch(gameId, { startsAt: Date.now() - 120_000, endsAt: Date.now() - 60_000 });
    });
    await expect(t.mutation(api.economy.transferResource, {
      teamToken: senderToken, recipientTeamId: recipientId, resourceCode: "CAPITAL",
      amount: 5, idempotencyKey: "transfer-after-end-01",
    })).rejects.toThrow("только во время игры");
    expect(await balance(t, senderId)).toBe(100);
  });

  it("blocks new resource operations outside a live game but preserves idempotent retries", async () => {
    const { t, senderToken, recipientId, senderId } = await setup();
    const first = await t.mutation(api.economy.transferResource, {
      teamToken: senderToken, recipientTeamId: recipientId, resourceCode: "CAPITAL",
      amount: 5, idempotencyKey: "transfer-live-game-01",
    });
    expect(first.duplicate).toBe(false);
    await t.run(async (ctx) => {
      const game = await ctx.db.query("gameConfig").first();
      if (!game) throw new Error("missing game");
      await ctx.db.patch(game._id, { status: "finished" });
    });
    const retry = await t.mutation(api.economy.transferResource, {
      teamToken: senderToken, recipientTeamId: recipientId, resourceCode: "CAPITAL",
      amount: 5, idempotencyKey: "transfer-live-game-01",
    });
    expect(retry.duplicate).toBe(true);
    await expect(t.mutation(api.economy.transferResource, {
      teamToken: senderToken, recipientTeamId: recipientId, resourceCode: "CAPITAL",
      amount: 5, idempotencyKey: "transfer-after-game-01",
    })).rejects.toThrow("только во время игры");
    await expect(t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 5 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 5 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-after-game-01",
    })).rejects.toThrow("только во время игры");
    expect(await balance(t, senderId)).toBe(95);
  });



  it("returns an existing trade on retry after its expiry and game end", async () => {
    const { t, senderToken, recipientId, senderId } = await setup();
    const expiresAt = Date.now() + 60_000;
    const args = {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 5 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 5 }],
      expiresAt, idempotencyKey: "trade-expired-retry-001",
    };
    const first = await t.mutation(api.economy.createTradeOffer, args);
    expect(first.duplicate).toBe(false);
    await t.run(async (ctx) => {
      const game = await ctx.db.query("gameConfig").first();
      if (!game) throw new Error("missing game");
      await ctx.db.patch(game._id, { status: "finished" });
    });
    const retry = await t.mutation(api.economy.createTradeOffer, args);
    expect(retry).toMatchObject({ ok: true, duplicate: true, offerId: first.offerId });
    expect(await balance(t, senderId)).toBe(95);
    const offers = await t.run(async (ctx) => ctx.db.query("tradeOffers").collect());
    expect(offers).toHaveLength(1);
  });

  it("reserves offered resources and exchanges both sides exactly once", async () => {
    const { t, senderToken, recipientToken, senderId, recipientId } = await setup();
    const created = await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken,
      recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      expiresAt: Date.now() + 60_000,
      idempotencyKey: "trade-test-accept-01",
    });
    expect(created.ok).toBe(true);
    expect(await balance(t, senderId)).toBe(80);
    expect(await balance(t, recipientId)).toBe(50);

    const accepted = await t.mutation(api.economy.respondToTradeOffer, {
      teamToken: recipientToken, offerId: created.offerId, decision: "accept",
    });
    expect(accepted.status).toBe("accepted");
    expect(await balance(t, senderId)).toBe(90);
    expect(await balance(t, recipientId)).toBe(60);
    const ledger = await t.run(async (ctx) => ctx.db.query("economyLedger").collect());
    expect(ledger.filter((row) => row.kind === "trade_reserve")).toHaveLength(1);
    expect(ledger.filter((row) => row.kind === "transfer")).toHaveLength(2);
    expect(ledger.filter((row) => row.kind === "trade_release")).toHaveLength(0);
    const remainingEscrow = await t.run(async (ctx) => ctx.db.query("tradeEscrow")
      .withIndex("by_offer", (q) => q.eq("offerId", created.offerId)).collect());
    expect(remainingEscrow).toHaveLength(0);

    const duplicate = await t.mutation(api.economy.respondToTradeOffer, {
      teamToken: recipientToken, offerId: created.offerId, decision: "accept",
    });
    expect(duplicate.duplicate).toBe(true);
    expect(await balance(t, senderId)).toBe(90);
    expect(await balance(t, recipientId)).toBe(60);
  });

  it("enforces the 15-minute trade-offer lifetime on the server", async () => {
    const { t, senderToken, recipientId, senderId } = await setup();
    await expect(t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      expiresAt: Date.now() + 16 * 60_000,
      idempotencyKey: "trade-test-max-expiry-16",
    })).rejects.toThrow("не может превышать 15 минут");
    expect(await balance(t, senderId)).toBe(100);
    const offers = await t.run(async (ctx) => ctx.db.query("tradeOffers").collect());
    expect(offers).toHaveLength(0);
  });

  it("does not partially exchange when recipient cannot pay", async () => {
    const { t, senderToken, recipientToken, senderId, recipientId } = await setup();
    const created = await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 100 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-test-funds-02",
    });
    await expect(t.mutation(api.economy.respondToTradeOffer, {
      teamToken: recipientToken, offerId: created.offerId, decision: "accept",
    })).rejects.toThrow("Недостаточно ресурса CAPITAL");
    expect(await balance(t, senderId)).toBe(80);
    expect(await balance(t, recipientId)).toBe(50);
    const state = await t.run(async (ctx) => ({
      offer: await ctx.db.get(created.offerId),
      escrow: await ctx.db.query("tradeEscrow").withIndex("by_offer", (q) => q.eq("offerId", created.offerId)).collect(),
    }));
    expect(state.offer?.status).toBe("pending");
    expect(state.escrow).toHaveLength(1);
  });

  it("returns escrow on rejection and does not return it twice", async () => {
    const { t, senderToken, recipientToken, senderId, recipientId } = await setup();
    const created = await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-test-reject-03",
    });
    const rejected = await t.mutation(api.economy.respondToTradeOffer, {
      teamToken: recipientToken, offerId: created.offerId, decision: "reject",
    });
    expect(rejected.status).toBe("rejected");
    expect(await balance(t, senderId)).toBe(100);
    expect(await balance(t, recipientId)).toBe(50);
    const auditRows = await t.run(async (ctx) => ctx.db.query("economyLedger").collect());
    expect(auditRows.filter((row) => row.kind === "trade_reserve")).toHaveLength(1);
    expect(auditRows.filter((row) => row.kind === "trade_release")).toHaveLength(1);
    const senderView = await t.query(api.economy.myEconomy, { teamToken: senderToken });
    expect(senderView.ledger.find((row) => row.kind === "trade_reserve")?.direction).toBe("reserve");
    expect(senderView.ledger.find((row) => row.kind === "trade_release")?.direction).toBe("release");
    await expect(t.mutation(api.economy.respondToTradeOffer, {
      teamToken: recipientToken, offerId: created.offerId, decision: "reject",
    })).resolves.toMatchObject({ duplicate: true });
    expect(await balance(t, senderId)).toBe(100);
  });


  it("refuses to release a corrupted escrow instead of silently losing resources", async () => {
    const { t, senderToken, recipientToken, senderId, recipientId } = await setup();
    const created = await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-test-corrupt-05",
    });
    await t.run(async (ctx) => {
      const row = await ctx.db.query("tradeEscrow")
        .withIndex("by_offer", (q) => q.eq("offerId", created.offerId)).unique();
      if (!row) throw new Error("Test setup failed: escrow missing");
      await ctx.db.patch(row._id, { amount: 19 });
    });
    await expect(t.mutation(api.economy.respondToTradeOffer, {
      teamToken: recipientToken, offerId: created.offerId, decision: "reject",
    })).rejects.toThrow("Резерв сделки повреждён");
    expect(await balance(t, senderId)).toBe(80);
    expect(await balance(t, recipientId)).toBe(50);
    const state = await t.run(async (ctx) => ({
      offer: await ctx.db.get(created.offerId),
      escrow: await ctx.db.query("tradeEscrow").withIndex("by_offer", (q) => q.eq("offerId", created.offerId)).collect(),
    }));
    expect(state.offer?.status).toBe("pending");
    expect(state.escrow).toHaveLength(1);
    expect(state.escrow[0].amount).toBe(19);
  });

  it("keeps balances and escrow consistent when acceptance races cancellation", async () => {
    const { t, senderToken, recipientToken, senderId, recipientId } = await setup();
    const created = await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-test-race-accept-cancel-13",
    });

    const results = await Promise.allSettled([
      t.mutation(api.economy.respondToTradeOffer, {
        teamToken: recipientToken, offerId: created.offerId, decision: "accept",
      }),
      t.mutation(api.economy.cancelTradeOffer, {
        teamToken: senderToken, offerId: created.offerId,
      }),
    ]);
    expect(results.some((result) => result.status === "fulfilled")).toBe(true);

    const state = await t.run(async (ctx) => ({
      offer: await ctx.db.get(created.offerId),
      escrow: await ctx.db.query("tradeEscrow")
        .withIndex("by_offer", (q) => q.eq("offerId", created.offerId)).collect(),
      ledger: await ctx.db.query("economyLedger").collect(),
    }));
    expect(["accepted", "cancelled"]).toContain(state.offer?.status);
    expect(state.escrow).toHaveLength(0);
    expect(state.ledger.filter((row) => row.kind === "trade_release")).toHaveLength(
      state.offer?.status === "cancelled" ? 1 : 0,
    );
    expect(state.ledger.filter((row) => row.kind === "transfer")).toHaveLength(
      state.offer?.status === "accepted" ? 2 : 0,
    );
    expect(await balance(t, senderId) + await balance(t, recipientId)).toBe(150);
  });

  it("keeps a single settlement when acceptance races automatic expiry", async () => {
    const { t, senderToken, recipientToken, senderId, recipientId } = await setup();
    const created = await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-test-race-accept-expire-14",
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(created.offerId, { expiresAt: Date.now() - 1 });
    });

    await Promise.allSettled([
      t.mutation(api.economy.respondToTradeOffer, {
        teamToken: recipientToken, offerId: created.offerId, decision: "accept",
      }),
      t.mutation(internal.economy.expireTradeOffer, { offerId: created.offerId }),
    ]);

    const state = await t.run(async (ctx) => ({
      offer: await ctx.db.get(created.offerId),
      escrow: await ctx.db.query("tradeEscrow")
        .withIndex("by_offer", (q) => q.eq("offerId", created.offerId)).collect(),
      ledger: await ctx.db.query("economyLedger").collect(),
    }));
    expect(["accepted", "expired"]).toContain(state.offer?.status);
    expect(state.escrow).toHaveLength(0);
    expect(state.ledger.filter((row) => row.kind === "trade_release")).toHaveLength(
      state.offer?.status === "expired" ? 1 : 0,
    );
    expect(state.ledger.filter((row) => row.kind === "transfer")).toHaveLength(
      state.offer?.status === "accepted" ? 2 : 0,
    );
    expect(await balance(t, senderId) + await balance(t, recipientId)).toBe(150);
  });

  it("does not settle the same offer twice when two acceptances race", async () => {
    const { t, senderToken, recipientToken, senderId, recipientId } = await setup();
    const created = await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-test-race-double-accept-15",
    });

    const results = await Promise.allSettled([
      t.mutation(api.economy.respondToTradeOffer, {
        teamToken: recipientToken, offerId: created.offerId, decision: "accept",
      }),
      t.mutation(api.economy.respondToTradeOffer, {
        teamToken: recipientToken, offerId: created.offerId, decision: "accept",
      }),
    ]);
    expect(results.some((result) => result.status === "fulfilled")).toBe(true);

    const state = await t.run(async (ctx) => ({
      offer: await ctx.db.get(created.offerId),
      escrow: await ctx.db.query("tradeEscrow")
        .withIndex("by_offer", (q) => q.eq("offerId", created.offerId)).collect(),
      ledger: await ctx.db.query("economyLedger").collect(),
    }));
    expect(state.offer?.status).toBe("accepted");
    expect(state.escrow).toHaveLength(0);
    expect(state.ledger.filter((row) => row.kind === "trade_reserve")).toHaveLength(1);
    expect(state.ledger.filter((row) => row.kind === "transfer")).toHaveLength(2);
    expect(state.ledger.filter((row) => row.kind === "trade_release")).toHaveLength(0);
    expect(await balance(t, senderId)).toBe(90);
    expect(await balance(t, recipientId)).toBe(60);
  });

  it("expires pending offers and releases escrow idempotently", async () => {
    const { t, senderToken, recipientId, senderId } = await setup();
    const created = await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-test-expire-04",
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(created.offerId, { expiresAt: Date.now() - 1 });
    });
    const first = await t.mutation(internal.economy.expireTradeOffer, { offerId: created.offerId });
    const second = await t.mutation(internal.economy.expireTradeOffer, { offerId: created.offerId });
    expect(first.expired).toBe(true);
    expect(second.duplicate).toBe(true);
    expect(await balance(t, senderId)).toBe(100);
    const releaseRows = await t.run(async (ctx) => ctx.db.query("economyLedger").collect());
    expect(releaseRows.filter((row) => row.kind === "trade_release")).toHaveLength(1);
    const state = await t.run(async (ctx) => ({
      offer: await ctx.db.get(created.offerId),
      escrow: await ctx.db.query("tradeEscrow").withIndex("by_offer", (q) => q.eq("offerId", created.offerId)).collect(),
    }));
    expect(state.offer?.status).toBe("expired");
    expect(state.escrow).toHaveLength(0);
  });

  it("cancels an outgoing offer and releases escrow only once", async () => {
    const { t, senderToken, recipientId, senderId } = await setup();
    const created = await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-test-cancel-06",
    });
    const first = await t.mutation(api.economy.cancelTradeOffer, {
      teamToken: senderToken, offerId: created.offerId,
    });
    const second = await t.mutation(api.economy.cancelTradeOffer, {
      teamToken: senderToken, offerId: created.offerId,
    });
    expect(first.status).toBe("cancelled");
    expect(second.duplicate).toBe(true);
    expect(await balance(t, senderId)).toBe(100);
    const auditRows = await t.run(async (ctx) => ctx.db.query("economyLedger").collect());
    expect(auditRows.filter((row) => row.kind === "trade_release")).toHaveLength(1);
    const escrow = await t.run(async (ctx) => ctx.db.query("tradeEscrow")
      .withIndex("by_offer", (q) => q.eq("offerId", created.offerId)).collect());
    expect(escrow).toHaveLength(0);
  });


  it("allows only the addressed recipient to accept or reject an offer", async () => {
    const { t, senderToken, recipientToken, senderId, recipientId } = await setup();
    const created = await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 20 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-test-auth-07",
    });
    await expect(t.mutation(api.economy.respondToTradeOffer, {
      teamToken: senderToken, offerId: created.offerId, decision: "accept",
    })).rejects.toThrow("Предложение адресовано другой команде");
    expect(await balance(t, senderId)).toBe(80);
    expect(await balance(t, recipientId)).toBe(50);
    const accepted = await t.mutation(api.economy.respondToTradeOffer, {
      teamToken: recipientToken, offerId: created.offerId, decision: "accept",
    });
    expect(accepted.status).toBe("accepted");
  });

  it("rejects non-transferable resources and conflicting idempotency-key reuse", async () => {
    const { t, senderToken, recipientId, senderId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("resourceTypes", {
        code: "EVIDENCE", name: "Документ", unit: "шт.", transferable: false,
        bankable: false, convertible: false, active: true,
      });
      await ctx.db.insert("teamBalances", {
        teamId: senderId, resourceCode: "EVIDENCE", amount: 1, updatedAt: Date.now(),
      });
    });
    await expect(t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "EVIDENCE", amount: 1 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 1 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: "trade-test-locked-08",
    })).rejects.toThrow("Ресурс EVIDENCE нельзя использовать в торговле");

    const expiresAt = Date.now() + 60_000;
    await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 5 }],
      expiresAt, idempotencyKey: "trade-test-keyreuse-09",
    });
    await expect(t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 11 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 5 }],
      expiresAt, idempotencyKey: "trade-test-keyreuse-09",
    })).rejects.toThrow("Ключ идемпотентности уже использован для другой сделки");
  });


  it("rejects missing, short and inactive team credentials", async () => {
    const { t, senderToken, senderId } = await setup();
    await expect(t.query(api.economy.myEconomy, { teamToken: "short" }))
      .rejects.toThrow("Неверный ключ команды");
    await expect(t.query(api.economy.myEconomy, { teamToken: "unknown-token-000000000000" }))
      .rejects.toThrow("Команда не найдена или отключена");
    await t.run(async (ctx) => { await ctx.db.patch(senderId, { active: false }); });
    await expect(t.query(api.economy.myEconomy, { teamToken: senderToken }))
      .rejects.toThrow("Команда не найдена или отключена");
  });

  it("transfers resources once and records matching immutable ledger movement", async () => {
    const { t, senderToken, senderId, recipientId } = await setup();
    const args = {
      teamToken: senderToken, recipientTeamId: recipientId,
      resourceCode: "capital", amount: 25, idempotencyKey: "transfer-test-once-10",
    };
    const first = await t.mutation(api.economy.transferResource, args);
    expect(first).toMatchObject({ ok: true, duplicate: false });
    expect(await balance(t, senderId)).toBe(75);
    expect(await balance(t, recipientId)).toBe(75);

    const repeated = await t.mutation(api.economy.transferResource, args);
    expect(repeated).toMatchObject({ ok: true, duplicate: true });
    expect(await balance(t, senderId)).toBe(75);
    expect(await balance(t, recipientId)).toBe(75);

    const ledger = await t.run(async (ctx) => ctx.db.query("economyLedger")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey)).unique());
    expect(ledger).toMatchObject({
      kind: "transfer", resourceCode: "CAPITAL", amount: 25,
      fromTeamId: senderId, toTeamId: recipientId,
    });
  });

  it("prevents reusing one idempotency key across trade offers and direct transfers", async () => {
    const { t, senderToken, recipientId, senderId } = await setup();
    const key = "global-operation-key-01";
    await t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 10 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 5 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: key,
    });
    await expect(t.mutation(api.economy.transferResource, {
      teamToken: senderToken, recipientTeamId: recipientId,
      resourceCode: "CAPITAL", amount: 1, idempotencyKey: key,
    })).rejects.toThrow("Ключ идемпотентности уже использован для другой операции");
    expect(await balance(t, senderId)).toBe(90);
  });

  it("prevents a trade offer key from colliding with an existing ledger operation", async () => {
    const { t, senderToken, recipientId, senderId } = await setup();
    const key = "global-operation-key-02";
    await t.mutation(api.economy.transferResource, {
      teamToken: senderToken, recipientTeamId: recipientId,
      resourceCode: "CAPITAL", amount: 10, idempotencyKey: key,
    });
    await expect(t.mutation(api.economy.createTradeOffer, {
      teamToken: senderToken, recipientTeamId: recipientId,
      offeredResources: [{ resourceCode: "CAPITAL", amount: 5 }],
      requestedResources: [{ resourceCode: "CAPITAL", amount: 5 }],
      expiresAt: Date.now() + 60_000, idempotencyKey: key,
    })).rejects.toThrow("Ключ идемпотентности уже использован для другой операции");
    expect(await balance(t, senderId)).toBe(90);
  });

  it("rejects transfer key reuse with changed parameters without moving balances", async () => {
    const { t, senderToken, senderId, recipientId } = await setup();
    const args = {
      teamToken: senderToken, recipientTeamId: recipientId,
      resourceCode: "CAPITAL", amount: 25, idempotencyKey: "transfer-test-key-11",
    };
    await t.mutation(api.economy.transferResource, args);
    await expect(t.mutation(api.economy.transferResource, { ...args, amount: 26 }))
      .rejects.toThrow("Ключ идемпотентности уже использован для другой операции");
    expect(await balance(t, senderId)).toBe(75);
    expect(await balance(t, recipientId)).toBe(75);
  });

  it("does not allow direct transfer of a non-transferable resource", async () => {
    const { t, senderToken, senderId, recipientId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("resourceTypes", {
        code: "SEALED", name: "Закрытый документ", unit: "шт.",
        transferable: false, bankable: false, convertible: false, active: true,
      });
      await ctx.db.insert("teamBalances", {
        teamId: senderId, resourceCode: "SEALED", amount: 1, updatedAt: Date.now(),
      });
    });
    await expect(t.mutation(api.economy.transferResource, {
      teamToken: senderToken, recipientTeamId: recipientId,
      resourceCode: "SEALED", amount: 1, idempotencyKey: "transfer-test-locked-12",
    })).rejects.toThrow("Этот ресурс нельзя передавать");
    const sealed = await t.run(async (ctx) => ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", senderId).eq("resourceCode", "SEALED")).unique());
    expect(sealed?.amount).toBe(1);
  });

});

describe("capture statistics are separate from final economy", () => {
  it("exposes legacy capture points as capturePoints, not as a final score", async () => {
    const { t, senderToken, senderId, recipientId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch(senderId, { score: 17 });
      await ctx.db.patch(recipientId, { score: 9 });
    });

    const rows = await t.query(api.game.captureStats, { teamToken: senderToken });
    expect(rows).toEqual([
      { _id: senderId, name: "Отправитель", capturePoints: 17 },
      { _id: recipientId, name: "Получатель", capturePoints: 9 },
    ]);
    expect(rows.every((row) => !("score" in row))).toBe(true);
  });
});



describe("one-way bank exchange", () => {
  async function addRate(t: any, effectiveFrom = Date.now() - 1_000) {
    await t.run(async (ctx: any) => {
      await ctx.db.insert("bankRates", {
        version: 1, fromResource: "CAPITAL", toResource: "INFLUENCE",
        rateNumerator: 1, rateDenominator: 2, feeBasisPoints: 0,
        effectiveFrom, active: true,
      });
    });
  }

  it("exchanges primary resource into Influence once at a versioned rate", async () => {
    const { t, senderToken, senderId } = await setup();
    await addRate(t);
    const args = { teamToken: senderToken, rateVersion: 1, amountIn: 20, idempotencyKey: "bank-exchange-test-01" };
    const first = await t.mutation(api.economy.exchangeAtBank, args);
    expect(first).toMatchObject({ ok: true, duplicate: false, amountOut: 10, rateVersion: 1 });
    const repeated = await t.mutation(api.economy.exchangeAtBank, args);
    expect(repeated).toMatchObject({ ok: true, duplicate: true, amountOut: 10 });
    const balances = await t.run(async (ctx) => ctx.db.query("teamBalances")
      .withIndex("by_team", (q) => q.eq("teamId", senderId)).collect());
    expect(balances.find((row) => row.resourceCode === "CAPITAL")?.amount).toBe(80);
    expect(balances.find((row) => row.resourceCode === "INFLUENCE")?.amount).toBe(10);
    const operations = await t.run(async (ctx) => ctx.db.query("bankOperations").collect());
    expect(operations).toHaveLength(1);
    const ledger = await t.run(async (ctx) => ctx.db.query("economyLedger")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey)).unique());
    const credit = await t.run(async (ctx) => ctx.db.query("economyLedger")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", `${args.idempotencyKey}:credit`)).unique());
    expect(ledger).toMatchObject({ kind: "exchange", resourceCode: "CAPITAL", amount: 20, fromTeamId: senderId });
    expect(credit).toMatchObject({ kind: "exchange", resourceCode: "INFLUENCE", amount: 10, toTeamId: senderId });
    const teamEconomy = await t.query(api.economy.myEconomy, { teamToken: senderToken });
    expect(teamEconomy.ledger).toEqual(expect.arrayContaining([
      expect.objectContaining({ resourceCode: "CAPITAL", amount: 20, direction: "out" }),
      expect.objectContaining({ resourceCode: "INFLUENCE", amount: 10, direction: "in" }),
    ]));
    expect(await t.run(async (ctx) => ctx.db.query("economyLedger").collect())).toHaveLength(2);
  });


  it("returns the original bank result when an idempotent retry arrives after rate expiry", async () => {
    const { t, senderToken, senderId } = await setup();
    await addRate(t);
    const args = { teamToken: senderToken, rateVersion: 1, amountIn: 20, idempotencyKey: "bank-exchange-retry-05" };
    const first = await t.mutation(api.economy.exchangeAtBank, args);
    await t.run(async (ctx) => {
      const rate = await ctx.db.query("bankRates").withIndex("by_version", (q) => q.eq("version", 1)).unique();
      if (!rate) throw new Error("Missing test rate");
      await ctx.db.patch(rate._id, { effectiveTo: Date.now() - 1 });
    });
    const retry = await t.mutation(api.economy.exchangeAtBank, args);
    expect(retry).toMatchObject({ ok: true, duplicate: true, amountOut: first.amountOut });
    const rows = await t.run(async (ctx) => ctx.db.query("teamBalances")
      .withIndex("by_team", (q) => q.eq("teamId", senderId)).collect());
    expect(rows.find((row) => row.resourceCode === "CAPITAL")?.amount).toBe(80);
  });

  it("rejects fractional output and insufficient primary balance without partial writes", async () => {
    const { t, senderToken, senderId } = await setup();
    await addRate(t);
    await expect(t.mutation(api.economy.exchangeAtBank, {
      teamToken: senderToken, rateVersion: 1, amountIn: 21, idempotencyKey: "bank-exchange-test-02",
    })).rejects.toThrow("не конвертируется в целое количество");
    await expect(t.mutation(api.economy.exchangeAtBank, {
      teamToken: senderToken, rateVersion: 1, amountIn: 200, idempotencyKey: "bank-exchange-test-03",
    })).rejects.toThrow("Недостаточно основного ресурса");
    const rows = await t.run(async (ctx) => ctx.db.query("teamBalances")
      .withIndex("by_team", (q) => q.eq("teamId", senderId)).collect());
    expect(rows.find((row) => row.resourceCode === "CAPITAL")?.amount).toBe(100);
    expect(rows.find((row) => row.resourceCode === "INFLUENCE")).toBeUndefined();
  });

  it("does not allow reverse exchange or fee-bearing rates", async () => {
    const { t, senderToken } = await setup();
    await addRate(t);
    await t.run(async (ctx) => {
      const rate = await ctx.db.query("bankRates").withIndex("by_version", (q) => q.eq("version", 1)).unique();
      if (!rate) throw new Error("Missing test rate");
      await ctx.db.patch(rate._id, { fromResource: "INFLUENCE", toResource: "CAPITAL" });
    });
    await expect(t.mutation(api.economy.exchangeAtBank, {
      teamToken: senderToken, rateVersion: 1, amountIn: 20, idempotencyKey: "bank-exchange-test-04",
    })).rejects.toThrow("основной ресурс на активный специальный ресурс");
  });
});

describe("store purchases", () => {
  async function addStoreFixture(t: any, senderId: any) {
    return await t.run(async (ctx: any) => {
      await ctx.db.insert("gameConfig", {
        title: "Тест магазина", status: "live", startsAt: Date.now() - 1000,
        endsAt: Date.now() + 60_000, inventoryLimit: 12,
      });
      return await ctx.db.insert("storeCatalog", {
        code: "CLUE_PACK", title: "Пакет подсказок", description: "Тестовый товар",
        priceResourceCode: "CAPITAL", priceAmount: 20,
        rewardResourceCode: "INFLUENCE", rewardAmount: 5,
        stockLimit: 3, stockSold: 0, perTeamLimit: 1, active: true, createdAt: Date.now(),
      });
    });
  }

  it("debits payment, grants reward, decrements stock and is idempotent", async () => {
    const { t, senderToken, senderId } = await setup();
    const itemId = await addStoreFixture(t, senderId);
    const args = { teamToken: senderToken, catalogItemId: itemId, idempotencyKey: "store-purchase-test-01" };
    const first = await t.mutation(api.economy.purchaseStoreItem, args);
    expect(first).toMatchObject({ ok: true, duplicate: false, rewardAmount: 5 });
    const retry = await t.mutation(api.economy.purchaseStoreItem, args);
    expect(retry).toMatchObject({ ok: true, duplicate: true, rewardAmount: 5 });
    const rows = await t.run(async (ctx) => ({
      balances: await ctx.db.query("teamBalances").withIndex("by_team", (q) => q.eq("teamId", senderId)).collect(),
      item: await ctx.db.get(itemId),
      purchases: await ctx.db.query("storePurchases").collect(),
      ledger: await ctx.db.query("economyLedger").collect(),
    }));
    expect(rows.balances.find((x: any) => x.resourceCode === "CAPITAL")?.amount).toBe(80);
    expect(rows.balances.find((x: any) => x.resourceCode === "INFLUENCE")?.amount).toBe(5);
    expect(rows.item?.stockSold).toBe(1);
    expect(rows.purchases).toHaveLength(1);
    expect(rows.ledger.filter((x: any) => x.kind === "purchase")).toHaveLength(2);
  });

  it("rejects insufficient funds without partial stock or balance changes", async () => {
    const { t, senderToken, senderId } = await setup();
    const itemId = await addStoreFixture(t, senderId);
    await t.run(async (ctx) => {
      const balance = await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", senderId).eq("resourceCode", "CAPITAL")).unique();
      if (!balance) throw new Error("missing balance");
      await ctx.db.patch(balance._id, { amount: 10 });
    });
    await expect(t.mutation(api.economy.purchaseStoreItem, {
      teamToken: senderToken, catalogItemId: itemId, idempotencyKey: "store-purchase-test-02",
    })).rejects.toThrow("Недостаточно средств");
    const state = await t.run(async (ctx) => ({
      balance: await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", senderId).eq("resourceCode", "CAPITAL")).unique(),
      item: await ctx.db.get(itemId),
      purchases: await ctx.db.query("storePurchases").collect(),
    }));
    expect(state.balance?.amount).toBe(10);
    expect(state.item?.stockSold).toBe(0);
    expect(state.purchases).toHaveLength(0);
  });

  it("enforces stock and per-team purchase limits", async () => {
    const { t, senderToken, senderId, recipientToken } = await setup();
    const itemId = await addStoreFixture(t, senderId);
    await t.mutation(api.economy.purchaseStoreItem, {
      teamToken: senderToken, catalogItemId: itemId, idempotencyKey: "store-purchase-test-03",
    });
    await expect(t.mutation(api.economy.purchaseStoreItem, {
      teamToken: senderToken, catalogItemId: itemId, idempotencyKey: "store-purchase-test-04",
    })).rejects.toThrow("Командный лимит");
    await t.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      if (!item) throw new Error("missing item");
      await ctx.db.patch(item._id, { stockSold: 3 });
    });
    await expect(t.mutation(api.economy.purchaseStoreItem, {
      teamToken: recipientToken, catalogItemId: itemId, idempotencyKey: "store-purchase-test-05",
    })).rejects.toThrow("Товар закончился");
  });

  it("rejects corrupted persisted catalog values before changing balances or stock", async () => {
    const { t, senderToken, senderId } = await setup();
    const itemId = await addStoreFixture(t, senderId);
    await t.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      if (!item) throw new Error("missing item");
      await ctx.db.patch(item._id, { priceAmount: 0 });
    });
    await expect(t.mutation(api.economy.purchaseStoreItem, {
      teamToken: senderToken, catalogItemId: itemId, idempotencyKey: "store-purchase-corrupt-01",
    })).rejects.toThrow("Данные товара повреждены");
    const state = await t.run(async (ctx) => ({
      balance: await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", senderId).eq("resourceCode", "CAPITAL")).unique(),
      item: await ctx.db.get(itemId),
      purchases: await ctx.db.query("storePurchases").collect(),
    }));
    expect(state.balance?.amount).toBe(100);
    expect(state.item?.stockSold).toBe(0);
    expect(state.purchases).toHaveLength(0);
  });

  it("rejects a corrupted catalog that charges and rewards the same resource", async () => {
    const { t, senderToken, senderId } = await setup();
    const itemId = await addStoreFixture(t, senderId);
    await t.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      if (!item) throw new Error("missing item");
      await ctx.db.patch(item._id, { rewardResourceCode: "CAPITAL" });
    });
    await expect(t.mutation(api.economy.purchaseStoreItem, {
      teamToken: senderToken, catalogItemId: itemId, idempotencyKey: "store-purchase-same-resource-01",
    })).rejects.toThrow("Данные товара повреждены");
    const state = await t.run(async (ctx) => ({
      balance: await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", senderId).eq("resourceCode", "CAPITAL")).unique(),
      item: await ctx.db.get(itemId),
      purchases: await ctx.db.query("storePurchases").collect(),
    }));
    expect(state.balance?.amount).toBe(100);
    expect(state.item?.stockSold).toBe(0);
    expect(state.purchases).toHaveLength(0);
  });

  it("allows only one team to buy the final unit during concurrent requests", async () => {
    const { t, senderToken, recipientToken, senderId, recipientId } = await setup();
    const itemId = await addStoreFixture(t, senderId);
    await t.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      if (!item) throw new Error("missing item");
      await ctx.db.patch(item._id, { stockLimit: 1, perTeamLimit: undefined });
    });
    const results = await Promise.allSettled([
      t.mutation(api.economy.purchaseStoreItem, {
        teamToken: senderToken, catalogItemId: itemId, idempotencyKey: "store-race-team-a-01",
      }),
      t.mutation(api.economy.purchaseStoreItem, {
        teamToken: recipientToken, catalogItemId: itemId, idempotencyKey: "store-race-team-b-01",
      }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const state = await t.run(async (ctx) => ({
      item: await ctx.db.get(itemId),
      purchases: await ctx.db.query("storePurchases").collect(),
      sender: await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", senderId).eq("resourceCode", "CAPITAL")).unique(),
      recipient: await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", recipientId).eq("resourceCode", "CAPITAL")).unique(),
    }));
    expect(state.item?.stockSold).toBe(1);
    expect(state.purchases).toHaveLength(1);
    expect((state.sender?.amount ?? 0) + (state.recipient?.amount ?? 0)).toBe(130);
  });

  it("blocks store purchases before start and after game end", async () => {
    const { t, senderToken, senderId } = await setup();
    const itemId = await addStoreFixture(t, senderId);
    const gameId = await t.run(async (ctx) => {
      const game = await ctx.db.query("gameConfig").first();
      if (!game) throw new Error("missing game");
      await ctx.db.patch(game._id, { startsAt: Date.now() + 60_000 });
      return game._id;
    });
    await expect(t.mutation(api.economy.purchaseStoreItem, {
      teamToken: senderToken, catalogItemId: itemId, idempotencyKey: "store-before-start-01",
    })).rejects.toThrow("только во время игры");
    await t.run(async (ctx) => {
      await ctx.db.patch(gameId, { startsAt: Date.now() - 120_000, endsAt: Date.now() - 60_000 });
    });
    await expect(t.mutation(api.economy.purchaseStoreItem, {
      teamToken: senderToken, catalogItemId: itemId, idempotencyKey: "store-after-end-01",
    })).rejects.toThrow("только во время игры");
    const state = await t.run(async (ctx) => ({
      balance: await ctx.db.query("teamBalances")
        .withIndex("by_team_resource", (q) => q.eq("teamId", senderId).eq("resourceCode", "CAPITAL")).unique(),
      item: await ctx.db.get(itemId),
      purchases: await ctx.db.query("storePurchases").collect(),
    }));
    expect(state.balance?.amount).toBe(100);
    expect(state.item?.stockSold).toBe(0);
    expect(state.purchases).toHaveLength(0);
  });

  it("rejects purchase when game is not live", async () => {
    const { t, senderToken, senderId } = await setup();
    const itemId = await addStoreFixture(t, senderId);
    await t.run(async (ctx) => {
      const game = await ctx.db.query("gameConfig").first();
      if (!game) throw new Error("missing game");
      await ctx.db.patch(game._id, { status: "finished" });
    });
    await expect(t.mutation(api.economy.purchaseStoreItem, {
      teamToken: senderToken, catalogItemId: itemId, idempotencyKey: "store-purchase-test-06",
    })).rejects.toThrow("только во время игры");
  });
});

