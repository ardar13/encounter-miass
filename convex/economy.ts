import {gpsAllowed,enforceGps} from "./admission";
import { internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";

async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function requireTeam(ctx: any, token: string) {
  // Preserve existing team sessions while accepting new 64-character device tokens.
  if (!token || token.length < 24 || token.length > 256) throw new Error("Неверный ключ команды");
  const tokenHash = await digest(token);

  const legacy = await ctx.db.query("teams")
    .withIndex("by_session_token", (q: any) => q.eq("sessionToken", tokenHash)).unique();
  if (legacy) {
    if (!legacy.active) throw new Error("Команда не найдена или отключена");
    return legacy;
  }

  const session = await ctx.db.query("teamSessions")
    .withIndex("by_token_hash", (q: any) => q.eq("tokenHash", tokenHash)).unique();
  if (!session) throw new Error("Команда не найдена или отключена");
  if (session.revokedAt !== undefined || session.expiresAt <= Date.now()) {
    throw new Error("Сессия команды не найдена, истекла или отозвана");
  }
  const team = await ctx.db.get(session.teamId);
  if (!team || !team.active) throw new Error("Команда не найдена или отключена");
  const link = await ctx.db.query("encounterTeamLinks")
    .withIndex("by_game_team", (q: any) => q.eq("encounterGameId", session.encounterGameId).eq("encounterTeamId", session.encounterTeamId))
    .unique();
  if (!link || link.status !== "verified" || link.teamId !== team._id) {
    throw new Error("Связь команды Encounter отозвана");
  }
  return team;
}

async function requireLiveGame(ctx: any) {
  const configs = await ctx.db.query("gameConfig").collect();
  if (configs.length !== 1) throw new Error("Игровая конфигурация не настроена однозначно");
  const game = configs[0];
  const now = Date.now();
  if (game.status !== "live" || now < game.startsAt || now >= game.endsAt) {
    throw new Error("Операции с экономикой доступны только во время игры (в пределах установленного времени)");
  }
  return game;
}

function positiveInteger(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${label}: требуется положительное целое число`);
}

function validStoredBalance(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Повреждён баланс ресурса: ${label}`);
  }
}

export const myEconomy = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return {team:"",resources:[],tradeableResources:[],bonusKeys:[],ledger:[]};
    const team = await requireTeam(ctx, args.teamToken);
    const [balances, ownedKeys, sent, received] = await Promise.all([
      ctx.db.query("teamBalances").withIndex("by_team", (q) => q.eq("teamId", team._id)).collect(),
      ctx.db.query("teamBonusKeys").withIndex("by_team", (q) => q.eq("teamId", team._id)).collect(),
      ctx.db.query("economyLedger").withIndex("by_from_team", (q) => q.eq("fromTeamId", team._id)).order("desc").take(50),
      ctx.db.query("economyLedger").withIndex("by_to_team", (q) => q.eq("toTeamId", team._id)).order("desc").take(50),
    ]);
    const resources = await Promise.all(balances.map(async (balance) => {
      const type = await ctx.db.query("resourceTypes")
        .withIndex("by_code", (q) => q.eq("code", balance.resourceCode)).unique();
      return type ? { code: type.code, name: type.name, unit: type.unit, amount: balance.amount } : null;
    }));
    const tradeableResources = (await ctx.db.query("resourceTypes").collect())
      .filter((type) => type.active && type.transferable)
      .map(({ code, name, unit }) => ({ code, name, unit }));
    const keys = await Promise.all(ownedKeys.map(async (owned) => {
      const key = await ctx.db.get(owned.bonusKeyId);
      return key ? { code: key.code, title: key.title, description: key.description, acquiredAt: owned.acquiredAt } : null;
    }));
    const ledger = [...sent, ...received]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 50)
      .map(({ _id, kind, resourceCode, amount, fromTeamId, toTeamId, reason, createdAt }) => ({
        id: _id, kind, resourceCode, amount,
        direction: kind === "trade_reserve" ? "reserve" :
          kind === "trade_release" ? "release" :
          toTeamId === team._id ? "in" : "out",
        reason, createdAt,
      }));
    return { team: team.name, resources: resources.filter(Boolean), tradeableResources, bonusKeys: keys.filter(Boolean), ledger };
  },
});


export const listTradeTargets = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return [];
    const team = await requireTeam(ctx, args.teamToken);
    return (await ctx.db.query("teams").collect())
      .filter((other) => other.active && other._id !== team._id)
      .map(({ _id, name }) => ({ teamId: _id, name }));
  },
});


type TradeLine = { resourceCode: string; amount: number };

function normalizeTradeLines(lines: TradeLine[], label: string): TradeLine[] {
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > 10) throw new Error(`${label}: укажите от 1 до 10 ресурсов`);
  const normalized = lines.map((line) => ({ resourceCode: line.resourceCode.trim().toUpperCase(), amount: line.amount }));
  const seen = new Set<string>();
  for (const line of normalized) {
    if (!/^[A-Z0-9_-]{2,24}$/.test(line.resourceCode)) throw new Error(`${label}: некорректный код ресурса`);
    positiveInteger(line.amount, `${label}: количество`);
    if (seen.has(line.resourceCode)) throw new Error(`${label}: ресурс указан несколько раз`);
    seen.add(line.resourceCode);
  }
  return normalized;
}

async function tradeBalance(ctx: any, teamId: any, code: string) {
  return await ctx.db.query("teamBalances").withIndex("by_team_resource",
    (q: any) => q.eq("teamId", teamId).eq("resourceCode", code)).unique();
}

async function tradeChange(ctx: any, teamId: any, code: string, delta: number, now: number) {
  const balance = await tradeBalance(ctx, teamId, code);
  if (balance) validStoredBalance(balance.amount, "торговой операции");
  const next = (balance?.amount ?? 0) + delta;
  if (!Number.isSafeInteger(next) || next < 0) throw new Error("Недостаточно ресурса или превышен диапазон баланса");
  if (balance) await ctx.db.patch(balance._id, { amount: next, updatedAt: now });
  else if (delta > 0) await ctx.db.insert("teamBalances", { teamId, resourceCode: code, amount: next, updatedAt: now });
  return next;
}

async function assertTradeable(ctx: any, code: string) {
  const resource = await ctx.db.query("resourceTypes").withIndex("by_code",
    (q: any) => q.eq("code", code)).unique();
  if (!resource || !resource.active || !resource.transferable) throw new Error(`Ресурс ${code} нельзя использовать в торговле`);
}


async function releaseTradeEscrow(ctx: any, offer: any, escrow: any[], now: number, reason: string) {
  for (const item of escrow) {
    if (item.assetType !== "resource" || !item.resourceCode || item.amount === undefined) {
      throw new Error("Резерв сделки повреждён; обратитесь к организатору");
    }
    await tradeChange(ctx, offer.fromTeamId, item.resourceCode, item.amount, now);
    await ctx.db.insert("economyLedger", {
      kind: "trade_release", resourceCode: item.resourceCode, amount: item.amount,
      toTeamId: offer.fromTeamId, actor: "system", reason,
      idempotencyKey: `${offer._id}:release:${item.resourceCode}`, createdAt: now,
    });
    await ctx.db.delete(item._id);
  }
}

function validateResourceEscrow(offer: any, escrow: any[]) {
  if (escrow.length !== offer.offeredResources.length) {
    throw new Error("Резерв сделки повреждён; обратитесь к организатору");
  }
  const byCode = new Map<string, any>();
  for (const item of escrow) {
    if (item.assetType !== "resource" || item.teamId !== offer.fromTeamId ||
        !item.resourceCode || !Number.isSafeInteger(item.amount) || item.amount <= 0 ||
        byCode.has(item.resourceCode)) {
      throw new Error("Резерв сделки повреждён; обратитесь к организатору");
    }
    byCode.set(item.resourceCode, item);
  }
  for (const line of offer.offeredResources) {
    const item = byCode.get(line.resourceCode);
    if (!item || item.amount !== line.amount) {
      throw new Error("Резерв сделки повреждён; обратитесь к организатору");
    }
  }
  return escrow;
}

