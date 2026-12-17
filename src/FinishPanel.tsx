import {useCallback,useEffect,useRef,useState} from "react";
import {useMutation,useQuery} from "convex/react";
import {anyApi} from "convex/server";

type Target={latitude:number,longitude:number};
type Status={phase:"disabled"|"pending"|"gather"|"closed",expected:number|null,present:number,inside?:number,radius:number|null,code:string|null,cutoff:number|null,closes:number|null,rostered:boolean,target?:Target|null,penalty:number|null};
const time=(n:number|null)=>n===null?"—":new Date(n).toLocaleTimeString("ru-RU",{timeZone:"Asia/Yekaterinburg",hour:"2-digit",minute:"2-digit"});
type Props={teamToken:string,playerToken:string,onSetup:()=>void};
function FinishCodeModal({code,dismiss}:{code:string,dismiss:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 const [note,setNote]=useState("");
 useEffect(()=>{
  const dialog=ref.current;if(!dialog)return;
  if(typeof dialog.showModal==="function"){if(!dialog.open)dialog.showModal();}
  else dialog.setAttribute("open","");
  return ()=>{if(typeof dialog.close==="function"&&dialog.open)dialog.close();};
 },[]);
 return <dialog ref={ref} className="finish-code-dialog" aria-labelledby="finish-code-title" onCancel={e=>{e.preventDefault();dismiss();}}>
  <p className="eyebrow">ЗАДАНИЕ №3 / ФИНИШ</p>
  <h2 id="finish-code-title">Команда в сборе</h2>
  <p>Штраф остановлен. Один участник вводит этот код в третье задание Encounter до 02:30.</p>
  <code className="finish-code-value" tabIndex={0}>{code}</code>
  <div className="finish-code-actions">
   <button type="button" className="primary" onClick={async()=>{try{await navigator.clipboard.writeText(code);setNote("Код скопирован.");}catch{setNote("Выделите код и скопируйте вручную.");}}}>Скопировать код</button>
   <button type="button" onClick={dismiss}>Закрыть</button>
  </div>
  {note&&<p role="status">{note}</p>}
 </dialog>;
}

function FinishStatus({teamToken,playerToken,onSetup}:Props){
 const [tick,setTick]=useState(Date.now),[known,setKnown]=useState<Status>(),[auto,setAuto]=useState(false),[busy,setBusy]=useState(false),[note,setNote]=useState("");
 const inFlight=useRef(false),generation=useRef(0);
 const [dismissedCode,setDismissedCode]=useState<string|null>(null);
 const live=useQuery(anyApi.finish.status,teamToken?{teamToken,playerToken,clockTick:tick}:"skip") as Status|undefined;
 const check=useMutation(anyApi.finish.checkIn);
 useEffect(()=>{if(live)setKnown(live);},[live]);
 const s=live??known, gathering=s?.phase==="gather"&&(s.closes===null||tick<s.closes), code=gathering&&s?.rostered?s.code:null;
 const ready=Boolean(gathering&&s?.rostered&&playerToken&&teamToken&&!code);
 const end=s?.closes??null;
 const stop=useCallback(()=>{generation.current++;inFlight.current=false;setAuto(false);setBusy(false);},[]);
 useEffect(()=>{
  const refresh=()=>{setTick(Date.now());if(document.hidden)stop();};
  const id=window.setInterval(refresh,10_000);
  document.addEventListener("visibilitychange",refresh);window.addEventListener("pagehide",stop);
  return ()=>{generation.current++;window.clearInterval(id);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("pagehide",stop);};
 },[stop]);
 useEffect(()=>{if(!ready)stop();},[ready,stop]);
 const send=useCallback((quiet=false)=>{
  if(inFlight.current||!ready||document.hidden||(end!==null&&Date.now()>=end))return;
  if(!navigator.geolocation){stop();setNote("Браузер не определяет местоположение.");return;}
  const n=++generation.current;inFlight.current=true;setBusy(true);
  if(!quiet)setNote("Проверяем GPS…");
  const current=()=>n===generation.current&&!document.hidden&&(end===null||Date.now()<end);
  const release=()=>{if(n===generation.current){inFlight.current=false;setBusy(false);}};
  navigator.geolocation.getCurrentPosition(async ({coords,timestamp})=>{
   if(!current()){release();return;}
   try{
    const result=await check({teamToken,playerToken,latitude:coords.latitude,longitude:coords.longitude,accuracy:coords.accuracy,measuredAt:timestamp}) as Status;
    if(current()){setKnown(result);setTick(Date.now());setNote(result.code?"Код получен.":"GPS-отметка обновлена.");}
   }catch{if(current())setNote("Отметка не принята. Проверьте точность GPS и интернет, затем повторите.");}
   finally{release();}
  },err=>{if(current()){if(err.code===1){stop();setNote("Разрешите сайту доступ к геолокации и попробуйте снова.");}else setNote("GPS не определён. Попробуйте на открытом месте или отметьтесь вручную.");}release();},{enableHighAccuracy:true,maximumAge:0,timeout:10_000});
 },[check,end,playerToken,ready,stop,teamToken]);
 useEffect(()=>{if(!auto||!ready)return;const id=window.setInterval(()=>send(true),12_000);return()=>window.clearInterval(id);},[auto,ready,send]);
 useEffect(()=>{if(end===null||end<=Date.now())return;const id=window.setTimeout(()=>{stop();setTick(Date.now());},Math.max(0,end-Date.now()));return()=>window.clearTimeout(id);},[end,stop]);
 useEffect(()=>{const cutoff=s?.cutoff;if(!cutoff||cutoff<=Date.now())return;const id=window.setTimeout(()=>setTick(Date.now()),cutoff-Date.now());return()=>window.clearTimeout(id);},[s?.cutoff]);
 if(!s||s.phase==="disabled")return null;
 const t=gathering&&s.rostered?s.target:null;
 return <section id="team-finish" className="panel content" aria-label="Финиш">
  <div className="eyebrow">ЗАДАНИЕ №3 / ФИНИШ</div><h2>Сбор команды</h2>
  <p>Окно финиша: <b>{time(s.cutoff)}–{time(s.closes)}</b> по Миассу. Весь заявленный состав должен одновременно находиться в пределах <b>30 м</b> от точки.</p>
  {s.phase==="pending"&&<p>В 02:00 закончится уровень 1 и откроется уровень 2 «Финиш: сбор команды». Здесь появятся координаты сбора. После этого за каждую полную минуту до выдачи GPS-кода из зачёта вычитается 1 капитал. Планируйте маршрут заранее.</p>}
  {(s.phase==="closed"||(s.phase==="gather"&&!gathering))&&<p>Приём отметок завершён.</p>}
  {s.rostered&&s.penalty!=null&&<p><b>Штраф за время сбора: {s.penalty} капитала.</b> {code?"Штраф зафиксирован.":gathering?"Минус 1 за каждую полную минуту до выдачи кода.":"Окно сбора закрыто."}</p>}
  {t&&<p><b>Точка сбора</b> · <a target="_blank" rel="noopener noreferrer" href={"https://yandex.ru/maps/?pt="+t.longitude+","+t.latitude+"&z=18"}>Открыть на карте</a> · {t.latitude.toFixed(5)}, {t.longitude.toFixed(5)}</p>}
  {gathering&&s.rostered&&s.expected!==null&&<p>Отметилось <b>{s.present} из {s.expected}</b>. В зоне: <b>{s.inside??0} из {s.expected}</b>.</p>}
  {code&&<div className="notice" role="status"><strong>Финишный код команды: <code>{code}</code></strong><p>Код одинаковый для всей команды. Один из участников вводит его в поле «Ответ» задания №3 Encounter.</p><button type="button" onClick={()=>setDismissedCode(null)}>Показать код крупно</button></div>}
  {code&&dismissedCode!==code&&<FinishCodeModal code={code} dismiss={()=>setDismissedCode(code)}/>}
  {gathering&&!playerToken&&<button type="button" className="primary" onClick={onSetup}>Открыть личный профиль</button>}
  {gathering&&playerToken&&!s.rostered&&<p>Профиля нет в заявленном составе. Обратитесь к организатору.</p>}
  {ready&&<><p>Подтвердите GPS со своего телефона. Автоматическая проверка работает только в открытой вкладке после вашего нажатия и прекращается при уходе из неё.</p>
   <button type="button" className="primary" onClick={()=>{if(auto){stop();setNote("GPS-проверка остановлена.");}else{setAuto(true);send();}}}>{auto?"Остановить GPS-проверку":"Начать GPS-проверку"}</button>{" "}
   <button type="button" disabled={busy} onClick={()=>send()}>{busy?"Проверяем…":"Проверить GPS сейчас"}</button>
  </>}
  {note&&gathering&&!code&&<p role="status">{note}</p>}
 </section>;
}
export default function FinishPanel(p:Props){return <FinishStatus key={JSON.stringify([p.teamToken,p.playerToken])} {...p}/>;}
