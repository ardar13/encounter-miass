import {useEffect,useState} from "react";
import {useConvex} from "convex/react";
import {anyApi} from "convex/server";
import type {Coord} from "./cityModel";

export type Person={name:string,xy:Coord,accuracy:number,age:number};
type Snapshot={now:number,until:number,points:{lat:number,lon:number,at:number,name:string,accuracy:number}[]};
export function visiblePeople(s:Snapshot,elapsed:number):Person[]{
 const now=s.now+elapsed;
 if(elapsed<0||elapsed>=45000||now>=s.until)return [];
 return s.points.filter(p=>now-p.at<120000).map(p=>({name:p.name,accuracy:p.accuracy,age:Math.max(0,Math.floor((now-p.at)/1000)),xy:[p.lon,p.lat]}));
}
export function Squad({teamToken,playerToken,update}:{teamToken:string,playerToken:string,update:(value:Person[])=>void}){
 const client=useConvex();
 const [notice,setNotice]=useState("Получаем позиции…");
 useEffect(()=>{
  let seq=0,ended=false,data:Snapshot|undefined,requestAt=0;
  const clear=()=>{data=undefined;update([]);};
  function render(){
    if(!data)return;
    const age=Date.now()-requestAt;
    const people=visiblePeople(data,age);
    update(people);
    setNotice(age>=45000?"Связь прервана. Метки скрыты.":data.until<=data.now+age?"Командная карта доступна во время игры.":people.length?"Обновление каждые 30 с · нажмите позывной, чтобы приблизить":"Пока нет свежих меток команды.");
  }
  async function load(){
   const n=++seq;
   if(document.hidden||!navigator.onLine){clear();setNotice("Нет обновлений. Метки скрыты.");return;}
   const sent=Date.now();
   try{
    const response=await client.query(anyApi.players.squadPositions,{teamToken,playerToken});
    if(ended||seq!==n)return;
    data=response;requestAt=sent;render();
   }catch{if(!ended&&seq===n){clear();setNotice("Не удалось обновить позиции. Проверьте связь и профиль.");}}
  }
  void load();
  const a=setInterval(load,30000),b=setInterval(render,5000);
  document.addEventListener("visibilitychange",load);
  window.addEventListener("online",load);window.addEventListener("offline",load);
  return ()=>{ended=true;clearInterval(a);clearInterval(b);document.removeEventListener("visibilitychange",load);
   window.removeEventListener("online",load);window.removeEventListener("offline",load);};
 },[client,teamToken,playerToken,update]);
 return <p>{notice}</p>;
}
