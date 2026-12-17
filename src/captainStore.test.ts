import {expect,it} from "vitest";
import {training} from "./practice";
const balances=(a:ReturnType<typeof training>)=>a.read("myEconomy").resources.map((r:{amount:number})=>r.amount);
it("plays the captain exchange chain and records it once",()=>{
 const a=training(true), buy=(catalogItemId:string,idempotencyKey:string)=>a.act("purchaseStoreItem",{catalogItemId,idempotencyKey});
 expect(balances(a)).toEqual([100,5,1]);
 expect(()=>buy("redeem-passes","z")).toThrow("Недостаточно");
 expect(a.read("listMyStorePurchases")).toHaveLength(0);
 buy("influence-pass","a"); buy("influence-pass","b");
 expect(buy("influence-pass","b")).toMatchObject({duplicate:true});
 expect(balances(a)).toEqual([100,1,3]);
 buy("redeem-passes","c");
 expect(balances(a)).toEqual([110,1,0]);
 expect(a.read("listMyStorePurchases")).toHaveLength(3);
 expect(a.read("listStoreCatalog").map((x:{remaining:number})=>x.remaining)).toEqual([3,1,1]);
});
it("enforces independent limits and does not change the legacy sandbox",()=>{
 const a=training(true), buy=(catalogItemId:string)=>a.act("purchaseStoreItem",{catalogItemId});
 a.act("exchangeAtBank",{amountIn:20});
 for(let i=0;i<3;i++){buy("ticket");buy("influence-pass");}
 for(let i=0;i<2;i++) buy("redeem-passes");
 expect(balances(a)).toEqual([88,9,1]);
 for(const id of ["ticket","influence-pass","redeem-passes"])expect(()=>buy(id)).toThrow("Лимит");
 expect(training().read("listStoreCatalog")).toHaveLength(1);
 expect(()=>training().act("purchaseStoreItem",{catalogItemId:"influence-pass"})).toThrow("Товар не найден");
});
