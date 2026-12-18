import {start343} from "./schedule343";
import { anyApi } from "convex/server";
import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
const app=anyApi, gid="83309", approved=["152174","199752","127458","12427","194825","184450"].sort();
const start=start343, end=start+4*3600000, closes=end+1800000;
const budget:Record<string,number>={CAPITAL:100,INFLUENCE:5,PASS:1};

// Only the Convex deployment operator can call these; neither is a public API.
export const setupStatus=internalQuery({args:{},handler:async ctx=>{
 const game=await ctx.db.query("gameConfig").unique();
 const roster=await ctx.db.query("moscowRosters").withIndex("by_game",q=>q.eq("gameId",gid)).unique();
 const links=await ctx.db.query("encounterTeamLinks").collect();
 const field=await ctx.db.query("mapObjects").first();
 const claims=await ctx.db.query("teamClaims").first();
 if(!game?.mandatoryGps||game.status!=="setup"||game.startsAt!==start||game.endsAt!==end||
   Date.now()>=start||!roster||!roster.slots||
   JSON.stringify(roster.slots.filter(s=>s.tid).map(s=>s.tid).sort())!==JSON.stringify(approved)||
   links.some(l=>l.encounterGameId!==gid||l.status!=="verified"||!approved.includes(l.encounterTeamId))||
   field||claims)throw Error("Not the expected pre-start Encounter 343 state");
 const tickets=await ctx.db.query("encounterLaunchTickets").collect();
 return {revision:roster.revision,linked:links.map(l=>l.encounterTeamId),finish:game.finishTarget??null,
   closes:game.finishEndsAt??null,tickets: tickets.filter(t=>!t.revokedAt).length,
   roster:roster.slots.filter(s=>s.tid).map(s=>({tid:s.tid,name:s.name}))};
}});

export const stage=internalAction({
 args:{target:v.object({latitude:v.number(),longitude:v.number()})},
 handler:async(ctx,a):Promise<unknown>=>{
  const before=await ctx.runQuery(app.cutover343.setupStatus,{});
  const adminSecret=process.env.ADMIN_SECRET;
  if(!adminSecret)throw Error("Organizer access is not configured");
  const {token}=await ctx.runMutation(app.admin.login,{adminSecret});
  try{
   const target=a.target;
   if(!target||target.latitude<54.7||target.latitude>55.3||target.longitude<59.8||target.longitude>60.5)
     throw Error("A confirmed finish location is required");
   if(before.finish&&(before.finish.latitude!==target.latitude||before.finish.longitude!==target.longitude||before.closes!==closes))
     throw Error("Existing finish differs; no overwrite");
   const missing=approved.filter(id=>!before.linked.includes(id));
   if(missing.some(x=>x!=="12427"))throw Error("Previously verified roster links changed");
   if(missing.length)await ctx.runMutation(app.admin.activate343,{adminToken:token,revision:before.revision,accepted:missing});
   const c=await ctx.runQuery(app.admin.checkpoint343,{adminToken:token});
   if(c.teams.length!==6)throw Error("Expected six teams");
   for(const t of c.teams){
    if(!before.roster.some((r:{tid:string;name:string})=>r.tid===t.tid&&r.name===t.name)||
      t.funds.some((x:{resource:string;amount:number})=>budget[x.resource]!==x.amount))throw Error("Unexpected roster or existing balance");
   }
   let added=0;
   for(const t of c.teams)for(const [resourceCode,amount] of Object.entries(budget)){
    if(t.funds.some((x:{resource:string})=>x.resource===resourceCode))continue;
    await ctx.runMutation(app.admin.setInitialBalance,{adminToken:token,teamId:t.id,resourceCode,amount,idempotencyKey:"343-staged-init-"+t.tid+"-"+resourceCode});
    added++;
   }
   if(!before.finish)await ctx.runMutation(app.admin.configureFinish,{adminToken:token,closes,...target});
   const check=await ctx.runQuery(app.admin.checkpoint343,{adminToken:token});
   const after=await ctx.runQuery(app.cutover343.setupStatus,{});
   if(after.linked.length!==6||after.closes!==closes||!check.teams.every((t:{funds:{resource:string;amount:number}[]})=>
     t.funds.length===3&&t.funds.every(x=>budget[x.resource]===x.amount)))throw Error("Staging readback failed");
   return {status:check.status,teams:after.linked.length,added,finishConfigured:true,points:0};
  }finally{await ctx.runMutation(app.admin.logout,{adminToken:token});}
 }
});


// The private operator keeps the actual keys. Convex receives only their digests.
export const stageTickets=internalMutation({
 args:{keys:v.array(v.object({tid:v.string(),digest:v.string()}))},
 handler:async(ctx,{keys})=>{
  const before=await ctx.runQuery(app.cutover343.setupStatus,{});
  if(before.linked.length!==6||!before.finish||before.closes!==closes||keys.length!==6||
    JSON.stringify(keys.map(k=>k.tid).sort())!==JSON.stringify(approved)||
    keys.some(k=>!/^([0-9a-f]{64})$/.test(k.digest))||new Set(keys.map(k=>k.digest)).size!==6)throw Error("Invalid private ticket staging manifest");
  const existing=(await ctx.db.query("encounterLaunchTickets").collect()).filter(x=>!x.revokedAt);
  if(existing.length&&(!keys.every(k=>existing.some(x=>x.tokenHash===k.digest&&x.encounterTeamId===k.tid&&x.encounterGameId===gid&&x.expiresAt===closes))||existing.length!==6))
    throw Error("Different launch tickets already exist; nothing changed");
  if(existing.length===6)return {count:6,expiresAt:closes,duplicate:true};
  const now=Date.now();
  for(const k of keys){
   const link=await ctx.db.query("encounterTeamLinks").withIndex("by_game_team",q=>q.eq("encounterGameId",gid).eq("encounterTeamId",k.tid)).unique();
   if(link?.status!=="verified"||!(await ctx.db.get(link.teamId))?.active)throw Error("Inactive or unverified team");
   await ctx.db.insert("encounterLaunchTickets",{tokenHash:k.digest,encounterGameId:gid,encounterTeamId:k.tid,
     teamId:link.teamId,createdAt:now,expiresAt:closes});
   await ctx.db.insert("actionLog",{teamId:link.teamId,action:"encounter_launch_ticket_issued",detail:"343: закрытый ключ запуска из реестра организатора",createdAt:now});
  }
  return {count:6,expiresAt:closes,duplicate:false};
 }
});
