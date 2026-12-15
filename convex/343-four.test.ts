import {afterEach,expect,it,vi} from "vitest";
import {convexTest} from "convex-test";
import {api,internal} from "./_generated/api";
import schema from "./schema";
import {moscow} from "./moscow";

const modules=import.meta.glob("./**/*.ts");
const start=Date.parse("2026-12-19T22:00:00+05:00"), end=start+4*3600000;
const adminToken="unit-four-crews-"+ "1".repeat(48);
const accepted=["2","3","5","6"];
const hash=async (input:string)=>Array.from(new Uint8Array(
  await crypto.subtle.digest("SHA-256",new TextEncoder().encode(input))
)).map(b=>b.toString(16).padStart(2,"0")).join("");
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();});

async function setup(){
  vi.useFakeTimers();
  vi.setSystemTime(start-1800000);
  const t=convexTest(schema,modules);
  const slots=Array.from({length:8},(_,i)=>({slot:i+1,name:i<6?"Crew "+(i+1):"",tid:i<6?String(i+1):""}));
  await t.run(async ctx=>{
    await ctx.db.insert("adminSessions",{tokenHash:await hash(adminToken),createdAt:Date.now(),lastUsedAt:Date.now(),expiresAt:end+3600000});
  });
  await t.mutation(api.admin.prepareMoscow343,{adminToken});
  await t.mutation(api.admin.saveRoster343,{adminToken,gameId:"83309",expectedRevision:0,slots});
  const bind={adminToken,accepted,revision:1};
  expect((await t.mutation(api.admin.activate343,bind)).created).toBe(4);
  expect((await t.mutation(api.admin.activate343,bind)).created).toBe(0);
  const rows=await Promise.all(moscow.map(async (p,i)=>({
    code:p.code,zone:p.zone,latitude:55+i/10000,longitude:60,hint:"Synthetic location",checked:true,
    document:p.code.endsWith("-4")?"Training only":"",hash:await hash("SYNTH-"+p.code)
  })));
  expect(await t.mutation(api.admin.importMoscow,{adminToken,rows})).toBe(60);
  expect((await t.mutation(api.admin.setupEconomy343,{adminToken})).added).toBe(12);
  expect((await t.mutation(api.admin.setupEconomy343,{adminToken})).added).toBe(0);
  const people=[];
  let i=0;
  for(const tid of accepted){
    const access=await t.mutation(api.admin.issueEncounterLaunchTicket,{adminToken,encounterGameId:"83309",encounterTeamId:tid,expiresInHours:168});
    expect(access.expiresAt).toBe(end);
    for(let n=0;n<(tid==="2"?2:1);n++){
      i++;
      const {teamToken}=await t.mutation(api.admin.exchangeEncounterLaunchTicket,{ticket:access.ticket});
      const playerToken=String(i).repeat(64),run=String(i).repeat(32);
      await t.mutation(api.players.registerPlayer,{teamToken,playerToken,displayName:"Pilot "+i});
      people.push({teamToken,playerToken,run});
    }
  }
  const clock={adminToken,startsAt:start,endsAt:end,inventoryLimit:12,title:"Rehearsal"};
  await t.mutation(api.admin.lockSettlementRule,{adminToken,version:1});
  await t.mutation(api.admin.setGameStatus,{...clock,status:"live"});
  const [a,aa,b,c,d]=people;
  const teams=await t.run(ctx=>ctx.db.query("teams").collect());
  const ids=accepted.map(x=>teams.find(r=>r.name==="Crew "+x)!._id);
  const objects=await t.run(ctx=>ctx.db.query("mapObjects").collect());
  const shop=await t.run(ctx=>ctx.db.query("storeCatalog").collect());
  const claim=(phone:typeof a,i=0)=>t.mutation(api.game.claimObject,{
    teamToken:phone.teamToken,objectId:objects[i]._id,fieldCode:"SYNTH-"+objects[i].code
  });
  const locate=async(phone:typeof a)=>{
    await t.mutation(api.players.beginGps,phone);
    await t.mutation(api.players.shareMyLocation,{...phone,latitude:55,longitude:60,accuracy:8,measuredAt:Date.now()});
  };
  async function balances(){
    const rows=await t.run(ctx=>ctx.db.query("teamBalances").collect());
    return ids.map(id=>["CAPITAL","INFLUENCE","PASS"].map(code=>rows.find(r=>r.teamId===id&&r.resourceCode===code)!.amount));
  }
  const purchase=(phone:typeof a,code:string,key:string)=>t.mutation(api.economy.purchaseStoreItem,{
    teamToken:phone.teamToken,catalogItemId:shop.find(x=>x.code===code)!._id,idempotencyKey:"purchase-343-"+key
  });
  const lot=(expires:number)=>t.mutation(api.economy.createAuction,{teamToken:b.teamToken,
    lotResourceCode:"PASS",lotAmount:1,bidResourceCode:"CAPITAL",startingBid:1,minIncrement:1,
    endsAt:expires,idempotencyKey:"343-sales-desk"});
  const offer=(expiresAt:number)=>t.mutation(api.economy.createTradeOffer,{
    teamToken:c.teamToken,recipientTeamId:ids[3],offeredResources:[{resourceCode:"INFLUENCE",amount:2}],
    requestedResources:[{resourceCode:"CAPITAL",amount:3}],expiresAt,idempotencyKey:"343-offer-desk"
  });
  const finish=()=>t.mutation(api.admin.setGameStatus,{...clock,status:"finished"});
  const settle=()=>t.mutation(api.admin.runSettlement,{adminToken,rulesVersion:1});
  return {t,people,a,aa,b,c,d,ids,objects,balances,locate,claim,purchase,offer,lot,finish,settle};
}

