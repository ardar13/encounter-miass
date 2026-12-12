import {v} from "convex/values";
export const gameId="83309";
export const rowValidator=v.object({slot:v.number(),name:v.string(),tid:v.string()});
type Entry={slot:number,name:string,tid:string};
export function normalizeRoster(input:Entry[]){
 if(input.length!==8)throw Error("Нужно ровно восемь мест");
 const names=new Set<string>(),ids=new Set<string>();
 return input.map((r,i)=>{
  const name=r.name.trim().replace(/\s+/g," "),tid=r.tid.trim(),key=name.normalize("NFKC").toLowerCase();
  if(r.slot!==i+1)throw Error("Нарушена нумерация мест");
  if(i>=6&&!name&&!tid)return {slot:r.slot,name,tid};
  if(name.length<2||name.length>40||!/^\d{1,20}$/.test(tid)||tid.startsWith("0"))throw Error("Проверьте название и ID на месте "+r.slot);
  if(ids.has(tid)||names.has(key))throw Error("Повтор команды на месте "+r.slot);
  ids.add(tid);names.add(key);
  return {slot:r.slot,name,tid};
 });
}