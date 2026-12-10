import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

async function digest(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function requireTeam(ctx: any, token: string) {
  if (!/^[a-f0-9]{64}$/i.test(token)) throw new Error("Неверный ключ команды");
  const sessionToken = await digest(token);
  const team = await ctx.db.query("teams")
    .withIndex("by_session_token", (q: any) => q.eq("sessionToken", sessionToken))
    .unique();
  if (!team || !team.active) throw new Error("Команда не найдена или отключена");
  return team;
}

async function requirePlayer(ctx: any, token: string) {
  if (!/^[a-f0-9]{64}$/i.test(token)) throw new Error("Неверный ключ игрока");
  const tokenHash = await digest(token);
  const session = await ctx.db.query("playerSessions")
    .withIndex("by_token_hash", (q: any) => q.eq("tokenHash", tokenHash))
    .unique();
  if (!session || session.revokedAt !== undefined) throw new Error("Сессия игрока не найдена или отозвана");
  const player = await ctx.db.get(session.playerId);
  if (!player || !player.active) throw new Error("Профиль игрока отключён");
  const team = await ctx.db.get(player.teamId);
  if (!team || !team.active) throw new Error("Команда не найдена или отключена");
  return { player, team, session };
}

/**
 * Creates an individual player identity under an already registered team.
 * The client generates and persists a random 256-bit playerToken before calling.
 * Only its SHA-256 digest is stored in Convex.
 */
export const registerPlayer = mutation({
  args: {
    teamToken: v.string(),
    displayName: v.string(),
    playerToken: v.string(),
  },
  handler: async (ctx, args) => {
    const team = await requireTeam(ctx, args.teamToken);
    const displayName = args.displayName.trim().replace(/\\s+/g, " ");
    if (displayName.length < 2 || displayName.length > 32) {
      throw new Error("Имя или позывной игрока: от 2 до 32 символов");
    }
    if (!/^[a-f0-9]{64}$/i.test(args.playerToken)) {
      throw new Error("Некорректный ключ регистрации игрока");
    }

    const tokenHash = await digest(args.playerToken);
    const existingSession = await ctx.db.query("playerSessions")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (existingSession) {
      const existingPlayer = await ctx.db.get(existingSession.playerId);
      if (!existingPlayer || existingPlayer.teamId !== team._id || existingSession.revokedAt !== undefined) {
        throw new Error("Этот ключ игрока уже использован или отозван");
      }
      if (existingPlayer.displayName !== displayName) {
        throw new Error("Этот ключ уже связан с другим именем. Повторите регистрацию с первоначальным позывным.");
      }
      return {
        playerId: existingPlayer._id,
        playerToken: args.playerToken,
        displayName: existingPlayer.displayName,
        teamName: team.name,
        duplicate: true,
      };
    }

    const normalizedName = displayName.toLocaleLowerCase("ru-RU");
    const sameName = await ctx.db.query("players")
      .withIndex("by_team_name", (q) => q.eq("teamId", team._id).eq("normalizedName", normalizedName))
      .unique();
    if (sameName?.active) throw new Error("Игрок с таким именем уже зарегистрирован в этой команде");

    const playerId = await ctx.db.insert("players", {
      teamId: team._id,
      displayName,
      normalizedName,
      createdAt: Date.now(),
      active: true,
    });
    await ctx.db.insert("playerSessions", {
      playerId,
      tokenHash,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    });
    return {
      playerId,
      playerToken: args.playerToken,
      displayName,
      teamName: team.name,
      duplicate: false,
    };
  },
});

/** Returns only the authenticated player's own profile; no roster or GPS data. */
export const myProfile = query({
  args: { playerToken: v.string() },
  handler: async (ctx, args) => {
    const { player, team } = await requirePlayer(ctx, args.playerToken);
    return {
      playerId: player._id,
      displayName: player.displayName,
      teamId: team._id,
      teamName: team.name,
    };
  },
});

/** Allows a participant to revoke this device session. Revocation is irreversible. */
export const revokeMySession = mutation({
  args: { playerToken: v.string() },
  handler: async (ctx, args) => {
    const { session } = await requirePlayer(ctx, args.playerToken);
    await ctx.db.patch(session._id, { revokedAt: Date.now() });
    return { ok: true };
  },
});