export const createTradeOffer = mutation({
  args: {
    teamToken: v.string(), recipientTeamId: v.id("teams"),
    offeredResources: v.array(v.object({ resourceCode: v.string(), amount: v.number() })),
    requestedResources: v.array(v.object({ resourceCode: v.string(), amount: v.number() })),
    expiresAt: v.number(), idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    await enforceGps(ctx,args.teamToken);
    const sender = await requireTeam(ctx, args.teamToken);
    const offered = normalizeTradeLines(args.offeredResources, "Предлагаемая сторона");
    const requested = normalizeTradeLines(args.requestedResources, "Запрашиваемая сторона");
    const key = args.idempotencyKey.trim(), now = Date.now();
    if (key.length < 8 || key.length > 120) throw new Error("Некорректный ключ операции");
    const duplicate = await ctx.db.query("tradeOffers").withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    const ledgerCollision = await ctx.db.query("economyLedger")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    if (ledgerCollision) throw new Error("Ключ идемпотентности уже использован для другой операции");
    if (duplicate) {
      const sameLines = (stored: TradeLine[], incoming: TradeLine[]) =>
        stored.length === incoming.length && stored.every((line, index) =>
          line.resourceCode === incoming[index].resourceCode && line.amount === incoming[index].amount);
      const same = duplicate.fromTeamId === sender._id && duplicate.toTeamId === args.recipientTeamId &&
        sameLines(duplicate.offeredResources, offered) && sameLines(duplicate.requestedResources, requested);
      if (!same) throw new Error("Ключ идемпотентности уже использован для другой сделки");
      // Expiry is mutable metadata; a retry of the same payload returns its original outcome.
      return { ok: true, duplicate: true, offerId: duplicate._id, status: duplicate.status };
    }
    if (sender._id === args.recipientTeamId) throw new Error("Нельзя предложить сделку своей команде");
    const recipient = await ctx.db.get(args.recipientTeamId);
    if (!recipient || !recipient.active) throw new Error("Команда-получатель недоступна");
    if (!Number.isSafeInteger(args.expiresAt) || args.expiresAt <= now) throw new Error("Срок действия предложения должен быть в будущем");
    if (args.expiresAt > now + 15 * 60_000) throw new Error("Срок действия предложения не может превышать 15 минут");
    const game=await requireLiveGame(ctx);
    if(game.finishEndsAt&&args.expiresAt>game.endsAt-120_000)throw Error("Сделка должна завершиться за 2 минуты до конца основного уровня");
    for (const line of [...offered, ...requested]) await assertTradeable(ctx, line.resourceCode);
    for (const line of offered) {
      const balance = await tradeBalance(ctx, sender._id, line.resourceCode);
      if (!balance) throw new Error(`Недостаточно ресурса ${line.resourceCode}`);
      validStoredBalance(balance.amount, "отправителя");
      if (balance.amount < line.amount) throw new Error(`Недостаточно ресурса ${line.resourceCode}`);
    }
    // Reserve all offered resources atomically before exposing the offer.
    for (const line of offered) await tradeChange(ctx, sender._id, line.resourceCode, -line.amount, now);
    const offerId = await ctx.db.insert("tradeOffers", {
      fromTeamId: sender._id, toTeamId: recipient._id, offeredResources: offered, requestedResources: requested,
      offeredLootIds: [], requestedLootIds: [], status: "pending", expiresAt: args.expiresAt, idempotencyKey: key, createdAt: now,
    });
    for (const line of offered) await ctx.db.insert("tradeEscrow", {
      offerId, teamId: sender._id, assetType: "resource", resourceCode: line.resourceCode, amount: line.amount, createdAt: now,
    });
    for (const line of offered) await ctx.db.insert("economyLedger", {
      kind: "trade_reserve", resourceCode: line.resourceCode, amount: line.amount,
      fromTeamId: sender._id, actor: sender.name,
      reason: "Резервирование ресурса для торгового предложения",
      idempotencyKey: `${offerId}:reserve:${line.resourceCode}`, createdAt: now,
    });
    // The scheduled internal mutation releases escrow even if neither team opens the offer.
    await ctx.scheduler.runAt(args.expiresAt, internal.economy.expireTradeOffer, { offerId });
    await ctx.db.insert("actionLog", { teamId: sender._id, action: "trade_offer_created",
      detail: `Создано торговое предложение команде ${recipient.name}`, createdAt: now });
    return { ok: true, duplicate: false, offerId, status: "pending" as const };
  },
});

export const listMyTradeOffers = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return {incoming:[],outgoing:[]};
    const team = await requireTeam(ctx, args.teamToken);
    const [incoming, outgoing] = await Promise.all([
      ctx.db.query("tradeOffers").withIndex("by_recipient_status", (q) => q.eq("toTeamId", team._id).eq("status", "pending")).collect(),
      ctx.db.query("tradeOffers").withIndex("by_sender", (q) => q.eq("fromTeamId", team._id)).order("desc").take(50),
    ]);
    return { incoming: incoming.filter((offer) => offer.expiresAt > Date.now()), outgoing };
  },
});

export const respondToTradeOffer = mutation({
  args: { teamToken: v.string(), offerId: v.id("tradeOffers"), decision: v.union(v.literal("accept"), v.literal("reject")) },
  handler: async (ctx, args) => {
    await enforceGps(ctx,args.teamToken);
    const team = await requireTeam(ctx, args.teamToken);
    const offer = await ctx.db.get(args.offerId);
    if (!offer) throw new Error("Предложение не найдено");
    if (offer.toTeamId !== team._id) throw new Error("Предложение адресовано другой команде");
    if (offer.status !== "pending") {
      if ((offer.status === "accepted" && args.decision === "accept") || (offer.status === "rejected" && args.decision === "reject"))
        return { ok: true, duplicate: true, status: offer.status };
      throw new Error("Предложение уже обработано");
    }
    const now = Date.now();
    const escrow = validateResourceEscrow(offer, await ctx.db.query("tradeEscrow")
      .withIndex("by_offer", (q) => q.eq("offerId", offer._id)).collect());
    const releaseEscrow = async () => releaseTradeEscrow(
      ctx, offer, escrow, now, "Возврат резерва отклонённой или истёкшей сделки",
    );
    if (offer.expiresAt <= now) {
      await releaseEscrow();
      await ctx.db.patch(offer._id, { status: "expired", completedAt: now });
      return { ok: false, expired: true, status: "expired" as const };
    }
    if (args.decision === "reject") {
      await releaseEscrow();
      await ctx.db.patch(offer._id, { status: "rejected", completedAt: now });
      await ctx.db.insert("actionLog", { teamId: team._id, action: "trade_offer_rejected", detail: "Торговое предложение отклонено", createdAt: now });
      return { ok: true, duplicate: false, status: "rejected" as const };
    }
    const game=await requireLiveGame(ctx);
    const cutoff=finalMarketCutoff(game);
    if(cutoff!==null&&now>=cutoff)throw new Error("Сделки закрыты перед финишем");
    for (const line of offer.requestedResources) {
      const balance = await tradeBalance(ctx, team._id, line.resourceCode);
      if (!balance) throw new Error(`Недостаточно ресурса ${line.resourceCode}`);
      validStoredBalance(balance.amount, "получателя");
      if (balance.amount < line.amount) throw new Error(`Недостаточно ресурса ${line.resourceCode}`);
    }
    const resourceEscrow = escrow;
    // All changes occur in this mutation: the requested side and escrow are exchanged together.
    for (const line of offer.requestedResources) {
      await tradeChange(ctx, team._id, line.resourceCode, -line.amount, now);
      await tradeChange(ctx, offer.fromTeamId, line.resourceCode, line.amount, now);
    }
    for (const item of resourceEscrow) {
      await tradeChange(ctx, team._id, item.resourceCode as string, item.amount as number, now);
      await ctx.db.insert("economyLedger", {
        kind: "transfer", resourceCode: item.resourceCode as string, amount: item.amount as number,
        fromTeamId: offer.fromTeamId, toTeamId: team._id, actor: team.name,
        reason: "Принятая торговая сделка: передача из резерва",
        idempotencyKey: `${offer._id}:offered:${item.resourceCode}`, createdAt: now,
      });
      await ctx.db.delete(item._id);
    }
    for (const line of offer.requestedResources) {
      await ctx.db.insert("economyLedger", {
        kind: "transfer", resourceCode: line.resourceCode, amount: line.amount,
        fromTeamId: team._id, toTeamId: offer.fromTeamId, actor: team.name,
        reason: "Принятая торговая сделка: встречная передача",
        idempotencyKey: `${offer._id}:requested:${line.resourceCode}`, createdAt: now,
      });
    }
    await ctx.db.patch(offer._id, { status: "accepted", completedAt: now });
    await ctx.db.insert("actionLog", { teamId: team._id, action: "trade_offer_accepted",
      detail: "Торговое предложение принято; ресурсы обменены атомарно", createdAt: now });
    await ctx.db.insert("actionLog", { teamId: offer.fromTeamId, action: "trade_offer_completed",
      detail: "Ваша торговая сделка подтверждена", createdAt: now });
    return { ok: true, duplicate: false, status: "accepted" as const };
  },
});

