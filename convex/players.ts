import {deviceId,dropPass,enforceGps,gpsAllowed,freshFor,checkIn} from "./admission";
import { mutation, query, internalMutation } from "./_generated/server";
import { v } from "convex/values";

async function digest(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function requireTeam(ctx: any, token: string) {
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

export async function requirePlayer(ctx: any, token: string) {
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
    const displayName = args.displayName.trim().replace(/\s+/g, " ");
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
    const { player, session } = await requirePlayer(ctx, args.playerToken);
    const location = await ctx.db.query("playerLocations")
      .withIndex("by_player", (q) => q.eq("playerId", player._id)).unique();
    if (location) await ctx.db.delete(location._id);
    await dropPass(ctx,player._id);
    await ctx.db.patch(player._id,{destination:undefined});
    await ctx.db.patch(session._id, { revokedAt: Date.now(), consentAt: undefined, gpsRun: undefined, gpsForTeam:undefined,gpsDevice:undefined, gpsUntil: undefined });
    return { ok: true };
  },
});


export const beginGps = mutation({
  args:{playerToken:v.string(), teamToken:v.string(),run:v.string(),shareTeam:v.optional(v.boolean())},
  handler:async(ctx,args)=>{
    const {team,session,player}=await requirePlayer(ctx,args.playerToken);
    const parent=await requireTeam(ctx,args.teamToken);
    if(parent._id!==team._id||!/^[a-f0-9]{32}$/.test(args.run))throw new Error("Проверьте команду и профиль");
    const games=await ctx.db.query("gameConfig").collect();
    const now=Date.now(), game=games[0];
    if(games.length!==1||game.status!=="live"||now<game.startsAt-(game.mandatoryGps?checkIn:0)||now>=game.endsAt)throw new Error("GPS доступен только во время игры");
    const device=await deviceId(args.teamToken);
    if(game.mandatoryGps){
     const binding=await ctx.db.query("teamSessions").withIndex("by_token_hash",q=>q.eq("tokenHash",device)).unique();
     if(!binding||binding.teamId!==team._id)throw Error("Войдите через персональное задание Encounter");
     const other=await ctx.db.query("gpsAdmissions").withIndex("by_device",q=>q.eq("device",device)).unique();
     if(other&&other.player!==player._id)await ctx.db.delete(other._id);
    }
    await dropPass(ctx,player._id);
    // Never reclassify a previously collected point when starting a new session.
    const previous=await ctx.db.query("playerLocations").withIndex("by_player",q=>q.eq("playerId",player._id)).unique();
    if(previous)await ctx.db.delete(previous._id);
    await ctx.db.patch(session._id,{gpsRun:args.run,gpsUntil:game.endsAt,consentAt:now,gpsForTeam:args.shareTeam===true,gpsDevice:device});
    return {endsAt:game.endsAt,serverNow:now};
  }
});

// Keep compatibility with the earlier explicit single-fix client.

