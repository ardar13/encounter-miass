import {afterEach,expect,it,vi} from "vitest";
import {convexTest} from "convex-test";
import {anyApi} from "convex/server";
import {api,internal} from "./_generated/api";
import schema from "./schema";

const modules=import.meta.glob("./**/*.ts");
const start=Date.parse("2026-12-19T22:00:00+05:00"),cutoff=start+4*3_600_000,closes=cutoff+30*60_000;
const target={latitude:55.01,longitude:60.01};
const adminToken="af".repeat(32);
const code="FA1234567890BCDEF";
async function hash(value:string) {
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");
}
async function fixture() {
 vi.useFakeTimers();vi.setSystemTime(start);
 const t=convexTest(schema,modules);
 const ids=await t.run(async ctx=>{
  await ctx.db.insert("adminSessions",{tokenHash:await hash(adminToken),createdAt:start,expiresAt:closes+600000,lastUsedAt:start});
  const game=await ctx.db.insert("gameConfig",{title:"Unified test",status:"live",startsAt:start,endsAt:cutoff,finishEndsAt:closes,finishTarget:target,inventoryLimit:6,mandatoryGps:true,unifiedFinish:true});
  const teams=[];
  for(const [index,cap] of [120,140,100].entries()){
   const token=(index+1).toString().repeat(64),tid=String(index+10);
   const id=await ctx.db.insert("teams",{name:"Crew "+index,sessionToken:await hash(token),active:true,score:0,createdAt:start});
   await ctx.db.insert("encounterTeamLinks",{encounterGameId:"83309",encounterTeamId:tid,teamId:id,status:"verified",linkedAt:start});
   await ctx.db.insert("teamBalances",{teamId:id,resourceCode:"CAPITAL",amount:cap,updatedAt:start});
   teams.push({id,token});
  }
  return {game,teams};
 });
 const players=[];
 for(const i of [0,1]){
  const teamToken=i?"d".repeat(64):ids.teams[0].token;
  if(i)await t.run(async ctx=>await ctx.db.insert("teamSessions",{teamId:ids.teams[0].id,tokenHash:await hash(teamToken),
   encounterGameId:"83309",encounterTeamId:"10",source:"encounter_launch",createdAt:start,expiresAt:closes,lastUsedAt:start}));
  const playerToken=(9+i).toString(16).repeat(64);
  const p=await t.mutation(api.players.registerPlayer,{teamToken,playerToken,displayName:"Player "+i});
  players.push({teamToken,playerToken,id:p.playerId});
 }
 const p=await t.mutation(api.players.registerPlayer,{teamToken:ids.teams[2].token,playerToken:"b".repeat(64),displayName:"Other Player"});
 await t.mutation(api.admin.setFinishRoster,{adminToken,teamId:ids.teams[0].id,captainId:players[0].id,players:players.map(p=>p.id),code});
 await t.mutation(api.admin.setFinishRoster,{adminToken,teamId:ids.teams[2].id,captainId:p.playerId,players:[p.playerId],code:"F0123456789ABCDEF"});
 const status=(i=0)=>t.query(api.finish.status,{teamToken:players[i].teamToken,playerToken:players[i].playerToken,clockTick:Date.now()});
 const protocol=()=>t.query(api.finishProtocol.get,{adminToken,clockTick:Date.now()});
 return {t,...ids,players,status,protocol};
}
afterEach(()=>vi.useRealTimers());