export const expireTradeOffer = internalMutation({
  args: { offerId: v.id("tradeOffers") },
  handler: async (ctx, args) => {
    const offer = await ctx.db.get(args.offerId);
    if (!offer || offer.status !== "pending") return { ok: true, duplicate: true };
    const now = Date.now();
    // Protect against an early scheduler invocation or clock skew.
    if (offer.expiresAt > now) {
      await ctx.scheduler.runAt(offer.expiresAt, internal.economy.expireTradeOffer, { offerId: offer._id });
      return { ok: true, rescheduled: true };
    }
    const escrow = validateResourceEscrow(offer, await ctx.db.query("tradeEscrow")
      .withIndex("by_offer", (q) => q.eq("offerId", offer._id)).collect());
    await releaseTradeEscrow(ctx, offer, escrow, now, "Возврат резерва по истечении срока сделки");
    await ctx.db.patch(offer._id, { status: "expired", completedAt: now });
    await ctx.db.insert("actionLog", {
      teamId: offer.fromTeamId,
      action: "trade_offer_expired",
      detail: "Срок торгового предложения истёк; резерв возвращён инициатору",
      createdAt: now,
    });
    return { ok: true, expired: true };
  },
});

export const cancelTradeOffer = mutation({
  args: { teamToken: v.string(), offerId: v.id("tradeOffers") },
  handler: async (ctx, args) => {
    await enforceGps(ctx,args.teamToken);
    const team = await requireTeam(ctx, args.teamToken);
    const offer = await ctx.db.get(args.offerId);
    if (!offer || offer.fromTeamId !== team._id) throw new Error("Предложение не найдено");
    if (offer.status !== "pending") return { ok: true, duplicate: true, status: offer.status };
    const now = Date.now();
    const escrow = validateResourceEscrow(offer, await ctx.db.query("tradeEscrow")
      .withIndex("by_offer", (q) => q.eq("offerId", offer._id)).collect());
    await releaseTradeEscrow(ctx, offer, escrow, now, "Возврат резерва по отмене сделки");
    const status = offer.expiresAt <= now ? "expired" as const : "cancelled" as const;
    await ctx.db.patch(offer._id, { status, completedAt: now });
    return { ok: true, duplicate: false, status };
  },
});

export const transferResource = mutation({
  args: {
    teamToken: v.string(), recipientTeamId: v.id("teams"),
    resourceCode: v.string(), amount: v.number(), idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    await enforceGps(ctx,args.teamToken);
    const sender = await requireTeam(ctx, args.teamToken);
    positiveInteger(args.amount, "Количество");
    if (sender._id === args.recipientTeamId) throw new Error("Нельзя переводить ресурс своей команде");
    const resourceCode = args.resourceCode.trim().toUpperCase();
    const idempotencyKey = args.idempotencyKey.trim();
    if (idempotencyKey.length < 8 || idempotencyKey.length > 120) throw new Error("Некорректный ключ операции");
    const duplicate = await ctx.db.query("economyLedger")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", idempotencyKey)).unique();
    const tradeCollision = await ctx.db.query("tradeOffers")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", idempotencyKey)).unique();
    if (tradeCollision) throw new Error("Ключ идемпотентности уже использован для другой операции");
    if (duplicate) {
      if (duplicate.kind !== "transfer" || duplicate.resourceCode !== resourceCode ||
          duplicate.amount !== args.amount || duplicate.fromTeamId !== sender._id ||
          duplicate.toTeamId !== args.recipientTeamId) {
        throw new Error("Ключ идемпотентности уже использован для другой операции");
      }
      return { ok: true, duplicate: true };
    }
    await requireLiveGame(ctx);
    const [recipient, resource] = await Promise.all([
      ctx.db.get(args.recipientTeamId),
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", resourceCode)).unique(),
    ]);
    if (!recipient || !recipient.active) throw new Error("Команда-получатель недоступна");
    if (!resource || !resource.active || !resource.transferable) throw new Error("Этот ресурс нельзя передавать");
    const senderBalance = await ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", sender._id).eq("resourceCode", resourceCode)).unique();
    if (!senderBalance) throw new Error("Недостаточно ресурса для перевода");
    validStoredBalance(senderBalance.amount, "отправителя");
    if (senderBalance.amount < args.amount) throw new Error("Недостаточно ресурса для перевода");
    const recipientBalance = await ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", recipient._id).eq("resourceCode", resourceCode)).unique();
    if (recipientBalance) validStoredBalance(recipientBalance.amount, "получателя");
    const nextRecipientAmount = (recipientBalance?.amount ?? 0) + args.amount;
    if (!Number.isSafeInteger(nextRecipientAmount)) throw new Error("Превышен допустимый диапазон баланса получателя");
    const now = Date.now();
    await ctx.db.patch(senderBalance._id, { amount: senderBalance.amount - args.amount, updatedAt: now });
    if (recipientBalance) {
      await ctx.db.patch(recipientBalance._id, { amount: recipientBalance.amount + args.amount, updatedAt: now });
    } else {
      await ctx.db.insert("teamBalances", {
        teamId: recipient._id, resourceCode, amount: args.amount, updatedAt: now,
      });
    }
    await ctx.db.insert("economyLedger", {
      kind: "transfer", resourceCode, amount: args.amount,
      fromTeamId: sender._id, toTeamId: recipient._id,
      actor: sender.name, reason: "Добровольная передача между командами",
      idempotencyKey, createdAt: now,
    });
    await ctx.db.insert("actionLog", {
      teamId: sender._id, action: "economy_transfer",
      detail: `${sender.name} передала ${args.amount} ${resourceCode} команде ${recipient.name}`,
      createdAt: now,
    });
    return { ok: true, duplicate: false };
  },
});

export const createResourceType = internalMutation({
  args: {
    code: v.string(), name: v.string(), unit: v.string(),
    transferable: v.boolean(), bankable: v.boolean(), convertible: v.boolean(),
  },
  handler: async (ctx, args) => {

    const code = args.code.trim().toUpperCase();
    const name = args.name.trim();
    const unit = args.unit.trim();
    if (!/^[A-Z0-9_-]{2,24}$/.test(code) || name.length < 2 || unit.length < 1) {
      throw new Error("Проверьте код, название и единицу ресурса");
    }
    const existing = await ctx.db.query("resourceTypes")
      .withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (existing) throw new Error("Такой ресурс уже существует");
    return await ctx.db.insert("resourceTypes", {
      code, name, unit, transferable: args.transferable, bankable: args.bankable,
      convertible: args.convertible, active: true,
    });
  },
});