export const shareMyLocation = mutation({
  args: {
    playerToken: v.string(),
    run:v.optional(v.string()), teamToken:v.optional(v.string()),
    latitude: v.number(),
    longitude: v.number(),
    accuracy: v.number(),
    measuredAt: v.number(),
  },
  handler: async (ctx, args) => {
    const { player, team, session } = await requirePlayer(ctx, args.playerToken);
    if (!Number.isFinite(args.latitude) || args.latitude < -90 || args.latitude > 90) {
      throw new Error("Некорректная широта");
    }
    if (!Number.isFinite(args.longitude) || args.longitude < -180 || args.longitude > 180) {
      throw new Error("Некорректная долгота");
    }
    if (!Number.isFinite(args.accuracy) || args.accuracy <= 0 || args.accuracy > 1000) {
      throw new Error("Недопустимая точность GPS (максимум 1000 м)");
    }
    const now = Date.now();
    if (!Number.isFinite(args.measuredAt) || args.measuredAt > now + 60_000 || args.measuredAt < now - 5 * 60_000) {
      throw new Error("Координаты устарели. Запросите геопозицию повторно.");
    }
    const configs = await ctx.db.query("gameConfig").collect();
    if (configs.length !== 1) {
      throw new Error("Игровая конфигурация не настроена однозначно");
    }
    const config = configs[0];
    if (config.status !== "live" || now < config.startsAt-(config.mandatoryGps?checkIn:0) || now >= config.endsAt) {
      throw new Error("Передача геопозиции доступна только во время активной игры");
    }
    if(config.mandatoryGps&&(!args.run||!args.teamToken||!session.gpsDevice||session.gpsDevice!==await deviceId(args.teamToken)))throw Error("Сеанс GPS остановлен");
    if(args.run!==undefined){
      if(!args.teamToken || !session.gpsRun || session.gpsRun!==args.run || !session.gpsUntil || session.gpsUntil<=now
        || (await requireTeam(ctx,args.teamToken))._id!==team._id)throw new Error("Сеанс GPS остановлен");
      if(Math.abs(now-args.measuredAt)>60000)throw new Error("Дождитесь свежей точки GPS");
    }
    const consentAt = args.run ? session.consentAt??now : now;
    if (!args.run || now-session.lastUsedAt>=300000) await ctx.db.patch(session._id, { consentAt, lastUsedAt: now });
    const existing = await ctx.db.query("playerLocations")
      .withIndex("by_player", (q) => q.eq("playerId", player._id)).unique();
    if(existing && existing.measuredAt>args.measuredAt)throw new Error("Получена более старая точка GPS");
    const location = {
      teamVisible:Boolean(args.run && session.gpsForTeam===true),
      playerId: player._id,
      teamId: team._id,
      latitude: args.latitude,
      longitude: args.longitude,
      accuracy: args.accuracy,
      measuredAt: args.measuredAt,
      receivedAt: now,
      consentAt,
    };
    if (existing) await ctx.db.patch(existing._id, location);
    else await ctx.db.insert("playerLocations", location);
    if(config.mandatoryGps){
      const device=session.gpsDevice!;
      const pass=await ctx.db.query("gpsAdmissions").withIndex("by_device",q=>q.eq("device",device)).unique();
      if(pass&&pass.player!==player._id)throw Error("Сеанс GPS остановлен");
      if(!pass)await ctx.db.insert("gpsAdmissions",{device,player:player._id,team:team._id,game:config._id});
    }
    return { ok: true, receivedAt: now, accuracy: args.accuracy };
  },
});

/** The participant can inspect only their own sharing state, never another player's point. */
export const myLocationStatus = query({
  args: { playerToken: v.string() },
  handler: async (ctx, args) => {
    const { player } = await requirePlayer(ctx, args.playerToken);
    const location = await ctx.db.query("playerLocations")
      .withIndex("by_player", (q) => q.eq("playerId", player._id)).unique();
    return location ? {
      sharing: true,
      receivedAt: location.receivedAt,
      accuracy: location.accuracy,
    } : { sharing: false };
  },
});

/** Stops sharing immediately and deletes the only stored point for this player. */
export const stopSharingLocation = mutation({
  args: { playerToken: v.string(), run:v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { player, session } = await requirePlayer(ctx, args.playerToken);
    if(args.run && session.gpsRun!==args.run)return {ok:false};
    await dropPass(ctx,player._id);
    const location = await ctx.db.query("playerLocations")
      .withIndex("by_player", (q) => q.eq("playerId", player._id)).unique();
    if (location) await ctx.db.delete(location._id);
    await ctx.db.patch(session._id, { consentAt: undefined, gpsRun: undefined, gpsForTeam:undefined,gpsDevice:undefined, gpsUntil: undefined, lastUsedAt: Date.now() });
    return { ok: true };
  },
});

export const expireGps=internalMutation({
  args:{},handler:async(ctx)=>{
    const games=await ctx.db.query("gameConfig").collect(), now=Date.now();
    const live=games.length===1 && games[0].status==="live" && now>=games[0].startsAt-(games[0].mandatoryGps?checkIn:0) && now<games[0].endsAt;
    for(const point of await ctx.db.query("playerLocations").collect()){
      if(!live||Math.min(point.measuredAt,point.receivedAt)<=now-freshFor)await dropPass(ctx,point.playerId);
      if(!live||Math.min(point.measuredAt,point.receivedAt)<=now-600000)await ctx.db.delete(point._id);
    }
    if(!live)for(const s of await ctx.db.query("playerSessions").collect()){
      if(s.gpsRun||s.consentAt)await ctx.db.patch(s._id,{gpsRun:undefined,gpsForTeam:undefined,gpsDevice:undefined,gpsUntil:undefined,consentAt:undefined});
    }
  }
});

