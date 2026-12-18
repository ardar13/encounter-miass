import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const ADMIN_TOKEN = "auction-admin-session-token-00000000000000000000000000000000";

async function tokenHash(token:string) {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest),(b)=>b.toString(16).padStart(2,"0")).join("");
}

async function setup() {
  const t=convexTest(schema,modules), now=Date.now();
  const sellerToken="auction-seller-token-00000001";
  const bidderToken="auction-bidder-token-00000002";
  const otherToken="auction-other-token-000000003";
  const ids=await t.run(async(ctx)=>{
    await ctx.db.insert("adminSessions",{tokenHash:await tokenHash(ADMIN_TOKEN),createdAt:now,expiresAt:now+60*60_000,lastUsedAt:now});
    const sellerId=await ctx.db.insert("teams",{name:"Продавец",sessionToken:await tokenHash(sellerToken),score:0,createdAt:now,active:true});
    const bidderId=await ctx.db.insert("teams",{name:"Покупатель",sessionToken:await tokenHash(bidderToken),score:0,createdAt:now,active:true});
    const otherId=await ctx.db.insert("teams",{name:"Перебивающий",sessionToken:await tokenHash(otherToken),score:0,createdAt:now,active:true});
    for(const [code,name] of [["CAPITAL","Капитал"],["INFLUENCE","Влияние"]] as const)
      await ctx.db.insert("resourceTypes",{code,name,unit:"ед.",role:code==="CAPITAL"?"primary":"special",transferable:true,bankable:code==="CAPITAL",convertible:false,active:true});
    await ctx.db.insert("teamBalances",{teamId:sellerId,resourceCode:"CAPITAL",amount:100,updatedAt:now});
    await ctx.db.insert("teamBalances",{teamId:bidderId,resourceCode:"CAPITAL",amount:100,updatedAt:now});
    await ctx.db.insert("teamBalances",{teamId:otherId,resourceCode:"CAPITAL",amount:100,updatedAt:now});
    await ctx.db.insert("gameConfig",{title:"Тест",status:"live",startsAt:now-1000,endsAt:now+60*60_000,inventoryLimit:12});
    return {sellerId,bidderId,otherId};
  });
  return {t,sellerToken,bidderToken,otherToken,adminToken:ADMIN_TOKEN,...ids};
}

async function amount(t:any,teamId:any,code="CAPITAL") {
  return t.run(async(ctx)=>{
    const row=await ctx.db.query("teamBalances").withIndex("by_team_resource",(q)=>q.eq("teamId",teamId).eq("resourceCode",code)).unique();
    return row?.amount??0;
  });
}

async function create(t:any,sellerToken:string,endsAt=Date.now()+60_000) {
  return t.mutation(api.economy.createAuction,{
    teamToken:sellerToken,lotResourceCode:"CAPITAL",lotAmount:20,
    bidResourceCode:"CAPITAL",startingBid:10,minIncrement:5,
    endsAt,idempotencyKey:"auction-create-idempotent-001",
  });
}