export const grantResource = internalMutation({
  args: {
    teamId: v.id("teams"), resourceCode: v.string(),
    amount: v.number(), reason: v.string(), idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {

    positiveInteger(args.amount, "Количество");
    const resourceCode = args.resourceCode.trim().toUpperCase();
    const reason = args.reason.trim();
    const key = args.idempotencyKey.trim();
    if (reason.length < 3 || reason.length > 300 || key.length < 8 || key.length > 120) {
      throw new Error("Укажите основание и уникальный ключ операции");
    }
    const duplicate = await ctx.db.query("economyLedger")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    const tradeCollision = await ctx.db.query("tradeOffers")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    if (tradeCollision) throw new Error("Ключ идемпотентности уже использован для другой операции");
    if (duplicate) {
      if (duplicate.kind !== "reward" || duplicate.resourceCode !== resourceCode ||
          duplicate.amount !== args.amount || duplicate.toTeamId !== args.teamId ||
          duplicate.reason !== reason) {
        throw new Error("Ключ идемпотентности уже использован для другой операции");
      }
      return { ok: true, duplicate: true };
    }
    const [team, resource] = await Promise.all([
      ctx.db.get(args.teamId),
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", resourceCode)).unique(),
    ]);
    if (!team || !team.active) throw new Error("Активная команда не найдена");
    if (!resource || !resource.active) throw new Error("Активный ресурс не найден");
    const balance = await ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", team._id).eq("resourceCode", resourceCode)).unique();
    if (balance) validStoredBalance(balance.amount, "команды");
    const nextAmount = (balance?.amount ?? 0) + args.amount;
    if (!Number.isSafeInteger(nextAmount)) throw new Error("Превышен допустимый диапазон баланса");
    const now = Date.now();
    if (balance) await ctx.db.patch(balance._id, { amount: nextAmount, updatedAt: now });
    else await ctx.db.insert("teamBalances", { teamId: team._id, resourceCode, amount: nextAmount, updatedAt: now });
    await ctx.db.insert("economyLedger", {
      kind: "reward", resourceCode, amount: args.amount, toTeamId: team._id,
      actor: "admin", reason, idempotencyKey: key, createdAt: now,
    });
    await ctx.db.insert("actionLog", {
      teamId: team._id, action: "economy_reward",
      detail: `Начислено ${args.amount} ${resourceCode}: ${reason}`, createdAt: now,
    });
    return { ok: true, duplicate: false, balance: nextAmount };
  },
});

export const createBonusKey = internalMutation({
  args: {
    code: v.string(), title: v.string(),
    description: v.string(), effectCode: v.string(), maxAwards: v.optional(v.number()),
  },
  handler: async (ctx, args) => {

    const code = args.code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,24}$/.test(code) || args.title.trim().length < 2 ||
        args.description.trim().length < 2 || args.effectCode.trim().length < 2) {
      throw new Error("Проверьте код, название, описание и код эффекта");
    }
    if (args.maxAwards !== undefined && (!Number.isSafeInteger(args.maxAwards) || args.maxAwards < 1)) {
      throw new Error("Лимит выдач должен быть положительным целым числом");
    }
    const existing = await ctx.db.query("bonusKeys")
      .withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (existing) throw new Error("Бонусный ключ с таким кодом уже существует");
    return await ctx.db.insert("bonusKeys", {
      code, title: args.title.trim(), description: args.description.trim(),
      effectCode: args.effectCode.trim(), active: true, maxAwards: args.maxAwards,
    });
  },
});

export const awardBonusKey = internalMutation({
  args: {
    teamId: v.id("teams"), keyCode: v.string(),
    sourceEventId: v.string(),
  },
  handler: async (ctx, args) => {

    const sourceEventId = args.sourceEventId.trim();
    if (sourceEventId.length < 8 || sourceEventId.length > 160) throw new Error("Некорректный ID исходного события");
    const duplicateEvent = await ctx.db.query("teamBonusKeys")
      .withIndex("by_source_event", (q) => q.eq("sourceEventId", sourceEventId)).unique();
    if (duplicateEvent) {
      const existingKey = await ctx.db.get(duplicateEvent.bonusKeyId);
      if (duplicateEvent.teamId !== args.teamId || existingKey?.code !== args.keyCode.trim().toUpperCase()) {
        throw new Error("ID события уже использован для другой выдачи бонусного ключа");
      }
      return { ok: true, duplicate: true };
    }
    const [team, key] = await Promise.all([
      ctx.db.get(args.teamId),
      ctx.db.query("bonusKeys").withIndex("by_code", (q) => q.eq("code", args.keyCode.trim().toUpperCase())).unique(),
    ]);
    if (!team || !team.active) throw new Error("Активная команда не найдена");
    if (!key || !key.active) throw new Error("Активный бонусный ключ не найден");
    const prior = await ctx.db.query("teamBonusKeys")
      .withIndex("by_team_key", (q) => q.eq("teamId", team._id).eq("bonusKeyId", key._id)).unique();
    if (prior) throw new Error("Эта команда уже получила данный бонусный ключ");
    if (key.maxAwards !== undefined) {
      const issued = await ctx.db.query("teamBonusKeys")
        .withIndex("by_bonus_key", (q) => q.eq("bonusKeyId", key._id)).collect();
      if (issued.length >= key.maxAwards) throw new Error("Лимит выдачи этого бонусного ключа исчерпан");
    }
    const now = Date.now();
    await ctx.db.insert("teamBonusKeys", {
      teamId: team._id, bonusKeyId: key._id, sourceEventId, acquiredAt: now,
    });
    await ctx.db.insert("actionLog", {
      teamId: team._id, action: "bonus_key_awarded",
      detail: `Получен бонусный ключ ${key.code}`, createdAt: now,
    });
    return { ok: true, duplicate: false, key: key.code };
  },
});


// One-way bank exchange: primary resource -> special resource (Influence).
export const bankOverview = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return {rates:[],balances:[]};
    const team = await requireTeam(ctx, args.teamToken);
    const rates = await ctx.db.query("bankRates").collect();
    const activeRates = rates.filter((rate) => rate.active && rate.effectiveFrom <= Date.now() &&
      (rate.effectiveTo === undefined || rate.effectiveTo > Date.now()));
    const balances = await ctx.db.query("teamBalances")
      .withIndex("by_team", (q) => q.eq("teamId", team._id)).collect();
    return {
      rates: activeRates.map(({ version, fromResource, toResource, rateNumerator, rateDenominator, feeBasisPoints }) => ({
        version, fromResource, toResource, rateNumerator, rateDenominator, feeBasisPoints,
      })),
      balances: balances.map(({ resourceCode, amount }) => ({ resourceCode, amount })),
    };
  },
});