export const teamPlans=query({
 args:{teamToken:v.string()},
 handler:async(ctx,{teamToken})=>{
   if(!await gpsAllowed(ctx,teamToken))return [];
   const team=await requireTeam(ctx,teamToken);
   const members=await ctx.db.query("players").withIndex("by_team",q=>q.eq("teamId",team._id)).collect();
   return members.flatMap(p=>p.active&&p.destination?[{...p.destination,name:p.displayName}]:[]);
 }
});
export const setDestination=mutation({
 args:{teamToken:v.string(),playerToken:v.string(),objectId:v.optional(v.id("mapObjects")),mode:v.union(v.literal("walk"),v.literal("car"))},
 handler:async(ctx,a)=>{
   const {player,team}=await requirePlayer(ctx,a.playerToken);
   if((await requireTeam(ctx,a.teamToken))._id!==team._id)throw Error("Проверьте команду");
   await enforceGps(ctx,a.teamToken,player._id);
   if(!a.objectId){await ctx.db.patch(player._id,{destination:undefined});return;}
   const now=Date.now(),g=await ctx.db.query("gameConfig").unique();
   if(!g||g.status!=="live"||now<g.startsAt||now>=g.endsAt)throw Error("Игра не идёт");
   const obj=await ctx.db.get(a.objectId);
   if(obj?.status!=="available"||await ctx.db.query("teamClaims").withIndex("by_team_object",q=>q.eq("teamId",team._id).eq("objectId",a.objectId!)).first())throw Error("Точка недоступна");
   await ctx.db.patch(player._id,{destination:{objectId:a.objectId,mode:a.mode,until:Math.min(g.endsAt,now+15*60000)}});
 }
});
// Separate from public map metadata, team plans and organizer queries.
export const squadPositions=query({
 args:{teamToken:v.string(),playerToken:v.string()},
 handler:async(ctx,args)=>{
   const {team}=await requirePlayer(ctx,args.playerToken);
   const member=await requireTeam(ctx,args.teamToken);
   if(member._id!==team._id)throw Error("Проверьте команду и профиль");
   await enforceGps(ctx,args.teamToken);
   const game=await ctx.db.query("gameConfig").unique(),now=Date.now();
   if(!game||game.status!=="live"||now<game.startsAt||now>=game.endsAt)return {now,until:now,points:[]};
   const fixes=await ctx.db.query("playerLocations").withIndex("by_team",q=>q.eq("teamId",team._id)).collect();
   const points=[];
   for(const f of fixes){
    const at=Math.min(f.measuredAt,f.receivedAt);
    if(f.teamVisible!==true||at<=now-120000||f.receivedAt<game.startsAt)continue;
    const player=await ctx.db.get(f.playerId);
    if(!player?.active||player.teamId!==team._id)continue;
    points.push({name:player.displayName,lat:f.latitude,lon:f.longitude,accuracy:Math.ceil(f.accuracy),at});
   }
   return {now,until:game.endsAt,points};
 }
});

export const admission=query({
 args:{teamToken:v.string(),playerToken:v.optional(v.string()),run:v.optional(v.string())},
 handler:async(ctx,a)=>{
   const games=await ctx.db.query("gameConfig").collect();
   if(!games.some(g=>g.mandatoryGps))return {required:false};
   const g=games[0],now=Date.now();
   const base={required:true,now,start:g.startsAt,end:g.endsAt,finishEnd:g.finishEndsAt,unifiedFinish:Boolean(g.unifiedFinish),active:games.length===1&&g.status==="live",openAt:g.startsAt-checkIn,expires:0};
   if(!a.playerToken||!a.run||!base.active)return base;
   try{
    const {player,session,team}=await requirePlayer(ctx,a.playerToken);
    if(session.gpsRun!==a.run||session.gpsDevice!==await deviceId(a.teamToken)||(await requireTeam(ctx,a.teamToken))._id!==team._id)return base;
    const pass=await ctx.db.query("gpsAdmissions").withIndex("by_player",q=>q.eq("player",player._id)).unique();
    if(!pass||pass.device!==session.gpsDevice||pass.game!==g._id)return base;
    const loc=await ctx.db.query("playerLocations").withIndex("by_player",q=>q.eq("playerId",player._id)).unique();
    return loc?{...base,expires:Math.min(g.endsAt,Math.min(loc.measuredAt,loc.receivedAt)+freshFor)}:base;
   }catch{return base;}
 }
});