it("four crews, five independent phones, split play, GPS, retries and final accounts",async()=>{
  const {t,people,a,aa,b,c,d,balances,locate,claim,purchase,offer,lot,finish,settle}=await setup();
  expect(await balances()).toEqual(Array(4).fill([100,5,1]));
  vi.setSystemTime(start-601000);
  await expect(locate(a)).rejects.toThrow();
  vi.setSystemTime(start-600000);await locate(a);
  await expect(claim(a)).rejects.toThrow();
  vi.setSystemTime(start);await expect(claim(a)).rejects.toThrow();
  await locate(a);await expect(claim(aa)).rejects.toThrow();
  for(const user of [aa,b,c,d])await locate(user);
  const race=await Promise.all([claim(a),claim(aa),claim(b),claim(c),claim(d)]);
  expect(race.filter(x=>x.duplicate)).toHaveLength(1);
  expect(await balances()).toEqual(Array(4).fill([110,5,1]));
  const bank={teamToken:a.teamToken,rateVersion:1,amountIn:20,idempotencyKey:"343-bank-once"};
  await t.mutation(api.economy.exchangeAtBank,bank);
  expect((await t.mutation(api.economy.exchangeAtBank,bank)).duplicate).toBe(true);
  await purchase(a,"PASS_OFFICE","first");
  await purchase(aa,"PASS_DESK","second");
  expect((await purchase(aa,"PASS_DESK","second")).duplicate).toBe(true);
  await purchase(a,"REFUND","third");
  expect((await balances())[0]).toEqual([96,13,0]);
  const {offerId}=await offer(start+60000);
  await expect(t.mutation(api.economy.respondToTradeOffer,{teamToken:b.teamToken,offerId,decision:"accept"})).rejects.toThrow();
  const response={teamToken:d.teamToken,offerId,decision:"accept" as const};
  await t.mutation(api.economy.respondToTradeOffer,response);
  expect((await t.mutation(api.economy.respondToTradeOffer,response)).duplicate).toBe(true);
  const {auctionId}=await lot(start+90000);
  const bid=(p:typeof a,amount:number)=>t.mutation(api.economy.placeAuctionBid,{
    teamToken:p.teamToken,auctionId,amount,idempotencyKey:"343-bid-"+p.run+"-"+amount});
  await expect(bid(b,1)).rejects.toThrow();
  await bid(a,1);await bid(c,2);await bid(d,3);
  expect((await bid(d,3)).duplicate).toBe(true);
  await expect(bid(c,1000)).rejects.toThrow();
  vi.setSystemTime(start+90001);await t.mutation(internal.economy.closeAuction,{auctionId});
  expect((await t.mutation(internal.economy.closeAuction,{auctionId})).duplicate).toBe(true);
  const totals=await balances();
  expect(totals).toEqual([[96,13,0],[113,5,0],[113,3,1],[104,7,2]]);
  vi.setSystemTime(start+120001);await expect(claim(a,1)).rejects.toThrow();
  await locate(a);expect((await claim(a)).duplicate).toBe(true);
  vi.setSystemTime(end);await expect(claim(a,1)).rejects.toThrow();
  await finish();
  expect(await settle()).toMatchObject({teamCount:4,totalScore:426,duplicate:false});
  expect(await settle()).toMatchObject({teamCount:4,totalScore:426,duplicate:true});
  expect(await t.run(ctx=>ctx.db.query("playerLocations").collect())).toHaveLength(0);
  console.log("343-balance: four teams final",JSON.stringify(totals));
});

it("late auction cannot extend beyond the finish",async()=>{
  const {t,a,b,lot,locate}=await setup();vi.setSystemTime(end-20000);
  await locate(a);await locate(b);
  const {auctionId}=await lot(end-10000);
  const bid=await t.mutation(api.economy.placeAuctionBid,{teamToken:a.teamToken,auctionId,amount:2,idempotencyKey:"343-last-bid"});
  expect(bid.endsAt).toBeLessThanOrEqual(end);
});
it("late trade cannot hold crew funds past the finish",async()=>{
  const {t,c,offer,locate}=await setup();vi.setSystemTime(end-30000);await locate(c);
  const {offerId}=await offer(end+300000);
  expect((await t.run(ctx=>ctx.db.get(offerId)))!.expiresAt).toBeLessThanOrEqual(end);
});