export const exchangeAtBank = mutation({
  args: {
    teamToken: v.string(),
    rateVersion: v.number(),
    amountIn: v.number(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    await enforceGps(ctx,args.teamToken);
    const team = await requireTeam(ctx, args.teamToken);
    positiveInteger(args.amountIn, "Количество для обмена");
    const key = args.idempotencyKey.trim();
    if (key.length < 8 || key.length > 120) throw new Error("Некорректный ключ операции");
    const prior = await ctx.db.query("bankOperations")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    const ledgerPrior = await ctx.db.query("economyLedger")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    const tradePrior = await ctx.db.query("tradeOffers")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    if (tradePrior) throw new Error("Ключ идемпотентности уже использован для другой операции");
    if (prior) {
      if (prior.teamId !== team._id || prior.kind !== "exchange" ||
          prior.amountIn !== args.amountIn || prior.rateVersion !== args.rateVersion) {
        throw new Error("Ключ идемпотентности уже использован для другой операции");
      }
      return { ok: true, duplicate: true, amountOut: prior.amountOut, rateVersion: prior.rateVersion };
    }
    await requireLiveGame(ctx);
    if (ledgerPrior) throw new Error("Ключ идемпотентности уже использован для другой операции");
    await requireLiveGame(ctx);
    const rate = await ctx.db.query("bankRates")
      .withIndex("by_version", (q) => q.eq("version", args.rateVersion)).unique();
    if (!rate || !rate.active || rate.effectiveFrom > Date.now() ||
        (rate.effectiveTo !== undefined && rate.effectiveTo <= Date.now())) {
      throw new Error("Курс банка не действует");
    }
    const [fromResource, toResource] = await Promise.all([
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", rate.fromResource)).unique(),
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", rate.toResource)).unique(),
    ]);
    if (!fromResource || !fromResource.active || fromResource.role !== "primary" || !fromResource.bankable ||
        !toResource || !toResource.active || toResource.role !== "special") {
      throw new Error("Курс должен обменивать активный основной ресурс на активный специальный ресурс");
    }
    if (rate.feeBasisPoints !== 0) throw new Error("Комиссия банка в первой версии должна быть равна нулю");
    if (!Number.isSafeInteger(rate.rateNumerator) || rate.rateNumerator <= 0 ||
        !Number.isSafeInteger(rate.rateDenominator) || rate.rateDenominator <= 0) {
      throw new Error("Некорректный курс банка");
    }
    const numerator = args.amountIn * rate.rateNumerator;
    if (!Number.isSafeInteger(numerator) || numerator % rate.rateDenominator !== 0) {
      throw new Error("По этому курсу сумма не конвертируется в целое количество; выберите другую сумму");
    }
    const amountOut = numerator / rate.rateDenominator;
    positiveInteger(amountOut, "Количество получаемого ресурса");

    const source = await ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", team._id).eq("resourceCode", rate.fromResource)).unique();
    if (!source) throw new Error("Недостаточно основного ресурса для обмена");
    validStoredBalance(source.amount, "перед обменом");
    if (source.amount < args.amountIn) throw new Error("Недостаточно основного ресурса для обмена");
    const target = await ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", team._id).eq("resourceCode", rate.toResource)).unique();
    if (target) validStoredBalance(target.amount, "специального ресурса");
    const nextTarget = (target?.amount ?? 0) + amountOut;
    if (!Number.isSafeInteger(nextTarget)) throw new Error("Превышен допустимый диапазон специального ресурса");

    const now = Date.now();
    await ctx.db.patch(source._id, { amount: source.amount - args.amountIn, updatedAt: now });
    if (target) await ctx.db.patch(target._id, { amount: nextTarget, updatedAt: now });
    else await ctx.db.insert("teamBalances", {
      teamId: team._id, resourceCode: rate.toResource, amount: amountOut, updatedAt: now,
    });
    await ctx.db.insert("bankOperations", {
      teamId: team._id, kind: "exchange", fromResource: rate.fromResource, toResource: rate.toResource,
      amountIn: args.amountIn, amountOut, rateVersion: rate.version, idempotencyKey: key, createdAt: now,
    });
    await ctx.db.insert("economyLedger", {
      kind: "exchange", resourceCode: rate.fromResource, amount: args.amountIn,
      fromTeamId: team._id, actor: team.name,
      reason: `Обмен в банке: ${rate.fromResource} → ${rate.toResource}; получено ${amountOut}; курс v${rate.version}`,
      idempotencyKey: key, createdAt: now,
      metadata: JSON.stringify({ toResource: rate.toResource, amountOut, rateVersion: rate.version }),
    });
    await ctx.db.insert("economyLedger", {
      kind: "exchange", resourceCode: rate.toResource, amount: amountOut,
      toTeamId: team._id, actor: "bank",
      reason: `Зачисление по обмену: ${rate.fromResource} → ${rate.toResource}; списано ${args.amountIn}; курс v${rate.version}`,
      idempotencyKey: `${key}:credit`, createdAt: now,
      metadata: JSON.stringify({ fromResource: rate.fromResource, amountIn: args.amountIn, rateVersion: rate.version }),
    });
    await ctx.db.insert("actionLog", {
      teamId: team._id, action: "bank_exchange",
      detail: `Обменено ${args.amountIn} ${rate.fromResource} на ${amountOut} ${rate.toResource} по курсу v${rate.version}`,
      createdAt: now,
    });
    return { ok: true, duplicate: false, amountOut, rateVersion: rate.version };
  },
});

export const listStoreCatalog = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return [];
    const team = await requireTeam(ctx, args.teamToken);
    const items = (await ctx.db.query("storeCatalog").withIndex("by_active", (q) => q.eq("active", true)).collect())
      .sort((a, b) => a.title.localeCompare(b.title));
    return await Promise.all(items.map(async (item) => {
      const [price, reward, purchases] = await Promise.all([
        ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", item.priceResourceCode)).unique(),
        ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", item.rewardResourceCode)).unique(),
        ctx.db.query("storePurchases").withIndex("by_team_item", (q) => q.eq("teamId", team._id).eq("catalogItemId", item._id)).collect(),
      ]);
      const remaining = item.stockLimit === undefined ? null : Math.max(0, item.stockLimit - item.stockSold);
      return {
        id: item._id, code: item.code, title: item.title, description: item.description,
        price: { code: item.priceResourceCode, name: price?.name ?? item.priceResourceCode, amount: item.priceAmount },
        reward: { code: item.rewardResourceCode, name: reward?.name ?? item.rewardResourceCode, amount: item.rewardAmount },
        remaining, purchasedByTeam: purchases.length,
        available: item.active && (item.stockLimit === undefined || item.stockSold < item.stockLimit) &&
          (item.perTeamLimit === undefined || purchases.length < item.perTeamLimit),
      };
    }));
  },
});

export const purchaseStoreItem = mutation({
  args: { teamToken: v.string(), catalogItemId: v.id("storeCatalog"), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    await enforceGps(ctx,args.teamToken);
    const team = await requireTeam(ctx, args.teamToken);
    const key = args.idempotencyKey.trim();
    if (key.length < 8 || key.length > 120) throw new Error("Некорректный ключ покупки");
    const prior = await ctx.db.query("storePurchases")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key)).unique();
    if (prior) {
      if (prior.teamId !== team._id || prior.catalogItemId !== args.catalogItemId) {
        throw new Error("Ключ идемпотентности уже использован для другой покупки");
      }
      return { ok: true, duplicate: true, purchaseId: prior._id, rewardAmount: prior.rewardAmount };
    }
    await requireLiveGame(ctx);
    const item = await ctx.db.get(args.catalogItemId);
    if (!item || !item.active) throw new Error("Товар отсутствует или снят с продажи");
    // Catalog rows are normally created by the admin mutation, but validate persisted values
    // again at the point of sale so corrupted or manually edited data cannot mutate balances.
    if (item.priceResourceCode === item.rewardResourceCode ||
        !Number.isSafeInteger(item.priceAmount) || item.priceAmount <= 0 ||
        !Number.isSafeInteger(item.rewardAmount) || item.rewardAmount <= 0 ||
        !Number.isSafeInteger(item.stockSold) || item.stockSold < 0 ||
        (item.stockLimit !== undefined && (!Number.isSafeInteger(item.stockLimit) || item.stockLimit <= 0)) ||
        (item.perTeamLimit !== undefined && (!Number.isSafeInteger(item.perTeamLimit) || item.perTeamLimit <= 0))) {
      throw new Error("Данные товара повреждены; обратитесь к организатору");
    }
    if (item.stockLimit !== undefined && item.stockSold >= item.stockLimit) throw new Error("Товар закончился");
    const priorTeamPurchases = await ctx.db.query("storePurchases")
      .withIndex("by_team_item", (q) => q.eq("teamId", team._id).eq("catalogItemId", item._id)).collect();
    if (item.perTeamLimit !== undefined && priorTeamPurchases.length >= item.perTeamLimit) {
      throw new Error("Командный лимит покупок исчерпан");
    }
    const [priceResource, rewardResource] = await Promise.all([
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", item.priceResourceCode)).unique(),
      ctx.db.query("resourceTypes").withIndex("by_code", (q) => q.eq("code", item.rewardResourceCode)).unique(),
    ]);
    if (!priceResource?.active || !rewardResource?.active) throw new Error("Ресурс покупки или награды недоступен");
    const priceBalance = await ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", team._id).eq("resourceCode", item.priceResourceCode)).unique();
    if (!priceBalance || priceBalance.amount < item.priceAmount) throw new Error("Недостаточно средств для покупки");
    validStoredBalance(priceBalance.amount, "покупателя");
    const rewardBalance = await ctx.db.query("teamBalances")
      .withIndex("by_team_resource", (q) => q.eq("teamId", team._id).eq("resourceCode", item.rewardResourceCode)).unique();
    if (rewardBalance) validStoredBalance(rewardBalance.amount, "награды");
    const nextReward = (rewardBalance?.amount ?? 0) + item.rewardAmount;
    if (!Number.isSafeInteger(nextReward)) throw new Error("Превышен допустимый диапазон баланса награды");
    const now = Date.now();
    await ctx.db.patch(priceBalance._id, { amount: priceBalance.amount - item.priceAmount, updatedAt: now });
    if (rewardBalance) await ctx.db.patch(rewardBalance._id, { amount: nextReward, updatedAt: now });
    else await ctx.db.insert("teamBalances", { teamId: team._id, resourceCode: item.rewardResourceCode, amount: nextReward, updatedAt: now });
    await ctx.db.patch(item._id, { stockSold: item.stockSold + 1 });
    const purchaseId = await ctx.db.insert("storePurchases", {
      teamId: team._id, catalogItemId: item._id, idempotencyKey: key,
      priceResourceCode: item.priceResourceCode, priceAmount: item.priceAmount,
      rewardResourceCode: item.rewardResourceCode, rewardAmount: item.rewardAmount, purchasedAt: now,
    });
    await ctx.db.insert("economyLedger", {
      kind: "purchase", resourceCode: item.priceResourceCode, amount: item.priceAmount,
      fromTeamId: team._id, actor: team.name, reason: `Покупка: ${item.title}`,
      idempotencyKey: `${key}:debit`, createdAt: now, metadata: item.code,
    });
    await ctx.db.insert("economyLedger", {
      kind: "purchase", resourceCode: item.rewardResourceCode, amount: item.rewardAmount,
      toTeamId: team._id, actor: "store", reason: `Получено за покупку: ${item.title}`,
      idempotencyKey: `${key}:credit`, createdAt: now, metadata: item.code,
    });
    await ctx.db.insert("actionLog", {
      teamId: team._id, action: "store_purchase",
      detail: `${team.name} купила «${item.title}» за ${item.priceAmount} ${item.priceResourceCode}`,
      createdAt: now,
    });
    return { ok: true, duplicate: false, purchaseId, rewardAmount: item.rewardAmount };
  },
});