it("switches in place, freezes at observed manual arrival, and ranks without relying on Encounter answer time",async()=>{
 const {t,game,teams,players,status,protocol}=await fixture();
 const manual=(at:number,token=adminToken)=>t.mutation(anyApi.admin.confirmManualFinish,{adminToken:token,teamId:teams[0].id,arrivedAt:at});
 expect(await status()).toMatchObject({phase:"pending",serverNow:start,unifiedFinish:true,capitalAtCutoff:null,target:null});
 expect(await t.query(api.players.admission,{teamToken:teams[0].token})).toMatchObject({unifiedFinish:true,finishEnd:closes});
 await expect(t.mutation(anyApi.admin.waiveGpsFinish,{adminToken})).rejects.toThrow("начала финиша");
 await expect(manual(cutoff)).rejects.toThrow("окна финиша");
 vi.setSystemTime(cutoff);
 await t.mutation(internal.finish.freezeCapital,{gameId:game});
 expect(await status()).toMatchObject({phase:"gather",capitalAtCutoff:120,finishCapital:120,penalty:0,target,code:null});
 expect(await t.query(api.finish.status,{teamToken:teams[1].token,playerToken:""})).toMatchObject({target,code:null,capitalAtCutoff:140});
 vi.setSystemTime(cutoff+59_999);
 expect(await status()).toMatchObject({finishCapital:120,penalty:0});
 vi.setSystemTime(cutoff+60_000);
 expect(await status()).toMatchObject({finishCapital:119,penalty:1});
 vi.setSystemTime(cutoff+13*60_000);
 const arrivedAt=cutoff+12*60_000+40_000;
 await expect(manual(arrivedAt,"c".repeat(64))).rejects.toThrow("Административная сессия");
 await expect(manual(Date.now()+1)).rejects.toThrow("окна финиша");
 expect(await t.mutation(api.finish.checkIn,{teamToken:players[0].teamToken,playerToken:players[0].playerToken,...target,accuracy:6,measuredAt:Date.now()})).toMatchObject({present:1,code:null});
 await manual(arrivedAt);
 await manual(arrivedAt);
 await expect(manual(arrivedAt+1000)).rejects.toThrow("нельзя заменить");
 vi.setSystemTime(cutoff+20*60_000);
 expect(await status(1)).toMatchObject({phase:"gather",capitalAtCutoff:120,finishCapital:108,penalty:12,issuedAt:arrivedAt,finishMethod:"manual",code});
 expect(await t.run(ctx=>ctx.db.query("finishFixes").collect())).toHaveLength(0);
 vi.setSystemTime(closes);
 expect(await status()).toMatchObject({phase:"closed",code:null,finishCapital:108,penalty:12,finishMethod:"manual"});
 expect((await protocol())!.rows.map(r=>[r.teamId,r.rank,r.capital,r.gps.method,r.gps.acceptedAt])).toEqual([
  [teams[0].id,1,108,"manual",null],[teams[1].id,null,110,null,null],[teams[2].id,null,70,null,null],
 ]);
 const waived=await t.mutation(anyApi.admin.waiveGpsFinish,{adminToken});
 expect(await t.mutation(anyApi.admin.waiveGpsFinish,{adminToken})).toEqual(waived);
 expect((await protocol())!).toMatchObject({gpsWaived:true,official:true,rows:[
  {teamId:teams[1].id,rank:1,capital:140,penalty:0,gps:{passed:false,method:null}},
  {teamId:teams[0].id,rank:2,capital:120,penalty:0,gps:{passed:true,method:"manual"}},
  {teamId:teams[2].id,rank:3,capital:100,penalty:0},
 ]});
 expect(await status()).toMatchObject({gpsWaived:true,finishCapital:120,penalty:0,code:null});
 const log=await t.run(ctx=>ctx.db.query("actionLog").collect());
 expect(log.filter(l=>l.action==="finish_manual_confirmed")).toHaveLength(1);
 expect(log.filter(l=>l.action==="finish_gps_waived")).toHaveLength(1);
});

it("issues the GPS code only after all rostered players arrive and preserves the first verified finish",async()=>{
 const {t,players,teams,status}=await fixture();
 vi.setSystemTime(cutoff+5*60_000);
 const gps=(i:number)=>t.mutation(api.finish.checkIn,{teamToken:players[i].teamToken,playerToken:players[i].playerToken,...target,accuracy:6,measuredAt:Date.now()});
 expect(await gps(0)).toMatchObject({code:null,inside:1,expected:2});
 expect(await gps(1)).toMatchObject({code,inside:2,penalty:5,finishCapital:115,finishMethod:"gps",issuedAt:Date.now()});
 await expect(t.mutation(anyApi.admin.confirmManualFinish,{adminToken,teamId:teams[0].id,arrivedAt:cutoff+60_000})).rejects.toThrow("нельзя заменить");
 expect(await status()).toMatchObject({code,penalty:5,finishCapital:115,finishMethod:"gps"});
});

