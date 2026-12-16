import {describe,expect,it} from "vitest";
import {makeProtocolCsv,protocolCsvCell,sortFinishRows,type FinishProtocolRow} from "./FinishProtocol";
const row=(team:string,rank:number|null,capital:number|null):FinishProtocolRow=>({
 team,teamId:team,rank,capital,capitalAtCutoff:capital,penalty:0,influence:null,pass:null,gps:{expected:null,passed:null,issuedAt:null,acceptedAt:null},
 claims:{words:null,puzzles:null,story:null,storyTotal:null,dossierSolved:null},capitalFlow:null,firstInfluence:null,itemSales:[],
});
describe("admin protocol presentation",()=>{
 it("sorts without changing official ranks or the source and keeps missing values last",()=>{
  const rows=[row("Команда 3",3,100),row("Команда 1",1,150),row("Команда 2",1,150),row("Ожидает",null,250),row("Без снимка",null,null)];
  expect(sortFinishRows(rows).map(x=>x.rank)).toEqual([1,1,3,null,null]);
  expect(sortFinishRows(rows,"capital","desc").map(x=>x.rank)).toEqual([null,1,1,3,null]);
  expect(sortFinishRows(rows,"capital","asc").at(-1)?.capital).toBeNull();
  expect(rows[0].rank).toBe(3);
 });
 it("exports a BOM, escapes quoted text and prevents formulas in team names",()=>{
  expect(makeProtocolCsv([row(" =1+1",1,150)])).toContain(`;"' =1+1";"150";`);
  expect(makeProtocolCsv([]).charCodeAt(0)).toBe(0xfeff);
  expect(protocolCsvCell("\tfoo")).toBe(`"'\tfoo"`);
  expect(protocolCsvCell('"x"')).toBe('"""x"""');
  expect(protocolCsvCell(-2)).toBe('"-2"');
 });
});