export const listMyStorePurchases = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return [];
    const team = await requireTeam(ctx, args.teamToken);
    const purchases = await ctx.db.query("storePurchases")
      .withIndex("by_team", (q) => q.eq("teamId", team._id)).collect();
    return await Promise.all(purchases.sort((a,b)=>b.purchasedAt-a.purchasedAt).map(async (purchase) => {
      const item = await ctx.db.get(purchase.catalogItemId);
      return {
        id: purchase._id, title: item?.title ?? "Товар каталога",
        priceResourceCode: purchase.priceResourceCode, priceAmount: purchase.priceAmount,
        rewardResourceCode: purchase.rewardResourceCode, rewardAmount: purchase.rewardAmount,
        purchasedAt: purchase.purchasedAt,
      };
    }));
  },
});


export const listAuctions = query({
  args: { teamToken: v.string() },
  handler: async (ctx,args) => {
    if(!await gpsAllowed(ctx,args.teamToken))return [];
    const team = await requireTeam(ctx,args.teamToken);
    const rows = await ctx.db.query("auctions").collect();
    return await Promise.all(rows.sort((a,b)=>(a.status==="open"?0:1)-(b.status==="open"?0:1)||b.createdAt-a.createdAt).map(async (auction)=>{
      const seller = await ctx.db.get(auction.sellerTeamId);
      const bidder = auction.highestBidderId ? await ctx.db.get(auction.highestBidderId) : null;
      const allBids = await ctx.db.query("auctionBids").withIndex("by_auction",(q)=>q.eq("auctionId",auction._id)).collect();
      const myBids = allBids.filter((bid)=>bid.bidderTeamId===team._id);
      const recentBids = await Promise.all(allBids.sort((a,b)=>b.createdAt-a.createdAt).slice(0,20).map(async(bid)=>{
        const bidderTeam=await ctx.db.get(bid.bidderTeamId);
        return {
          id:bid._id, bidderName:bidderTeam?.name??"Команда", amount:bid.amount,
          status:bid.status, createdAt:bid.createdAt, isMine:bid.bidderTeamId===team._id,
        };
      }));
      return {
        id:auction._id, sellerTeamId:auction.sellerTeamId, sellerName:seller?.name??"Команда",
        lotResourceCode:auction.lotResourceCode, lotAmount:auction.lotAmount,
        bidResourceCode:auction.bidResourceCode, startingBid:auction.startingBid,
        minIncrement:auction.minIncrement, highestBidAmount:auction.highestBidAmount??null,
        highestBidderId:auction.highestBidderId??null, highestBidderName:bidder?.name??null,
        status:auction.status, endsAt:auction.endsAt, extensionCount:auction.extensionCount ?? 0, createdAt:auction.createdAt,
        isSeller:auction.sellerTeamId===team._id,
        myLeadingBid:auction.highestBidderId===team._id,
        myBidCount:myBids.length, myBids:myBids.sort((a,b)=>b.createdAt-a.createdAt).map((bid)=>({id:bid._id,amount:bid.amount,status:bid.status,createdAt:bid.createdAt})), recentBids,
      };
    }));
  },
});

export const createAuction = mutation({
  args: {
    teamToken:v.string(), lotResourceCode:v.string(), lotAmount:v.number(),
    bidResourceCode:v.string(), startingBid:v.number(), minIncrement:v.number(),
    endsAt:v.number(), idempotencyKey:v.string(),
  },
  handler:async(ctx,args)=>{
    await enforceGps(ctx,args.teamToken);
    const seller=await requireTeam(ctx,args.teamToken);
    const lotCode=args.lotResourceCode.trim().toUpperCase(), bidCode=args.bidResourceCode.trim().toUpperCase();
    positiveInteger(args.lotAmount,"Размер лота");
    positiveInteger(args.startingBid,"Начальная ставка");
    positiveInteger(args.minIncrement,"Минимальный шаг");
    const now=Date.now(), key=args.idempotencyKey.trim();
    if(key.length<8||key.length>120) throw new Error("Некорректный ключ аукциона");
    const prior=await ctx.db.query("auctions").withIndex("by_idempotency",(q)=>q.eq("idempotencyKey",key)).unique();
    if(prior){
      const same=prior.sellerTeamId===seller._id&&prior.lotResourceCode===lotCode&&prior.lotAmount===args.lotAmount&&
        prior.bidResourceCode===bidCode&&prior.startingBid===args.startingBid&&prior.minIncrement===args.minIncrement;
      if(!same) throw new Error("Ключ аукциона уже использован для другого лота");
      return {ok:true,duplicate:true,auctionId:prior._id};
    }
    const game=await requireLiveGame(ctx);
    if(!Number.isSafeInteger(args.endsAt)||args.endsAt<=now+5_000||args.endsAt>now+24*60*60_000||args.endsAt>game.endsAt-(game.finishEndsAt?120_000:0))
      throw new Error("Аукцион должен завершаться не ранее чем через 5 секунд, не позднее чем через 24 часа и до окончания игры");
    const [lotType,bidType]=await Promise.all([
      ctx.db.query("resourceTypes").withIndex("by_code",(q)=>q.eq("code",lotCode)).unique(),
      ctx.db.query("resourceTypes").withIndex("by_code",(q)=>q.eq("code",bidCode)).unique(),
    ]);
    if(!lotType?.active||!lotType.transferable||!bidType?.active||!bidType.transferable)
      throw new Error("Лот и валюта ставок должны быть активными передаваемыми ресурсами");
    const balance=await tradeBalance(ctx,seller._id,lotCode);
    if(!balance||balance.amount<args.lotAmount) throw new Error("Недостаточно ресурса для выставления лота");
    validStoredBalance(balance.amount,"продавца");
    await tradeChange(ctx,seller._id,lotCode,-args.lotAmount,now);
    const auctionId=await ctx.db.insert("auctions",{
      sellerTeamId:seller._id,lotResourceCode:lotCode,lotAmount:args.lotAmount,
      bidResourceCode:bidCode,startingBid:args.startingBid,minIncrement:args.minIncrement,
      status:"open",endsAt:args.endsAt,extensionCount:0,idempotencyKey:key,createdAt:now,
    });
    await ctx.db.insert("economyLedger",{
      kind:"trade_reserve",resourceCode:lotCode,amount:args.lotAmount,fromTeamId:seller._id,
      actor:seller.name,reason:"Резервирование лота для аукциона",
      idempotencyKey:`${auctionId}:lot-reserve`,createdAt:now,
    });
    await ctx.scheduler.runAt(args.endsAt,internal.economy.closeAuction,{auctionId});
    await ctx.db.insert("actionLog",{teamId:seller._id,action:"auction_created",detail:`Выставлен лот ${args.lotAmount} ${lotCode}`,createdAt:now});
    return {ok:true,duplicate:false,auctionId};
  },
});