describe("resource auctions",()=>{

  it("returns an existing auction on retry after auction expiry and game end",async()=>{
    const {t,sellerToken,sellerId}=await setup();
    const endsAt=Date.now()+60_000;
    const args={
      teamToken:sellerToken,lotResourceCode:"CAPITAL",lotAmount:20,
      bidResourceCode:"CAPITAL",startingBid:10,minIncrement:5,
      endsAt,idempotencyKey:"auction-expired-retry-001",
    };
    const first=await t.mutation(api.economy.createAuction,args);
    expect(first.duplicate).toBe(false);
    await t.run(async(ctx)=>{
      const game=await ctx.db.query("gameConfig").first();
      const auction=await ctx.db.get(first.auctionId);
      if(!game||!auction) throw new Error("missing fixture");
      await ctx.db.patch(game._id,{status:"finished"});
      await ctx.db.patch(auction._id,{endsAt:Date.now()-1});
    });
    const retry=await t.mutation(api.economy.createAuction,args);
    expect(retry).toMatchObject({ok:true,duplicate:true,auctionId:first.auctionId});
    expect(await amount(t,sellerId)).toBe(80);
    const auctions=await t.run(async(ctx)=>ctx.db.query("auctions").collect());
    expect(auctions).toHaveLength(1);
  });

  it("serializes concurrent bids and leaves only the highest bid reserved",async()=>{
    const {t,sellerToken,bidderToken,otherToken,bidderId,otherId}=await setup();
    const auction=await create(t,sellerToken);
    const results=await Promise.allSettled([
      t.mutation(api.economy.placeAuctionBid,{
        teamToken:bidderToken,auctionId:auction.auctionId,amount:15,idempotencyKey:"auction-concurrent-low-001",
      }),
      t.mutation(api.economy.placeAuctionBid,{
        teamToken:otherToken,auctionId:auction.auctionId,amount:20,idempotencyKey:"auction-concurrent-high-001",
      }),
    ]);
    const state=await t.run(async(ctx)=>({
      auction:await ctx.db.get(auction.auctionId),
      bids:await ctx.db.query("auctionBids").withIndex("by_auction",(q)=>q.eq("auctionId",auction.auctionId)).collect(),
    }));
    expect(state.auction?.highestBidAmount).toBe(20);
    expect(state.auction?.highestBidderId).toBe(otherId);
    expect(state.bids.filter((bid)=>bid.status==="leading")).toHaveLength(1);
    expect(state.bids.find((bid)=>bid.status==="leading")?.amount).toBe(20);
    expect(state.bids.every((bid)=>bid.amount===15||bid.amount===20)).toBe(true);
    expect(results.some((result)=>result.status==="fulfilled")).toBe(true);
    expect(await amount(t,otherId)).toBe(80);
    expect(await amount(t,bidderId)).toBe(100);
    const winningReserve=await t.run(async(ctx)=>{
      const leading=await ctx.db.query("auctionBids").withIndex("by_auction",(q)=>q.eq("auctionId",auction.auctionId)).filter((q)=>q.eq(q.field("status"),"leading")).unique();
      if(!leading) return null;
      return ctx.db.query("economyLedger").withIndex("by_idempotency",(q)=>q.eq("idempotencyKey",`${leading._id}:bid-reserve`)).unique();
    });
    expect(winningReserve?.amount).toBe(20);
  });

  it("deduplicates simultaneous retries using the same bid idempotency key",async()=>{
    const {t,sellerToken,bidderToken,bidderId}=await setup();
    const auction=await create(t,sellerToken);
    const args={
      teamToken:bidderToken,auctionId:auction.auctionId,amount:15,
      idempotencyKey:"auction-concurrent-retry-001",
    };
    const results=await Promise.all([
      t.mutation(api.economy.placeAuctionBid,args),
      t.mutation(api.economy.placeAuctionBid,args),
    ]);
    expect(results.map((result)=>result.bidId).every((id)=>id===results[0].bidId)).toBe(true);
    expect(results.filter((result)=>result.duplicate===false)).toHaveLength(1);
    expect(results.filter((result)=>result.duplicate===true)).toHaveLength(1);
    expect(await amount(t,bidderId)).toBe(85);
    const bids=await t.run(async(ctx)=>ctx.db.query("auctionBids").withIndex("by_auction",(q)=>q.eq("auctionId",auction.auctionId)).collect());
    expect(bids).toHaveLength(1);
    expect(bids[0].status).toBe("leading");
  });

  it("reserves lot, accepts bid and settles transfer exactly once",async()=>{
    const {t,sellerToken,bidderToken,sellerId,bidderId}=await setup();
    const auction=await create(t,sellerToken);
    expect(await amount(t,sellerId)).toBe(80);
    const bid=await t.mutation(api.economy.placeAuctionBid,{
      teamToken:bidderToken,auctionId:auction.auctionId,amount:15,idempotencyKey:"auction-bid-first-001",
    });
    expect(await amount(t,bidderId)).toBe(85);
    await t.run(async(ctx)=>{
      const row=await ctx.db.get(auction.auctionId);
      if(!row) throw new Error("missing auction");
      await ctx.db.patch(row._id,{endsAt:Date.now()-1});
    });
    const closed=await t.mutation(internal.economy.closeAuction,{auctionId:auction.auctionId});
    expect(closed.status).toBe("sold");
    expect(await amount(t,sellerId)).toBe(95);
    expect(await amount(t,bidderId)).toBe(105);
    const retry=await t.mutation(internal.economy.closeAuction,{auctionId:auction.auctionId});
    expect(retry.duplicate).toBe(true);
    expect(await amount(t,sellerId)).toBe(95);
    expect(await amount(t,bidderId)).toBe(105);
    const state=await t.run(async(ctx)=>({
      auction:await ctx.db.get(auction.auctionId),
      bid:await ctx.db.get(bid.bidId),
    }));
    expect(state.auction?.status).toBe("sold");
    expect(state.bid?.status).toBe("won");
  });

  it("refunds an outbid participant and pays only the winning bid",async()=>{
    const {t,sellerToken,bidderToken,otherToken,sellerId,bidderId,otherId}=await setup();
    const auction=await create(t,sellerToken);
    await t.mutation(api.economy.placeAuctionBid,{teamToken:bidderToken,auctionId:auction.auctionId,amount:15,idempotencyKey:"auction-bid-outbid-001"});
    await t.mutation(api.economy.placeAuctionBid,{teamToken:otherToken,auctionId:auction.auctionId,amount:20,idempotencyKey:"auction-bid-outbid-002"});
    expect(await amount(t,bidderId)).toBe(100);
    expect(await amount(t,otherId)).toBe(80);
    await t.run(async(ctx)=>{
      const row=await ctx.db.get(auction.auctionId);
      if(!row) throw new Error("missing auction");
      await ctx.db.patch(row._id,{endsAt:Date.now()-1});
    });
    await t.mutation(internal.economy.closeAuction,{auctionId:auction.auctionId});
    expect(await amount(t,sellerId)).toBe(100);
    expect(await amount(t,otherId)).toBe(100);
    const bids=await t.run(async(ctx)=>ctx.db.query("auctionBids").withIndex("by_auction",(q)=>q.eq("auctionId",auction.auctionId)).collect());
    expect(bids.map((x)=>x.status).sort()).toEqual(["outbid","won"]);
  });

  it("returns the reserved lot when no one bids",async()=>{
    const {t,sellerToken,sellerId}=await setup();
    const auction=await create(t,sellerToken);
    expect(await amount(t,sellerId)).toBe(80);
    await t.run(async(ctx)=>{
      const row=await ctx.db.get(auction.auctionId);
      if(!row) throw new Error("missing auction");
      await ctx.db.patch(row._id,{endsAt:Date.now()-1});
    });
    const result=await t.mutation(internal.economy.closeAuction,{auctionId:auction.auctionId});
    expect(result.status).toBe("no_bids");
    expect(await amount(t,sellerId)).toBe(100);
  });

  it("rejects self-bids, underbids and bids without sufficient funds",async()=>{
    const {t,sellerToken,bidderToken,sellerId,bidderId}=await setup();
    const auction=await create(t,sellerToken);
    await expect(t.mutation(api.economy.placeAuctionBid,{
      teamToken:sellerToken,auctionId:auction.auctionId,amount:10,idempotencyKey:"auction-self-bid-001",
    })).rejects.toThrow("собственный лот");
    await expect(t.mutation(api.economy.placeAuctionBid,{
      teamToken:bidderToken,auctionId:auction.auctionId,amount:9,idempotencyKey:"auction-underbid-001",
    })).rejects.toThrow("Минимальная следующая ставка");
    await expect(t.mutation(api.economy.placeAuctionBid,{
      teamToken:bidderToken,auctionId:auction.auctionId,amount:101,idempotencyKey:"auction-no-funds-001",
    })).rejects.toThrow("Недостаточно средств");
    expect(await amount(t,sellerId)).toBe(80);
    expect(await amount(t,bidderId)).toBe(100);
  });


  it("extends the closing time for late bids, with a strict five-extension cap",async()=>{
    const {t,sellerToken,bidderToken,otherToken}=await setup();
    const auction=await create(t,sellerToken,Date.now()+20_000);
    const first=await t.mutation(api.economy.placeAuctionBid,{
      teamToken:bidderToken,auctionId:auction.auctionId,amount:10,idempotencyKey:"auction-late-bid-001",
    });
    expect(first.extended).toBe(true);
    let current=await t.run(async(ctx)=>ctx.db.get(auction.auctionId));
    expect(current?.extensionCount).toBe(1);
    expect((current?.endsAt??0)-Date.now()).toBeGreaterThan(55_000);
    for(let i=0;i<5;i++){
      await t.run(async(ctx)=>{
        const row=await ctx.db.get(auction.auctionId);
        if(!row) throw new Error("missing auction");
        await ctx.db.patch(row._id,{endsAt:Date.now()+20_000});
      });
      const result=await t.mutation(api.economy.placeAuctionBid,{
        teamToken:i%2===0?otherToken:bidderToken,auctionId:auction.auctionId,
        amount:15+i*5,idempotencyKey:`auction-late-bid-cap-${i}`,
      });
      if(i<4) expect(result.extended).toBe(true);
      else expect(result.extended).toBe(false);
    }
    current=await t.run(async(ctx)=>ctx.db.get(auction.auctionId));
    expect(current?.extensionCount).toBe(5);
  });

  it("does not close an auction when an earlier scheduled close runs before an anti-sniping extension",async()=>{
    const {t,sellerToken,bidderToken,sellerId,bidderId}=await setup();
    const auction=await create(t,sellerToken);
    const bid=await t.mutation(api.economy.placeAuctionBid,{
      teamToken:bidderToken,auctionId:auction.auctionId,amount:10,idempotencyKey:"auction-reschedule-bid-001",
    });
    expect(bid.extended).toBe(false);
    const extendedEnd=Date.now()+60_000;
    await t.run(async(ctx)=>{
      const row=await ctx.db.get(auction.auctionId);
      if(!row) throw new Error("missing auction");
      await ctx.db.patch(row._id,{endsAt:extendedEnd,extensionCount:1});
    });
    const early=await t.mutation(internal.economy.closeAuction,{auctionId:auction.auctionId});
    expect(early.rescheduled).toBe(true);
    const state=await t.run(async(ctx)=>ctx.db.get(auction.auctionId));
    expect(state?.status).toBe("open");
    expect(state?.endsAt).toBe(extendedEnd);
    expect(await amount(t,sellerId)).toBe(80);
    expect(await amount(t,bidderId)).toBe(90);
  });

  it("returns an idempotent bid result after the auction has closed",async()=>{
    const {t,sellerToken,bidderToken}=await setup();
    const auction=await create(t,sellerToken);
    const args={teamToken:bidderToken,auctionId:auction.auctionId,amount:10,idempotencyKey:"auction-closed-retry-001"};
    const first=await t.mutation(api.economy.placeAuctionBid,args);
    await t.run(async(ctx)=>{
      const row=await ctx.db.get(auction.auctionId);
      if(!row) throw new Error("missing auction");
      await ctx.db.patch(row._id,{endsAt:Date.now()-1});
    });
    await t.mutation(internal.economy.closeAuction,{auctionId:auction.auctionId});
    await t.run(async(ctx)=>{
      const game=await ctx.db.query("gameConfig").first();
      if(!game) throw new Error("missing game");
      await ctx.db.patch(game._id,{status:"finished"});
    });
    const retry=await t.mutation(api.economy.placeAuctionBid,args);
    expect(retry).toMatchObject({ok:true,duplicate:true,bidId:first.bidId});
  });


  it("shows recent bid history and the current team's outbid notification state",async()=>{
    const {t,sellerToken,bidderToken,otherToken}=await setup();
    const auction=await create(t,sellerToken);
    await t.mutation(api.economy.placeAuctionBid,{
      teamToken:bidderToken,auctionId:auction.auctionId,amount:15,idempotencyKey:"auction-history-bid-001",
    });
    await t.mutation(api.economy.placeAuctionBid,{
      teamToken:otherToken,auctionId:auction.auctionId,amount:20,idempotencyKey:"auction-history-bid-002",
    });
    const sellerView=await t.query(api.economy.listAuctions,{teamToken:sellerToken});
    const bidderView=await t.query(api.economy.listAuctions,{teamToken:bidderToken});
    const auctionForSeller=sellerView.find((row:any)=>row.id===auction.auctionId);
    const auctionForBidder=bidderView.find((row:any)=>row.id===auction.auctionId);
    expect(auctionForSeller?.recentBids).toHaveLength(2);
    expect(auctionForSeller?.recentBids).toContainEqual(expect.objectContaining({bidderName:"Перебивающий",amount:20,status:"leading"}));
    expect(auctionForBidder?.myBids).toContainEqual(expect.objectContaining({amount:15,status:"outbid"}));
    expect(auctionForBidder?.myLeadingBid).toBe(false);
    expect(auctionForBidder?.highestBidderName).toBe("Перебивающий");
  });

  it("does not allow an auction to outlive the game session",async()=>{
    const {t,sellerToken,sellerId}=await setup();
    await expect(t.mutation(api.economy.createAuction,{
      teamToken:sellerToken,lotResourceCode:"CAPITAL",lotAmount:20,
      bidResourceCode:"CAPITAL",startingBid:10,minIncrement:5,
      endsAt:Date.now()+2*60*60_000,idempotencyKey:"auction-after-game-end-001",
    })).rejects.toThrow("до окончания игры");
    expect(await amount(t,sellerId)).toBe(100);
  });

  it("does not create duplicate listings for an identical retry",async()=>{
    const {t,sellerToken,sellerId}=await setup();
    const fixedEnd=Date.now()+60_000;
    const first=await create(t,sellerToken,fixedEnd);
    const retry=await create(t,sellerToken,fixedEnd);
    expect(retry.duplicate).toBe(true);
    expect(retry.auctionId).toBe(first.auctionId);
    expect(await amount(t,sellerId)).toBe(80);
    const auctions=await t.run(async(ctx)=>ctx.db.query("auctions").collect());
    expect(auctions).toHaveLength(1);
  });

  it("allows the seller to cancel before the first bid and refunds the lot once",async()=>{
    const {t,sellerToken,sellerId}=await setup();
    const auction=await create(t,sellerToken);
    expect(await amount(t,sellerId)).toBe(80);
    const first=await t.mutation(api.economy.cancelAuction,{teamToken:sellerToken,auctionId:auction.auctionId});
    const retry=await t.mutation(api.economy.cancelAuction,{teamToken:sellerToken,auctionId:auction.auctionId});
    expect(first).toMatchObject({ok:true,duplicate:false,status:"cancelled"});
    expect(retry).toMatchObject({ok:true,duplicate:true,status:"cancelled"});
    expect(await amount(t,sellerId)).toBe(100);
  });

  it("rejects seller cancellation by another team and after a bid",async()=>{
    const {t,sellerToken,bidderToken,otherToken,sellerId,bidderId}=await setup();
    const auction=await create(t,sellerToken);
    await expect(t.mutation(api.economy.cancelAuction,{teamToken:otherToken,auctionId:auction.auctionId}))
      .rejects.toThrow("только продавец");
    await t.mutation(api.economy.placeAuctionBid,{
      teamToken:bidderToken,auctionId:auction.auctionId,amount:10,idempotencyKey:"auction-cancel-bid-001",
    });
    await expect(t.mutation(api.economy.cancelAuction,{teamToken:sellerToken,auctionId:auction.auctionId}))
      .rejects.toThrow("после первой ставки");
    expect(await amount(t,sellerId)).toBe(80);
    expect(await amount(t,bidderId)).toBe(90);
  });

  it("allows an admin to cancel an auction with bids and refunds the leading reserve",async()=>{
    const {t,sellerToken,bidderToken,otherToken,adminToken,sellerId,bidderId,otherId}=await setup();
    const auction=await create(t,sellerToken);
    await t.mutation(api.economy.placeAuctionBid,{
      teamToken:bidderToken,auctionId:auction.auctionId,amount:15,idempotencyKey:"auction-admin-cancel-001",
    });
    await t.mutation(api.economy.placeAuctionBid,{
      teamToken:otherToken,auctionId:auction.auctionId,amount:20,idempotencyKey:"auction-admin-cancel-002",
    });
    await expect(t.mutation(api.economy.adminCancelAuction,{
      adminToken:"invalid-admin-token-00000000000000000000000000000000",auctionId:auction.auctionId,
    })).rejects.toThrow("Административная сессия истекла или отозвана");
    const result=await t.mutation(api.economy.adminCancelAuction,{
      adminToken,auctionId:auction.auctionId,
    });
    expect(result).toMatchObject({ok:true,duplicate:false,status:"cancelled",refundedBids:1});
    expect(await amount(t,sellerId)).toBe(100);
    expect(await amount(t,bidderId)).toBe(100);
    expect(await amount(t,otherId)).toBe(100);
    const retry=await t.withIdentity({subject:"admin"}).mutation(api.economy.adminCancelAuction,{
      adminToken,auctionId:auction.auctionId,
    });
    expect(retry.duplicate).toBe(true);
    const state=await t.run(async(ctx)=>({
      auction:await ctx.db.get(auction.auctionId),
      bids:await ctx.db.query("auctionBids").withIndex("by_auction",(q)=>q.eq("auctionId",auction.auctionId)).collect(),
    }));
    expect(state.auction?.status).toBe("cancelled");
    expect(state.bids.map((bid)=>bid.status).sort()).toEqual(["outbid","refunded"]);
  });

});
