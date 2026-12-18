import {describe,expect,it} from "vitest";
import {finishDisplay} from "./finishDisplay";
describe("02:00 capital display",()=>{
 const start=Date.UTC(2026,11,19,21),end=start+1_800_000;
 it("starts at 30:00 and subtracts only a full minute",()=>{
  expect(finishDisplay(start,start,end,null,120,false)).toEqual({remaining:"30:00",penalty:0,capital:120});
  expect(finishDisplay(start+59_999,start,end,null,120,false)).toMatchObject({penalty:0,capital:120});
  expect(finishDisplay(start+60_000,start,end,null,120,false)).toMatchObject({penalty:1,capital:119});
 });
 it("holds the actual finish as time continues or when returning",()=>{
  const arrived=start+760_000;
  expect(finishDisplay(start+1_678_000,start,end,arrived,120,false)).toEqual({remaining:"17:20",penalty:12,capital:108});
 });
 it("handles cutoff, missing snapshot and waiver",()=>{
  expect(finishDisplay(end+1_000,start,end,null,120,false)).toEqual({remaining:"00:00",penalty:30,capital:90});
  expect(finishDisplay(end+5_000,start,end,null,120,true)).toMatchObject({penalty:0,capital:120});
  expect(finishDisplay(start,start,end,null,null,false).capital).toBeNull();
 });
});
