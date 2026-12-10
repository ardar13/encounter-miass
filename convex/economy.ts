import { internalMutation, mutation, query } from "./_generated/server";
import { v } from "convex/values";

async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function requireTeam(ctx: any, token: string) {
  if (!token || token.length < 24) throw new Error("Неверный ключ команды");
  const sessionToken = await digest(token);
  const team = await ctx.db.query("teams")
    .withIndex("by_session_token", (q: any) => q.eq("sessionToken", sessionToken))
    .unique();
  if (!team || !team.active) throw new Error("Команда не найдена или отключена");
  return team;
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
    const keys = await Promise.all(ownedKeys.map(async (owned) => {
      const key = await ctx.db.get(owned.bonusKeyId);
      return key ? { code: key.code, title: key.title, description: key.description, acquiredAt: owned.acquiredAt } : null;
    }));
    const ledger = [...sent, ...received]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 50)
      .map(({ _id, kind, resourceCode, amount, fromTeamId, toTeamId, reason, createdAt }) => ({
        id: _id, kind, resourceCode, amount,
        direction: toTeamId === team._id ? "in" : "out",
        reason, createdAt,
      }));
    return { team: team.name, resources: resources.filter(Boolean), bonusKeys: keys.filter(Boolean), ledger };
  },
});


export const listTradeTargets = query({
  args: { teamToken: v.string() },
  handler: async (ctx, args) => {
    const team = await requireTeam(ctx, args.teamToken);
    return (await ctx.db.query("teams").collect())
      .filter((other) => other.active && other._id !== team._id)
      .map(({ _id, name }) => ({ teamId: _id, name }));
  },
});

export const transferResource = mutation({
  args: {
    teamToken: v.string(), recipientTeamId: v.id("teams"),
    resourceCode: v.string(), amount: v.number(), idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const sender = await requireTeam(ctx, args.teamToken);
    positiveInteger(args.amount, "Количество");
    if (sender._id === args.recipientTeamId) throw new Error("Нельзя переводить ресурс своей команде");
    const resourceCode = args.resourceCode.trim().toUpperCase();
    const idempotencyKey = args.idempotencyKey.trim();
    if (idempotencyKey.length < 8 || idempotencyKey.length > 120) throw new Error("Некорректный ключ операции");
    const duplicate = await ctx.db.query("economyLedger")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", idempotencyKey)).unique();
    if (duplicate) {
      if (duplicate.kind !== "transfer" || duplicate.resourceCode !== resourceCode ||
          duplicate.amount !== args.amount || duplicate.fromTeamId !== sender._id ||
          duplicate.toTeamId !== args.recipientTeamId) {
        throw new Error("Ключ идемпотентности уже использован для другой операции");
      }
      return { ok: true, duplicate: true };
    }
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