export const placeAuctionBid = mutation({
  args:{teamToken:v.string(),auctionId:v.id("auctions"),amount:v.number(),idempotencyKey:v.string()},
  handler:async(ctx,args)=>{
    await enforceGps(ctx,args.teamToken);
    const bidder=await requireTeam(ctx,args.teamToken);
    positiveInteger(args.amount,"Ставка");
    const key=args.idempotencyKey.trim();
    if(key.length<8||key.length>120) throw new Error("Некорректный ключ ставки");
    // Idempotent retries must return the original result even after the auction has closed.
    const duplicate=await ctx.db.query("auctionBids").withIndex("by_idempotency",(q)=>q.eq("idempotencyKey",key)).unique();
    if(duplicate){
      if(duplicate.auctionId!==args.auctionId||duplicate.bidderTeamId!==bidder._id||duplicate.amount!==args.amount)
        throw new Error("Ключ ставки уже использован для другой операции");
      return {ok:true,duplicate:true,bidId:duplicate._id};
    }
    const game=await requireLiveGame(ctx);
    const auction=await ctx.db.get(args.auctionId);
    if(!auction||auction.status!=="open") throw new Error("Аукцион уже закрыт или не найден");
    if(auction.sellerTeamId===bidder._id) throw new Error("Продавец не может делать ставки на собственный лот");
    const now=Date.now();
    if(now>=auction.endsAt) throw new Error("Время торгов завершено");
    const minimum=auction.highestBidAmount===undefined?auction.startingBid:auction.highestBidAmount+auction.minIncrement;
    if(args.amount<minimum) throw new Error(`Минимальная следующая ставка: ${minimum}`);
    const type=await ctx.db.query("resourceTypes").withIndex("by_code",(q)=>q.eq("code",auction.bidResourceCode)).unique();
    if(!type?.active||!type.transferable) throw new Error("Ресурс ставок временно недоступен");
    const bidderBalance=await tradeBalance(ctx,bidder._id,auction.bidResourceCode);
    if(!bidderBalance||bidderBalance.amount<args.amount) throw new Error("Недостаточно средств для ставки");
    validStoredBalance(bidderBalance.amount,"участника торгов");
    await tradeChange(ctx,bidder._id,auction.bidResourceCode,-args.amount,now);
    if(auction.highestBidId&&auction.highestBidderId&&auction.highestBidAmount!==undefined){
      await tradeChange(ctx,auction.highestBidderId,auction.bidResourceCode,auction.highestBidAmount,now);
      await ctx.db.patch(auction.highestBidId,{status:"outbid"});
      await ctx.db.insert("economyLedger",{
        kind:"trade_release",resourceCode:auction.bidResourceCode,amount:auction.highestBidAmount,
        toTeamId:auction.highestBidderId,actor:"auction",reason:"Возврат ставки после перебивания",
        idempotencyKey:`${auction.highestBidId}:outbid-refund`,createdAt:now,
      });
    }
    const bidId=await ctx.db.insert("auctionBids",{
      auctionId:auction._id,bidderTeamId:bidder._id,amount:args.amount,status:"leading",
      idempotencyKey:key,createdAt:now,
    });
    const remainingMs=auction.endsAt-now;
    const extensionCount=auction.extensionCount??0;
    const extend=remainingMs<=30_000&&extensionCount<5&&(!game.finishEndsAt||now+60_000<=game.endsAt-120_000);
    const nextEndsAt=extend?now+60_000:auction.endsAt;
    await ctx.db.patch(auction._id,{
      highestBidAmount:args.amount,highestBidderId:bidder._id,highestBidId:bidId,
      ...(extend?{endsAt:nextEndsAt,extensionCount:extensionCount+1}:{}),
    });
    if(extend) await ctx.scheduler.runAt(nextEndsAt,internal.economy.closeAuction,{auctionId:auction._id});
    await ctx.db.insert("economyLedger",{
      kind:"trade_reserve",resourceCode:auction.bidResourceCode,amount:args.amount,fromTeamId:bidder._id,
      actor:bidder.name,reason:"Резервирование ставки на аукционе",
      idempotencyKey:`${bidId}:bid-reserve`,createdAt:now,
    });
    await ctx.db.insert("actionLog",{teamId:bidder._id,action:"auction_bid",detail:`Ставка ${args.amount} ${auction.bidResourceCode}`,createdAt:now});
    return {ok:true,duplicate:false,bidId,extended:extend,endsAt:nextEndsAt};
  },
});


export const cancelAuction = mutation({
  args:{teamToken:v.string(),auctionId:v.id("auctions")},
  handler:async(ctx,args)=>{
    await enforceGps(ctx,args.teamToken);
    const seller=await requireTeam(ctx,args.teamToken);
    const auction=await ctx.db.get(args.auctionId);
    if(!auction) throw new Error("Аукцион не найден");
    if(auction.sellerTeamId!==seller._id) throw new Error("Отменить лот может только продавец");
    if(auction.status!=="open") return {ok:true,duplicate:true,status:auction.status};
    const bids=await ctx.db.query("auctionBids").withIndex("by_auction",(q)=>q.eq("auctionId",auction._id)).collect();
    if(bids.length>0||auction.highestBidId) throw new Error("Нельзя отменить лот после первой ставки");
    const now=Date.now();
    await tradeChange(ctx,seller._id,auction.lotResourceCode,auction.lotAmount,now);
    await ctx.db.patch(auction._id,{status:"cancelled",closedAt:now});
    await ctx.db.insert("economyLedger",{
      kind:"trade_release",resourceCode:auction.lotResourceCode,amount:auction.lotAmount,
      toTeamId:seller._id,actor:seller.name,reason:"Возврат лота: продавец отменил аукцион до первой ставки",
      idempotencyKey:`${auction._id}:seller-cancel-lot`,createdAt:now,
    });
    await ctx.db.insert("actionLog",{teamId:seller._id,action:"auction_cancelled",detail:`Отменён лот ${auction._id} до первой ставки`,createdAt:now});
    return {ok:true,duplicate:false,status:"cancelled"};
  },
});