it("enables the mode without launching only on the exact staged game and six verified teams",async()=>{
 vi.useFakeTimers();vi.setSystemTime(start-1);
 const t=convexTest(schema,modules);
 const game=await t.run(ctx=>ctx.db.insert("gameConfig",{title:"Staged test",status:"setup",startsAt:start,endsAt:cutoff,finishEndsAt:closes,finishTarget:target,mandatoryGps:true,inventoryLimit:6}));
 const change=()=>t.mutation(anyApi.finish.enableUnified343,{});
 await expect(change()).rejects.toThrow("expected pre-start");
 await t.run(async ctx=>{
  for(const tid of ["12427","127458","152174","184450","194825","199752"]){
   const teamId=await ctx.db.insert("teams",{name:tid,sessionToken:"seed"+tid,active:true,score:0,createdAt:start-100});
   await ctx.db.insert("encounterTeamLinks",{encounterGameId:"83309",encounterTeamId:tid,teamId,status:"verified",linkedAt:start-100});
  }
 });
 expect(await change()).toEqual({status:"setup",unifiedFinish:true,cutoff,closes});
 expect(await t.run(ctx=>ctx.db.get(game))).toMatchObject({status:"setup",unifiedFinish:true,startsAt:start,endsAt:cutoff,finishEndsAt:closes});
 vi.setSystemTime(start);
 await expect(change()).rejects.toThrow("expected pre-start");
});

async function openMarket(f:Awaited<ReturnType<typeof fixture>>){
 const {t,teams}=f;
 return await t.run(async ctx=>{
  const [seller,bidder]=teams.map(team=>team.id);
  for(const [teamId,amount] of [[seller,95],[bidder,132]] as const){
   const b=await ctx.db.query("teamBalances").withIndex("by_team_resource",q=>q.eq("teamId",teamId).eq("resourceCode","CAPITAL")).unique();
   await ctx.db.patch(b!._id,{amount});
  }
  const offer={fromTeamId:seller,toTeamId:bidder,offeredResources:[{resourceCode:"CAPITAL",amount:15}],requestedResources:[{resourceCode:"CAPITAL",amount:10}],
   offeredLootIds:[],requestedLootIds:[],expiresAt:cutoff-120_000,createdAt:start};
  const pending=await ctx.db.insert("tradeOffers",{...offer,idempotencyKey:"pending",status:"pending"});
  const accepted=await ctx.db.insert("tradeOffers",{...offer,idempotencyKey:"accepted",status:"accepted",completedAt:start+1});
  await ctx.db.insert("tradeEscrow",{offerId:pending,teamId:seller,assetType:"resource",resourceCode:"CAPITAL",amount:15,createdAt:start});
  const lot={sellerTeamId:seller,lotResourceCode:"CAPITAL",lotAmount:10,bidResourceCode:"CAPITAL",startingBid:5,minIncrement:1,endsAt:cutoff-120_000,extensionCount:0,createdAt:start};
  const auction=await ctx.db.insert("auctions",{...lot,idempotencyKey:"open",status:"open"});
  const sold=await ctx.db.insert("auctions",{...lot,idempotencyKey:"sold",status:"sold",closedAt:start+1});
  const lead=await ctx.db.insert("auctionBids",{auctionId:auction,bidderTeamId:bidder,amount:8,status:"leading",idempotencyKey:"lead",createdAt:start});
  const outbid=await ctx.db.insert("auctionBids",{auctionId:auction,bidderTeamId:teams[2].id,amount:6,status:"outbid",idempotencyKey:"outbid",createdAt:start});
  await ctx.db.patch(auction,{highestBidId:lead,highestBidderId:bidder,highestBidAmount:8});
  return {pending,accepted,auction,sold,lead,outbid};
 });
}

