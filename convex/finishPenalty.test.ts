import {expect,it} from "vitest";
import {finishPenalty} from "./finishPenalty";
it("charges completed minutes, freezes on valid issuance, and caps a missing finish at 30",()=>{
 const start=1_000_000, end=start+30*60_000;
 expect(finishPenalty(start,end,start-1,null)).toBe(0);
 expect(finishPenalty(start,end,start+59_999,null)).toBe(0);
 expect(finishPenalty(start,end,start+60_000,null)).toBe(1);
 expect(finishPenalty(start,end,start+12*60_000+40_000,null)).toBe(12);
 expect(finishPenalty(start,end,end,start+12*60_000+40_000)).toBe(12);
 expect(finishPenalty(start,end,end,start+29*60_000+59_999)).toBe(29);
 expect(finishPenalty(start,end,end+1,null)).toBe(30);
 expect(finishPenalty(start,end,end+1,end)).toBe(30);
});
