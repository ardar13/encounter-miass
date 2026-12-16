import L from "leaflet";
type Shape={rings:number[][][],h:number};
type Decode=(data:ArrayBuffer,x:number,y:number,z:number)=>Shape[];
let decoder:Promise<Decode>|undefined;
function loadDecoder(){
 if(!decoder)decoder=new Promise((ok,fail)=>{
   const s=document.createElement("script");s.src=(import.meta as any).env.BASE_URL+"ml-5.6.1/footprints.js";
   s.onload=()=>ok((window as any).miassShapes);s.onerror=()=>{decoder=undefined;fail();};document.head.appendChild(s);
 });
 return decoder;
}
export function relief(map:L.Map,status:(message:string,drawn:boolean)=>void){
 const canvas=document.createElement("canvas");
 canvas.style.cssText="position:absolute;top:0;left:0;pointer-events:none";
 map.getPanes().overlayPane.appendChild(canvas);
 const ctx=canvas.getContext("2d")!;
 const cache=new Map<string,Shape[]>();
 let active=false,epoch=0,url="",abort=new AbortController();
 function clear(){epoch++;abort.abort();canvas.width=0;}
 async function paint(){
  clear();if(!active)return;
  status("Загружаем контуры…",false);
  if(map.getZoom()<15){status("Приблизьте квартал, чтобы увидеть объёмные дома.",false);return;}
  const id=epoch;
  abort=new AbortController();const signal=abort.signal;
  try{
   const decode=await loadDecoder();
   if(signal.aborted)return;
   if(!url){
    const res=await fetch("https://tiles.openfreemap.org/planet",{signal});
    const template=(await res.json()).tiles[0];
    if(!template.startsWith("https://tiles.openfreemap.org/"))throw Error();
    url=template;
   }
   if(signal.aborted)return;
   const box=map.getBounds(),z=14,a=map.project(box.getNorthWest(),z).divideBy(256).floor(),b=map.project(box.getSouthEast(),z).divideBy(256).floor();
   async function load(x:number,y:number){
    const key=x+"/"+y;
    if(cache.has(key))return cache.get(key)!;
    const data=await fetch(url.replace("{z}",String(z)).replace("{x}",String(x)).replace("{y}",String(y)),{signal});
    if(!data.ok)throw Error();
    const shapes=decode(await data.arrayBuffer(),x,y,z);
    if(cache.size>=20)cache.delete(cache.keys().next().value!);
    cache.set(key,shapes);return shapes;
   }
   const jobs:Promise<Shape[]>[]=[];
   for(let x=a.x;x<=b.x;x++)for(let y=a.y;y<=b.y;y++)jobs.push(load(x,y));
   const results=await Promise.allSettled(jobs);
   if(epoch!==id)return;
   const size=map.getSize(),dpr=Math.min(devicePixelRatio,2);
   L.DomUtil.setPosition(canvas,map.containerPointToLayerPoint([0,0]));
   canvas.width=size.x*dpr;canvas.height=size.y*dpr;
   canvas.style.width=size.x+"px";canvas.style.height=size.y+"px";ctx.scale(dpr,dpr);
   const shapes=results.flatMap(r=>r.status==="fulfilled"?r.value:[]);
   const seen=new Set<string>();
   const blocks=shapes.map(({rings,h})=>{
    const paths=rings.map(r=>r.map(([x,y])=>map.latLngToContainerPoint([y,x])));
    const rect=L.bounds(paths[0]);
    return {paths,h,rect};
   }).filter(({rect})=>rect.intersects(L.bounds([0,0],[size.x,size.y]))).sort((a,b)=>a.rect.max!.y-b.rect.max!.y);
   for(const {paths,h,rect} of blocks){
    const key=rect.min!.toString()+rect.max!.toString();
    if(seen.has(key)||rect.getSize().x<3)continue;
    seen.add(key);
    const dy=Math.min(56,Math.max(3,h*2**(map.getZoom()-16)*0.46)),dx=dy*.38;
    for(const ring of paths)for(let i=1;i<ring.length;i++){
     const a=ring[i-1],b=ring[i];ctx.fillStyle=a.x>b.x?"#463929":"#243545";
     ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(b.x+dx,b.y-dy);ctx.lineTo(a.x+dx,a.y-dy);ctx.closePath();ctx.fill();
    }
    ctx.beginPath();
    for(const ring of paths){ring.forEach((v,i)=>i?ctx.lineTo(v.x+dx,v.y-dy):ctx.moveTo(v.x+dx,v.y-dy));ctx.closePath();}
    ctx.fillStyle=h>15?"#977444":"#485664";ctx.fill("evenodd");ctx.strokeStyle="#d0a864";ctx.lineWidth=.85;ctx.stroke();
   }
   status(seen.size?"Облегчённый объём · высоты ориентировочные":results.some(r=>r.status==="rejected")?"Контуры недоступны. Работает 2D.":"Для этого участка нет контуров.",seen.size>0);
  }catch{if(epoch===id)status("Контуры недоступны. Работает 2D.",false);}
 }
 function toggle(on:boolean){active=on;if(on){status("Загружаем контуры…",false);if(map.getZoom()<15)map.setZoom(16);else void paint();}else{clear();status("",false);}}
 map.on("movestart",clear).on("moveend resize",paint);
 return {toggle,remove(){clear();map.off("movestart",clear).off("moveend resize",paint);canvas.remove();}};
}