it("returns only unfinished market reserves at 01:59:59, then freezes restored balances at 02:00",async()=>{
 const f=await fixture(), {t,game,status}=f, m=await openMarket(f);
 const unwind=()=>t.mutation(internal.finish.unwindMarket,{gameId:game});
 const read=()=>t.run(async ctx=>({trade:(await ctx.db.get(m.pending))?.status, closedTrade:(await ctx.db.get(m.accepted))?.status,
   auction:(await ctx.db.get(m.auction))?.status, closedAuction:(await ctx.db.get(m.sold))?.status,
   bid:(await ctx.db.get(m.lead))?.status, outbid:(await ctx.db.get(m.outbid))?.status,
   balances:(await ctx.db.query("teamBalances").collect()).map(b=>b.amount),
   refunds:(await ctx.db.query("economyLedger").collect()).length, escrows:(await ctx.db.query("tradeEscrow").collect()).length}));
 vi.setSystemTime(cutoff-1001);
 await unwind();
 expect(await read()).toMatchObject({trade:"pending",auction:"open",balances:[95,132,100],refunds:0});
 vi.setSystemTime(cutoff-1000);
 await unwind();
 await unwind();
 expect(await read()).toEqual({trade:"cancelled",closedTrade:"accepted",auction:"cancelled",closedAuction:"sold",bid:"refunded",outbid:"outbid",balances:[120,140,100],refunds:3,escrows:0});
 vi.setSystemTime(cutoff);
 await t.mutation(internal.finish.freezeCapital,{gameId:game});
 await t.mutation(internal.economy.closeAuction,{auctionId:m.auction});
 await t.mutation(internal.economy.expireTradeOffer,{offerId:m.pending});
 expect(await status()).toMatchObject({capitalAtCutoff:120,penalty:0});
 expect(await read()).toMatchObject({balances:[120,140,100],refunds:3});
});

it.each([false,true])("reconciles delayed refunds in the finish protocol (offer-expiry job ran first: %s)",async(expiredFirst)=>{
 const f=await fixture(), {t,players}=f;
 const m=await openMarket(f);
 vi.setSystemTime(cutoff+75_000);
 // A late auction scheduler must not sell a lot after the deadline.
 expect(await t.mutation(internal.economy.closeAuction,{auctionId:m.auction})).toMatchObject({status:"cancelled"});
 if(expiredFirst)expect(await t.mutation(internal.economy.expireTradeOffer,{offerId:m.pending})).toMatchObject({expired:true});
 const gps=(i:number)=>t.mutation(api.finish.checkIn,{teamToken:players[i].teamToken,playerToken:players[i].playerToken,...target,accuracy:6,measuredAt:Date.now()});
 await gps(0);
 expect(await gps(1)).toMatchObject({code,capitalAtCutoff:120,finishCapital:119});
 expect(await t.run(ctx=>ctx.db.get(m.pending))).toMatchObject({status:expiredFirst?"expired":"cancelled"});
 // Late refunds must reconcile the snapshot, without admitting late unrelated transactions.
 await t.run(async ctx=>{
  await ctx.db.insert("economyLedger",{kind:"trade_release",resourceCode:"CAPITAL",amount:77,
   toTeamId:f.teams[0].id,actor:"admin",reason:"Возврат лота: аукцион отменён организатором",
   idempotencyKey:"unrelated:release:CAPITAL",createdAt:Date.now()});
  await ctx.db.insert("economyLedger",{kind:"trade_release",resourceCode:"CAPITAL",amount:88,
   toTeamId:f.teams[0].id,actor:"system",reason:"Возврат резерва: торги остановлены перед финишем",
   idempotencyKey:"after-snapshot:release:CAPITAL",createdAt:Date.now()+1});
 });
 vi.setSystemTime(closes);
 const rows=(await f.protocol())!.rows;
 expect(rows.find(r=>r.teamId===f.teams[0].id)).toMatchObject({
  rank:1,capitalAtCutoff:120,capital:119,capitalFlow:{released:25,categories:expect.arrayContaining([
   expect.objectContaining({name:"Сделки и переводы",released:15}),
   expect.objectContaining({name:"Аукцион",released:10}),
  ])},operations:{settledTrades:1,auctionsSold:1},
 });
 expect(rows.find(r=>r.teamId===f.teams[1].id)).toMatchObject({capitalAtCutoff:140,capitalFlow:{released:8}});
});

it("rolls back the entire market refund and does not freeze invalid reserves",async()=>{
 const f=await fixture(),{t,game,status}=f;
 const m=await openMarket(f);
 await t.run(ctx=>ctx.db.patch(m.lead,{amount:7}));
 vi.setSystemTime(cutoff);
 await expect(t.mutation(internal.finish.freezeCapital,{gameId:game})).rejects.toThrow("целостность");
 expect(await t.run(ctx=>ctx.db.get(m.pending))).toMatchObject({status:"pending"});
 expect(await t.run(ctx=>ctx.db.query("economyLedger").collect())).toHaveLength(0);
 expect(await status()).toMatchObject({capitalAtCutoff:null});
});
