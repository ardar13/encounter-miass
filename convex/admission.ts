import type {MutationCtx,QueryCtx} from "./_generated/server";
import type {Id} from "./_generated/dataModel";
export const freshFor=120000;
export const checkIn=600000;
export async function deviceId(token:string){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
export async function dropPass(ctx:MutationCtx,player:Id<"players">){
 const pass=await ctx.db.query("gpsAdmissions").withIndex("by_player",q=>q.eq("player",player)).unique();
 if(pass)await ctx.db.delete(pass._id);
}
export async function gpsAllowed(ctx:QueryCtx,token:string,strict=false,player?:Id<"players">){
 const games=await ctx.db.query("gameConfig").collect();
 if(!games.some(g=>g.mandatoryGps))return true;
 const g=games[0],now=Date.now();
 if(games.length!==1||g.status!=="live"||now<g.startsAt||now>=g.endsAt)return false;
 const device=await deviceId(token);
 const pass=await ctx.db.query("gpsAdmissions").withIndex("by_device",q=>q.eq("device",device)).unique();
 if(!pass||pass.game!==g._id||(player&&pass.player!==player))return false;
 const member=await ctx.db.get(pass.player);
 if(!member?.active||member.teamId!==pass.team)return false;
 if(!strict)return true;
 const fix=await ctx.db.query("playerLocations").withIndex("by_player",q=>q.eq("playerId",pass.player)).unique();
 return !!fix&&fix.teamId===pass.team&&Math.min(fix.receivedAt,fix.measuredAt)>now-freshFor;
}
export async function enforceGps(ctx:QueryCtx,token:string,player?:Id<"players">){
 if(!await gpsAllowed(ctx,token,true,player))throw Error("Для участия включите GPS и дождитесь подтверждения позиции.");
}