async function returnAuctionReserves(ctx:MutationCtx, auction:Doc<"auctions">, now:number, actor:"admin"|"system", reason:string) {
  const bids=await ctx.db.query("auctionBids").withIndex("by_auction",(q)=>q.eq("auctionId",auction._id)).collect();
  // Only the leading bid remains escrowed; outbid bids were already refunded.
  const leading=bids.filter((bid)=>bid.status==="leading");
  if(leading.length>1) throw new Error("Нарушена целостность ставок: найдено несколько активных резервов");
  if(auction.highestBidId){
    const current=await ctx.db.get(auction.highestBidId);
    if(!current||current.status!=="leading"||leading.length!==1||leading[0]._id!==current._id||
      current.bidderTeamId!==auction.highestBidderId||current.amount!==auction.highestBidAmount)
      throw new Error("Нарушена целостность ведущей ставки; отмена остановлена без изменения балансов");
  } else if(leading.length!==0||auction.highestBidderId!==undefined||auction.highestBidAmount!==undefined){
    throw new Error("Нарушена целостность ставок; отмена остановлена без изменения балансов");
  }
  await tradeChange(ctx,auction.sellerTeamId,auction.lotResourceCode,auction.lotAmount,now);
  await ctx.db.insert("economyLedger",{
    kind:"trade_release",resourceCode:auction.lotResourceCode,amount:auction.lotAmount,
    toTeamId:auction.sellerTeamId,actor:actor,reason:"Возврат лота: "+reason,
    idempotencyKey:`${auction._id}:${actor}-cancel-lot`,createdAt:now,
  });
  if(leading[0]){
    const bid=leading[0];
    await tradeChange(ctx,bid.bidderTeamId,auction.bidResourceCode,bid.amount,now);
    await ctx.db.patch(bid._id,{status:"refunded"});
    await ctx.db.insert("economyLedger",{
      kind:"trade_release",resourceCode:auction.bidResourceCode,amount:bid.amount,
      toTeamId:bid.bidderTeamId,actor:actor,reason:"Возврат ставки: "+reason,
      idempotencyKey:`${bid._id}:${actor}-cancel-refund`,createdAt:now,
    });
  }
  await ctx.db.patch(auction._id,{status:"cancelled",closedAt:now});
  return leading.length;
}

export const finalMarketCutoff = (game:Doc<"gameConfig">) =>
  game.mandatoryGps && game.unifiedFinish && game.finishEndsAt ? game.endsAt-1000 : null;

const marketCutoffReason="торги остановлены перед финишем";
export async function unwindMarketAtCutoff(ctx:MutationCtx, game:Doc<"gameConfig">, now:number) {
  const cutoff=finalMarketCutoff(game);
  if(cutoff===null||game.status!=="live"||now<cutoff)return;
  const offers=await ctx.db.query("tradeOffers").withIndex("by_status",q=>q.eq("status","pending")).collect();
  const auctions=await ctx.db.query("auctions").withIndex("by_status_end",q=>q.eq("status","open")).collect();
  for(const offer of offers){
    const escrow=validateResourceEscrow(offer,await ctx.db.query("tradeEscrow").withIndex("by_offer",q=>q.eq("offerId",offer._id)).collect());
    await releaseTradeEscrow(ctx,offer,escrow,now,"Возврат резерва: "+marketCutoffReason);
    await ctx.db.patch(offer._id,{status:"cancelled",completedAt:now});
  }
  for(const auction of auctions)await returnAuctionReserves(ctx,auction,now,"system",marketCutoffReason);
  if(offers.length||auctions.length)await ctx.db.insert("actionLog",{action:"finish_market_unwound",
    detail:`Перед финишем отменено сделок: ${offers.length}, открытых лотов: ${auctions.length}; резервы возвращены`,createdAt:now});
}

export const adminCancelAuction = mutation({
  args:{adminToken:v.string(),auctionId:v.id("auctions")},
  handler:async(ctx,args)=>{
    if (!args.adminToken || args.adminToken.length < 32) throw new Error("Административная сессия недействительна");
    const tokenHash = await digest(args.adminToken);
    const session = await ctx.db.query("adminSessions")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash)).unique();
    if (!session || session.revokedAt !== undefined || session.expiresAt <= Date.now()) {
      throw new Error("Административная сессия истекла или отозвана");
    }
    const auction=await ctx.db.get(args.auctionId);
    if(!auction) throw new Error("Аукцион не найден");
    if(auction.status!=="open") return {ok:true,duplicate:true,status:auction.status};
    const now=Date.now();
    const refundedBids=await returnAuctionReserves(ctx,auction,now,"admin","аукцион отменён организатором");
    await ctx.db.insert("actionLog",{action:"auction_admin_cancelled",detail:`Организатор отменил аукцион ${auction._id}; возвращены все резервы`,createdAt:now});
    return {ok:true,duplicate:false,status:"cancelled",refundedBids};
  },
});

export const closeAuction = internalMutation({
  args:{auctionId:v.id("auctions")},
  handler:async(ctx,args)=>{
    const auction=await ctx.db.get(args.auctionId);
    if(!auction||auction.status!=="open") return {ok:true,duplicate:true};
    const now=Date.now();
    const game=await ctx.db.query("gameConfig").unique();
    const cutoff=game?finalMarketCutoff(game):null;
    if(cutoff!==null&&now>=cutoff){
      await returnAuctionReserves(ctx,auction,now,"system",marketCutoffReason);
      return {ok:true,status:"cancelled"};
    }
    if(now<auction.endsAt){
      await ctx.scheduler.runAt(auction.endsAt,internal.economy.closeAuction,{auctionId:auction._id});
      return {ok:true,rescheduled:true};
    }
    const seller=await ctx.db.get(auction.sellerTeamId);
    const bidder=auction.highestBidderId?await ctx.db.get(auction.highestBidderId):null;
    if(auction.highestBidderId&&auction.highestBidAmount!==undefined&&auction.highestBidId&&bidder?.active){
      await tradeChange(ctx,auction.sellerTeamId,auction.bidResourceCode,auction.highestBidAmount,now);
      await tradeChange(ctx,bidder._id,auction.lotResourceCode,auction.lotAmount,now);
      await ctx.db.patch(auction.highestBidId,{status:"won"});
      await ctx.db.patch(auction._id,{status:"sold",closedAt:now});
      await ctx.db.insert("economyLedger",{
        kind:"transfer",resourceCode:auction.bidResourceCode,amount:auction.highestBidAmount,
        fromTeamId:bidder._id,toTeamId:auction.sellerTeamId,actor:"auction",
        reason:"Оплата выигранного аукциона",idempotencyKey:`${auction._id}:settle-payment`,createdAt:now,
      });
      await ctx.db.insert("economyLedger",{
        kind:"transfer",resourceCode:auction.lotResourceCode,amount:auction.lotAmount,
        fromTeamId:auction.sellerTeamId,toTeamId:bidder._id,actor:"auction",
        reason:"Передача выигранного лота",idempotencyKey:`${auction._id}:settle-lot`,createdAt:now,
      });
      await ctx.db.insert("actionLog",{teamId:bidder._id,action:"auction_won",detail:`Выигран аукцион ${auction._id}`,createdAt:now});
      return {ok:true,status:"sold"};
    }
    // No valid winner: return the reserved lot and any outstanding bid.
    await tradeChange(ctx,auction.sellerTeamId,auction.lotResourceCode,auction.lotAmount,now);
    if(auction.highestBidderId&&auction.highestBidAmount!==undefined&&auction.highestBidId){
      await tradeChange(ctx,auction.highestBidderId,auction.bidResourceCode,auction.highestBidAmount,now);
      await ctx.db.patch(auction.highestBidId,{status:"refunded"});
      await ctx.db.insert("economyLedger",{
        kind:"trade_release",resourceCode:auction.bidResourceCode,amount:auction.highestBidAmount,
        toTeamId:auction.highestBidderId,actor:"auction",reason:"Возврат ставки: аукцион не состоялся",
        idempotencyKey:`${auction.highestBidId}:close-refund`,createdAt:now,
      });
    }
    await ctx.db.patch(auction._id,{status:auction.highestBidId?"cancelled":"no_bids",closedAt:now});
    await ctx.db.insert("economyLedger",{
      kind:"trade_release",resourceCode:auction.lotResourceCode,amount:auction.lotAmount,
      toTeamId:auction.sellerTeamId,actor:"auction",reason:"Возврат лота: аукцион не состоялся",
      idempotencyKey:`${auction._id}:lot-release`,createdAt:now,
    });
    return {ok:true,status:auction.highestBidId?"cancelled":"no_bids"};
  },
});

