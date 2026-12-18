import {it,expect} from "vitest";
import {darkStyle,pinsFor} from "./cityModel";
it("keeps test pins out of live play and does not mistake percentages for coordinates",()=>{
 const objects=[{_id:"a",x:20,y:10},{_id:"b",field:{latitude:55.1,longitude:60.2}}];
 const pins=pinsFor(objects,false,new Set(["b"]),()=>"");
 expect(pins).toHaveLength(1);
 expect(pins[0]).toMatchObject({xy:[60.2,55.1],done:true,n:2});
 expect(pinsFor(objects,true,new Set(),()=>"walking")[0].busy).toBe(true);
});
it("places one building layer below labels",()=>{
 const style=darkStyle({sources:{osm:{type:"vector"}},layers:[{type:"background"},{type:"symbol",layout:{"text-field":"name"}}]});
 expect(style.layers.map((l:any)=>l.type)).toEqual(["background","fill-extrusion","symbol"]);
});