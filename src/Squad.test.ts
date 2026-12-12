import {it,expect} from "vitest";
import {visiblePeople} from "./Squad";
it("expires positions using elapsed time and clears offline snapshots",()=>{
 const data={now:150000,until:300000,points:[{lat:55,lon:60,name:"Игрок",at:40000,accuracy:13}]};
 expect(visiblePeople(data,5000)[0]).toMatchObject({xy:[60,55],age:115});
 expect(visiblePeople(data,10000)).toEqual([]);
 expect(visiblePeople({...data,until:151000},1000)).toEqual([]);
 expect(visiblePeople({...data,now:50000},45000)).toEqual([]);
});