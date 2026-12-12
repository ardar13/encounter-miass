import {describe,it,expect} from "vitest";
import {training,phase,opening,finish} from "./practice";
describe("Independent classroom",()=>{
 it("opens 21:00 and closes at 22:00 Miass",()=>{
  expect(new Date(opening).toISOString()).toBe("2026-12-19T16:00:00.000Z");
  expect(phase(opening-1)).toBe("wait");expect(phase(opening)).toBe("train");
  expect(phase(finish-1)).toBe("train");expect(phase(finish)).toBe("play");
 });
 it("isolates training, retries and balances",()=>{
  const a=training(),b=training(),args={objectId:"0",fieldCode:"касса"};
  expect(()=>a.act("claimObject",{...args,fieldCode:"wrong"})).toThrow();
  a.act("claimObject",args);expect(a.act("claimObject",args).duplicate).toBe(true);
  a.act("purchaseStoreItem",{});a.act("exchangeAtBank",{amountIn:10});
  expect(a.read("myEconomy").resources[0].amount).toBe(96);
  expect(a.read("myInventory")).toHaveLength(1);
  expect(b.read("myEconomy").resources[0].amount).toBe(100);
  expect(b.read("myInventory")).toHaveLength(0);
  expect(()=>a.act("shareMyLocation",{})).toThrow();
 });
 it("returns escrow, accepts simulated offers and saves a local dossier",()=>{
   const a=training();
   a.act("createTradeOffer",{offeredResources:[{resourceCode:"CAPITAL",amount:8}],requestedResources:[{resourceCode:"PASS",amount:1}]});
   a.act("cancelTradeOffer",{offerId:a.read("listMyTradeOffers").outgoing[0]._id});
   a.act("respondToTradeOffer",{decision:"accept"});
   a.act("placeAuctionBid",{auctionId:"sample",amount:5});
   expect(a.read("myEconomy").resources[0].amount).toBe(90);
   a.act("submitEvidence",{claim:"Проверка описи",evidenceLootIds:[]});
   expect(a.read("mapDiagnostics").history).toHaveLength(1);
 });
});