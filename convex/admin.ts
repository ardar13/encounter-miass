import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

function requireAdmin(secret: string) {
  const expected = process.env.ADMIN_SECRET;
  if (!expected || secret !== expected) throw new Error("Неверный административный ключ");
}

export const verify = mutation({
  args: { adminSecret: v.string() },
  handler: async (_ctx, args) => { requireAdmin(args.adminSecret); return { ok: true }; },
});
import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

export const overview = query({
  args: { adminSecret: v.string() },
  handler: async (ctx, args) => {
    requireAdmin(args.adminSecret);
    const objects = await ctx.db.query("mapObjects").collect();
    const teams = await ctx.db.query("teams").collect();
    const config = await ctx.db.query("gameConfig").first();
    const detailed = await Promise.all(objects.map(async (object) => {
      const links = await ctx.db.query("objectLoot")
        .withIndex("by_object", (q) => q.eq("objectId", object._id)).collect();
      const loot = await Promise.all(links.map(async (link) => {
        const item = await ctx.db.get(link.lootId);
        return item ? { id: item._id, title: item.title, category: item.category, weight: item.weight } : null;
      }));
      return { ...object, loot: loot.filter(Boolean) };
    }));
    return {
      objects: detailed.sort((a, b) => a.code.localeCompare(b.code)),
      teams: teams.map(({ _id, name, score, active, createdAt }) => ({ _id, name, score, active, createdAt })),
      config,
    };
  },
});

export const createObject = mutation({
  args: {
    adminSecret: v.string(), code: v.string(), title: v.string(),
    kind: v.union(v.literal("cache"), v.literal("complex"), v.literal("archive"), v.literal("rare")),
    x: v.number(), y: v.number(), unique: v.boolean(), points: v.number(), fieldCode: v.string(),
    status: v.union(v.literal("available"), v.literal("locked")),
  },
  handler: async (ctx, args) => {
    requireAdmin(args.adminSecret);
    const code = args.code.trim().toUpperCase();
    const title = args.title.trim();
    if (!code || code.length > 20 || title.length < 2 || title.length > 100) throw new Error("Проверьте код и название объекта");
    if (args.x < 0 || args.x > 100 || args.y < 0 || args.y > 100) throw new Error("Координаты должны быть от 0 до 100");
    if (args.points < 0 || args.points > 1000) throw new Error("Некорректное количество очков");
    const fieldCode = args.fieldCode.trim().toUpperCase();
    if (fieldCode.length < 4 || fieldCode.length > 32) throw new Error("Полевой код должен содержать от 4 до 32 символов");
    const existing = await ctx.db.query("mapObjects").withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (existing) throw new Error("Такой код объекта уже существует");
    return await ctx.db.insert("mapObjects", {
      code, fieldCodeHash: await digest(fieldCode), title, kind: args.kind, x: args.x, y: args.y, unique: args.unique,
      points: args.points, status: args.status, createdAt: Date.now(),
    });
  },
});

export const updateObject = mutation({
  args: {
    adminSecret: v.string(), objectId: v.id("mapObjects"),
    title: v.optional(v.string()), x: v.optional(v.number()), y: v.optional(v.number()),
    unique: v.optional(v.boolean()), points: v.optional(v.number()),
    status: v.optional(v.union(v.literal("available"), v.literal("locked"), v.literal("taken"))),
  },
  handler: async (ctx, args) => {
    requireAdmin(args.adminSecret);
    const { adminSecret, objectId, ...patch } = args;
    const object = await ctx.db.get(objectId);
    if (!object) throw new Error("Объект не найден");
    if (patch.x !== undefined && (patch.x < 0 || patch.x > 100)) throw new Error("X должен быть от 0 до 100");
    if (patch.y !== undefined && (patch.y < 0 || patch.y > 100)) throw new Error("Y должен быть от 0 до 100");
    if (patch.points !== undefined && (patch.points < 0 || patch.points > 1000)) throw new Error("Некорректные очки");
    await ctx.db.patch(objectId, patch);
    return { ok: true };
  },
});

export const addLoot = mutation({
  args: {
    adminSecret: v.string(), objectId: v.id("mapObjects"), title: v.string(),
    category: v.union(v.literal("document"), v.literal("finance"), v.literal("identity"), v.literal("key"), v.literal("evidence"), v.literal("false_lead")),
    weight: v.number(), description: v.string(),
    documentContent: v.optional(v.string()), requiredBonusKeyCode: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireAdmin(args.adminSecret);
    const object = await ctx.db.get(args.objectId);
    if (!object) throw new Error("Объект не найден");
    if (args.title.trim().length < 2 || args.weight < 1 || args.weight > 12) throw new Error("Проверьте название и вес предмета");
    const lootId = await ctx.db.insert("lootItems", {
      title: args.title.trim(), category: args.category, weight: args.weight,
      description: args.description.trim().slice(0, 500),
      documentContent: args.documentContent?.trim().slice(0, 10000),
      requiredBonusKeyCode: args.requiredBonusKeyCode?.trim().toUpperCase(),
    });
    await ctx.db.insert("objectLoot", { objectId: args.objectId, lootId });
    return { lootId };
  },
});

export const setGameStatus = mutation({
  args: {
    adminSecret: v.string(),
    title: v.string(),
    status: v.union(v.literal("setup"), v.literal("live"), v.literal("finished")),
    startsAt: v.number(), endsAt: v.number(), inventoryLimit: v.number(),
  },
  handler: async (ctx, args) => {
    requireAdmin(args.adminSecret);
    if (args.endsAt <= args.startsAt || args.inventoryLimit < 1 || args.inventoryLimit > 100) throw new Error("Проверьте даты и лимит инвентаря");
    const current = await ctx.db.query("gameConfig").first();
    const value = { title: args.title.trim(), status: args.status, startsAt: args.startsAt, endsAt: args.endsAt, inventoryLimit: args.inventoryLimit };
    if (current) await ctx.db.patch(current._id, value);
    else await ctx.db.insert("gameConfig", value);
    return { ok: true };
  },
});

export const setTeamActive = mutation({
  args: { adminSecret: v.string(), teamId: v.id("teams"), active: v.boolean() },
  handler: async (ctx, args) => {
    requireAdmin(args.adminSecret);
    const team = await ctx.db.get(args.teamId);
    if (!team) throw new Error("Команда не найдена");
    await ctx.db.patch(args.teamId, { active: args.active });
    return { ok: true };
  },
});
