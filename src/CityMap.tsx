import {relief} from "./lightCity";
import {useEffect,useRef,useState} from "react";
import L from "leaflet";
import {darkStyle,type Pin,type Coord} from "./cityModel";
import "./city.css";

let library:Promise<any>|undefined;
function loadGL(){
 const dir=(import.meta as any).env.BASE_URL+"ml-5.6.1/";
 if(!library)library=new Promise((ok,fail)=>{
   const css=document.createElement("link");css.rel="stylesheet";css.href=dir+"maplibre-gl.css";document.head.append(css);
   const js=document.createElement("script");js.src=dir+"maplibre-gl.js";
   js.onload=()=>ok((window as any).maplibregl);js.onerror=()=>{library=undefined;fail();};document.head.append(js);
 });
 return library;
}
import {Squad,type Person} from "./Squad";
type Props={teamToken:string,playerToken:string,mockName:string,pins:Pin[],selected:string|null,pick:(id:string)=>void,demo:boolean};
type Engine={focus:(xy:Coord)=>void,overview:()=>void,draw:()=>void,tilt:(on:boolean)=>void,locate:(xy:Coord)=>void};
export default function CityMap(props:Props){
 const node=useRef<HTMLDivElement>(null),engine=useRef<Engine|null>(null),latest=useRef(props);
 latest.current=props;
 const [flat,setFlat]=useState(false),[tilted,setTilted]=useState(props.demo),[info,setInfo]=useState(""),[gps,setGps]=useState("");
 const [ready,setReady]=useState(false),[reliefReady,setReliefReady]=useState(false),[fallbackCause,setFallbackCause]=useState("");
 const tilt=useRef(tilted);tilt.current=tilted;
 const [show,setShow]=useState(props.demo),[squad,setSquad]=useState<Person[]>([]);
 const demoCrew:Person[]=[{name:"Штурман",xy:[60.1044,55.0525],accuracy:12,age:8},{name:"Связист",xy:[60.108,55.0507],accuracy:21,age:24}];
 if(props.mockName)demoCrew.push({name:props.mockName+" · вы",xy:[60.1054,55.0513],accuracy:15,age:4});
 const people=show?(props.demo?demoCrew:props.playerToken?squad:[]):[];
 const crew=useRef<Person[]>([]);crew.current=people;
 const selected=props.pins.find(p=>p.id===props.selected);
 useEffect(()=>{
  let dead=false,dispose=()=>{},bad=0,loaded=false,falling=false;
  const root=node.current!;
  const fallback=(cause:string)=>{if(!dead&&!falling){falling=true;setFallbackCause(cause);setReady(false);setFlat(true);}};
  setReady(false);
  setReliefReady(false);
  const makePin=(p:Pin)=>{
   const b=document.createElement("button");b.type="button";b.className="cityPin";
   b.dataset.kind=p.done?"done":p.disabled?"off":p.busy?"busy":p.kind;
   b.textContent=p.done?"✓":String(p.n);
   b.setAttribute("aria-label",p.label);b.setAttribute("aria-pressed",String(p.id===latest.current.selected));
   b.onclick=e=>{e.stopPropagation();latest.current.pick(p.id);};return b;
  };
  const badge=(person:Person)=>{
   const label=document.createElement("span");
   label.className="crewPin";label.textContent="● "+person.name;
   label.title=person.name+" · ±"+person.accuracy+" м";
   return label;
  };
  const coords=()=>latest.current.pins.map(p=>p.xy);
  const position=()=>latest.current.pins.find(p=>p.id===latest.current.selected)?.xy;
  const marks:any[]=[];
  if(flat){
   const latlng=([x,y]:Coord):L.LatLngTuple=>[y,x];
   const map=L.map(root,{maxZoom:19,scrollWheelZoom:false,attributionControl:true});
   const tiles=L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
   tiles.on("tileerror",()=>{if(++bad>3&&!dead)setInfo("Подложка не загружена. Координаты доступны в списке точек.");});
   const light=relief(map,(m,drawn)=>{if(!dead){setInfo(m);setReliefReady(drawn);}});
   const overview=()=>map.fitBounds(coords().map(latlng),{padding:[36,36],maxZoom:16});
   const focus=(xy:Coord)=>map.setView(latlng(xy),17);
   let me:L.CircleMarker|undefined;
   engine.current={overview,focus,tilt:on=>{setTilted(on);light.toggle(on);},locate:xy=>{me?.remove();me=L.circleMarker(latlng(xy),{color:"white",fillColor:"#1482ff",fillOpacity:1,radius:8}).addTo(map);focus(xy);},
    draw:()=>{marks.splice(0).forEach(m=>m.remove());for(const p of latest.current.pins){
     const m=L.marker(latlng(p.xy),{keyboard:false,icon:L.divIcon({className:"cityWrap",html:makePin(p),iconSize:[32,32]})}).addTo(map);
     m.on("click",()=>latest.current.pick(p.id));marks.push(m);
    }
    for(const person of crew.current){
     marks.push(L.marker(latlng(person.xy),{interactive:false,keyboard:false,zIndexOffset:-500,icon:L.divIcon({className:"crewWrap",html:badge(person),iconSize:[0,0],iconAnchor:[0,0]})}).addTo(map));
    }}};
   overview();if(position())focus(position()!);engine.current.draw();setReady(true);if(tilt.current)light.toggle(true);else setInfo("");dispose=()=>{light.remove();map.remove();};
  }else{
   setInfo("Загружаем улицы Миасса…");
   const timeout=setTimeout(()=>{if(!loaded)fallback("3D-карта не загрузилась за 15 секунд.");},15000);
   dispose=()=>clearTimeout(timeout);
   loadGL().then(gl=>{
    if(dead||falling)return;
    const map=new gl.Map({container:root,
     center:[60.1065,55.0515],zoom:15.5,pitch:tilt.current?51:0,bearing:tilt.current?-18:0,maxPitch:65,maxZoom:19,attributionControl:{compact:true},pixelRatio:Math.min(2,window.devicePixelRatio||1)});
    dispose=()=>{clearTimeout(timeout);map.remove();};
    map.setStyle("https://tiles.openfreemap.org/styles/bright",{transformStyle:(_:any,next:any)=>darkStyle(next)});
    map.addControl(new gl.NavigationControl({visualizePitch:true}),"top-right");
    map.getCanvas().addEventListener("webglcontextlost",()=>fallback("Браузер потерял доступ к WebGL."));
    map.on("error",()=>{if(++bad>8)fallback("Не удалось загрузить данные 3D-карты.");});
    map.on("load",()=>{if(dead)return;loaded=true;bad=0;clearTimeout(timeout);setReady(true);setInfo("");});
    map.on("pitchend",()=>{if(!dead)setTilted(map.getPitch()>15);});
    const overview=()=>map.fitBounds(coords().reduce((bounds:any,xy)=>bounds.extend(xy),new gl.LngLatBounds()),{padding:55,maxZoom:16,duration:0,pitch:tilt.current?51:0,bearing:tilt.current?-18:0});
    const focus=(xy:Coord)=>map.easeTo({center:xy,zoom:Math.max(16.6,map.getZoom()),duration:450});
    let me:any;
    engine.current={focus,overview,tilt:on=>{
     map.easeTo({pitch:on?53:0,bearing:on?-20:0,zoom:on?Math.max(16,map.getZoom()):map.getZoom(),center:position()??map.getCenter(),duration:480});
    },draw:()=>{marks.splice(0).forEach(m=>m.remove());for(const p of latest.current.pins)marks.push(new gl.Marker({element:makePin(p)}).setLngLat(p.xy).addTo(map));for(const person of crew.current)marks.push(new gl.Marker({element:badge(person),anchor:"bottom-left"}).setLngLat(person.xy).addTo(map));},
    locate:xy=>{me?.remove();me=new gl.Marker({color:"#289aff"}).setLngLat(xy).addTo(map);focus(xy);}};
    if(!latest.current.demo)overview();
    if(position())focus(position()!);
    engine.current.draw();
   }).catch(()=>fallback("Не удалось запустить 3D. Браузер или драйвер могут не поддерживать WebGL."));
  }
  return ()=>{dead=true;engine.current=null;dispose();};
 },[flat]);
 const signature=JSON.stringify([props.pins,people.map(p=>[p.name,p.xy])]);
 useEffect(()=>{engine.current?.draw();},[signature,props.selected]);
 useEffect(()=>{if(selected)engine.current?.focus(selected.xy);},[props.selected]);
 function locate(){
   if(!navigator.geolocation){setGps("GPS недоступен");return;}
   setGps("Определяем положение…");
   navigator.geolocation.getCurrentPosition(({coords:c})=>{
    if(!engine.current)return;
    if(c.latitude<54||c.latitude>56||c.longitude<59||c.longitude>61){setGps("Вы за пределами района игры.");return;}
    engine.current.locate([c.longitude,c.latitude]);setGps("На этом экране · ±"+Math.round(c.accuracy)+" м");
   },()=>setGps("Геопозиция недоступна. Проверьте разрешение."),{enableHighAccuracy:true,timeout:10000});
 }
 return <div className="city">
  <div className="cityTools">
   <strong>МИАСС</strong>
   <button disabled={!ready} aria-pressed={!tilted} onClick={()=>engine.current?.tilt(false)}>2D</button>
   <button disabled={!ready} aria-pressed={tilted} onClick={()=>engine.current?.tilt(true)}>{flat?"Облегчённый объём":"3D"}</button>
   {flat&&<button onClick={()=>{tilt.current=true;setTilted(true);setFlat(false);}}>Повторить 3D</button>}
   <button disabled={!ready} onClick={()=>engine.current?.overview()}>Все точки</button>
   <small role="status">{!ready?"Загрузка карты":flat?(reliefReady?"Режим: облегчённый объём":"Режим: 2D (резерв)"):(tilted?"Режим: 3D":"Режим: 2D")}</small>
   {props.demo?<small>Учебные метки · выезжать не нужно</small>:<button onClick={locate}>Где я</button>}
  </div>
  {(props.demo||props.playerToken)&&<div className="crewBar">
   <button aria-pressed={show} onClick={()=>{setSquad([]);setShow(!show);}}>{show?"Скрыть команду":"Показать команду"}</button>
   {show&&people.map((p,i)=><button key={i} onClick={()=>engine.current?.focus(p.xy)}>{p.name} · ±{p.accuracy} м · {p.age} с</button>)}
   {show&&(props.demo?<p>Учебная команда · позиции условные</p>:<Squad teamToken={props.teamToken} playerToken={props.playerToken} update={setSquad}/>)}
  </div>}
  <div ref={node} className="citySurface" key={flat?"leaf":"gl"} aria-label="Карта Миасса"/>
  {flat&&tilted&&<small>© <a style={{color:"inherit"}} href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a> · <a style={{color:"inherit"}} href="https://openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> · OpenStreetMap</small>}
  {!flat&&ready&&tilted&&<small>На общем виде дома могут быть не видны. Выберите точку или приблизьте квартал.</small>}
  {flat&&fallbackCause&&<p>{fallbackCause}</p>}
  {info&&<p role="status">{info}</p>}{gps&&<p>{gps}</p>}
  {selected&&<button className="cityChoice" onClick={()=>document.querySelector(".layout .side")?.scrollIntoView({block:"start"})}>{selected.label} · Карточка ↓</button>}
  <div className="cityKey"><span>● Квитанция</span><span>● Задача</span><span>● Архив</span><span>● В пути</span><span>✓ Взято</span></div>
 </div>;
}