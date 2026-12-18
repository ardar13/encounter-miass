import {useCallback,useEffect,useRef,useState} from "react";
import {useMutation,useQuery} from "convex/react";
import {anyApi} from "convex/server";
import {clearFinishConsent,fingerprint,readFinishConsent,saveFinishConsent} from "./gpsResume";
import {finishDisplay} from "./finishDisplay";

type Target={latitude:number,longitude:number};
type Status={phase:"disabled"|"pending"|"gather"|"closed",expected:number|null,present:number,inside?:number,radius:number|null,code:string|null,cutoff:number|null,closes:number|null,rostered:boolean,target?:Target|null,penalty:number|null;unifiedFinish?:boolean;gpsWaived?:boolean;capitalAtCutoff?:number|null;finishCapital?:number|null;issuedAt?:number|null;finishMethod?:"gps"|"manual"|null};
const time=(n:number|null)=>n===null?"—":new Date(n).toLocaleTimeString("ru-RU",{timeZone:"Asia/Yekaterinburg",hour:"2-digit",minute:"2-digit"});
type Props={teamToken:string,playerToken:string,onSetup:()=>void;serverTime:number};
function FinishCodeModal({code,dismiss,unified,capital}:{code:string,dismiss:()=>void,unified:boolean,capital:number|null}){
 const ref=useRef<HTMLDialogElement>(null);
 const [note,setNote]=useState("");
 useEffect(()=>{
  const dialog=ref.current;if(!dialog)return;
  if(typeof dialog.showModal==="function"){if(!dialog.open)dialog.showModal();}
  else dialog.setAttribute("open","");
  return ()=>{if(typeof dialog.close==="function"&&dialog.open)dialog.close();};
 },[]);
 return <dialog ref={ref} className="finish-code-dialog" aria-labelledby="finish-code-title" onCancel={e=>{e.preventDefault();dismiss();}}>
  <p className="eyebrow">ФИНИШ</p>
  <h2 id="finish-code-title">Команда в сборе</h2>
  <p>{capital===null?"Штраф остановлен.":`Итог: ${capital} капитала.`} {unified?"Капитан вводит этот код в поле ответа под приложением. Код для закрытия второго задания выдаст организатор.":"Введите код в поле ответа задания Encounter."}</p>
  <code className="finish-code-value" tabIndex={0}>{code}</code>
  <div className="finish-code-actions">
   <button type="button" className="primary" onClick={async()=>{try{await navigator.clipboard.writeText(code);setNote("Код скопирован.");}catch{setNote("Выделите код и скопируйте вручную.");}}}>Скопировать код</button>
   <button type="button" onClick={dismiss}>Закрыть</button>
  </div>
  {note&&<p role="status">{note}</p>}
 </dialog>;
}

function FinishStatus({teamToken,playerToken,onSetup,serverTime}:Props){
 const [tick,setTick]=useState(Date.now),[known,setKnown]=useState<Status>(),[auto,setAuto]=useState(false),[busy,setBusy]=useState(false),[note,setNote]=useState("");
 const inFlight=useRef(false),generation=useRef(0),scope=useRef("");
 const clock=useRef(serverTime);clock.current=serverTime;
 const [dismissedCode,setDismissedCode]=useState<string|null>(null);
 const live=useQuery(anyApi.finish.status,teamToken?{teamToken,playerToken,clockTick:tick}:"skip") as Status|undefined;
 const check=useMutation(anyApi.finish.checkIn);
 useEffect(()=>{if(live)setKnown(live);},[live]);
 const s=live??known, gathering=s?.phase==="gather"&&(s.closes===null||serverTime<s.closes), code=gathering&&s?.rostered?s.code:null;
 const ready=Boolean(gathering&&s?.rostered&&playerToken&&teamToken&&!code);
 const end=s?.closes??null;
 const invalidate=useCallback(()=>{generation.current++;inFlight.current=false;setBusy(false);},[]);
 const stop=useCallback(()=>{invalidate();setAuto(false);},[invalidate]);
 const disable=useCallback(()=>{clearFinishConsent(scope.current);stop();},[stop]);
 useEffect(()=>{
  if(!ready||!s?.unifiedFinish||end===null)return;
  let alive=true;
  void fingerprint("gps",teamToken,playerToken).then(key=>{
   if(!alive)return;
   scope.current=key;
   if(readFinishConsent(key,end,clock.current))setAuto(true);
  });
  return()=>{alive=false;};
 },[ready,s?.unifiedFinish,end,playerToken,teamToken]);
 useEffect(()=>{
  const refresh=()=>{setTick(Date.now());if(document.hidden)invalidate();};
  const id=window.setInterval(refresh,10_000);
  document.addEventListener("visibilitychange",refresh);window.addEventListener("pagehide",invalidate);
  return ()=>{generation.current++;window.clearInterval(id);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("pagehide",invalidate);};
 },[invalidate]);
 useEffect(()=>{if(!ready)stop();},[ready,stop]);
 const send=useCallback((quiet=false)=>{
  if(inFlight.current||!ready||document.hidden||(end!==null&&clock.current>=end))return;
  if(!navigator.geolocation){stop();setNote("Браузер не определяет местоположение.");return;}
  const n=++generation.current;inFlight.current=true;setBusy(true);
  if(!quiet)setNote("Проверяем GPS…");
  const current=()=>n===generation.current&&!document.hidden&&(end===null||clock.current<end);
  const release=()=>{if(n===generation.current){inFlight.current=false;setBusy(false);}};
  navigator.geolocation.getCurrentPosition(async ({coords,timestamp})=>{
   if(!current()){release();return;}
   try{
    const result=await check({teamToken,playerToken,latitude:coords.latitude,longitude:coords.longitude,accuracy:coords.accuracy,measuredAt:timestamp}) as Status;
    if(current()){setKnown(result);setTick(Date.now());setNote(result.code?"Код получен.":"GPS-отметка обновлена.");}
   }catch{if(current())setNote("Отметка не принята. Проверьте точность GPS и интернет, затем повторите.");}
   finally{release();}
  },err=>{if(current()){if(err.code===1){disable();setNote("Разрешите сайту доступ к геолокации и попробуйте снова.");}else setNote("GPS не определён. Попробуйте на открытом месте или обратитесь к организатору.");}release();},{enableHighAccuracy:true,maximumAge:0,timeout:10_000});
 },[check,disable,end,playerToken,ready,stop,teamToken]);
 useEffect(()=>{
  if(!auto||!ready)return;
  const resume=()=>{if(!document.hidden)send(true);};
  resume();const id=window.setInterval(resume,12_000);
  document.addEventListener("visibilitychange",resume);
  return()=>{window.clearInterval(id);document.removeEventListener("visibilitychange",resume);};
 },[auto,ready,send]);
 useEffect(()=>{if(end===null||end<=clock.current)return;const id=window.setTimeout(()=>{stop();setTick(Date.now());},Math.max(0,end-clock.current));return()=>window.clearTimeout(id);},[end,stop]);
 useEffect(()=>{const cutoff=s?.cutoff;if(!cutoff||cutoff<=clock.current){setTick(Date.now());return;}const id=window.setTimeout(()=>setTick(Date.now()),cutoff-clock.current);return()=>window.clearTimeout(id);},[s?.cutoff]);
 if(!s||s.phase==="disabled")return null;
 const t=gathering&&s.rostered?s.target:null;
 const display=s.unifiedFinish&&s.cutoff!==null&&end!==null&&serverTime>=s.cutoff
  ?finishDisplay(serverTime,s.cutoff,end,s.issuedAt??null,s.capitalAtCutoff??null,Boolean(s.gpsWaived)):null;
 return <section id="team-finish" className="panel content" aria-label="Финиш">
  <div className="eyebrow">ФИНИШ</div><h2>Сбор команды</h2>
  <p>Окно финиша: <b>{time(s.cutoff)}–{time(s.closes)}</b> по Миассу. Весь заявленный состав должен одновременно находиться в пределах <b>30 м</b> от точки.</p>
  {s.phase==="pending"&&<p>{s.unifiedFinish?"В 02:00 сбор и торговля закроются. Координаты и таймер появятся здесь. Не закрывайте приложение.":"В 02:00 закончится уровень 1 и откроется уровень финиша."} До подтверждения сбора за каждую полную минуту снимается 1 капитал.</p>}
  {(s.phase==="closed"||(s.phase==="gather"&&!gathering))&&<p>Приём отметок завершён.</p>}
  {display&&<div className="notice">
   {gathering&&!s.issuedAt&&<p><b>До закрытия финиша: </b><strong role="timer" style={{fontVariantNumeric:"tabular-nums",fontSize:"1.55em"}}>{display.remaining}</strong></p>}
   {display.capital===null?<p>Фиксируем капитал на 02:00…</p>:s.issuedAt?<p><b>Итог: {display.capital} капитала</b> · {s.finishMethod==="manual"?"подтверждено организатором":"команда в сборе"}</p>:<p><b>Ваш капитал: {display.capital} из {s.capitalAtCutoff}</b></p>}
   <p>{s.gpsWaived?"Финишный штраф отменён для всех команд.":s.issuedAt?`Штраф зафиксирован: ${display.penalty}.`:"Минус 1 капитал за каждую полную минуту до подтверждения сбора."}</p>
  </div>}
  {!display&&s.rostered&&s.penalty!=null&&<p><b>Штраф за время сбора: {s.penalty} капитала.</b> {code?"Штраф зафиксирован.":gathering?"Минус 1 за каждую полную минуту до выдачи кода.":"Окно сбора закрыто."}</p>}
  {t&&<p><b>Точка сбора</b> · <a target="_blank" rel="noopener noreferrer" href={"https://yandex.ru/maps/?pt="+t.longitude+","+t.latitude+"&z=18"}>Открыть на карте</a> · {t.latitude.toFixed(5)}, {t.longitude.toFixed(5)}</p>}
  {gathering&&s.rostered&&s.expected!==null&&<p>Отметилось <b>{s.present} из {s.expected}</b>. В зоне: <b>{s.inside??0} из {s.expected}</b>.</p>}
  {code&&<div className="notice" role="status"><strong>Финишный код команды: <code>{code}</code></strong><p>Код одинаковый для всей команды. {s.unifiedFinish?"Капитан вводит его в поле ответа под приложением (задание 1).":"Введите его в поле ответа задания Encounter."}</p><button type="button" onClick={()=>setDismissedCode(null)}>Показать код крупно</button></div>}
  {code&&dismissedCode!==code&&<FinishCodeModal code={code} dismiss={()=>setDismissedCode(code)} unified={Boolean(s.unifiedFinish)} capital={display?.capital??null}/>}
  {gathering&&!playerToken&&<button type="button" className="primary" onClick={onSetup}>Открыть личный профиль</button>}
  {gathering&&playerToken&&!s.rostered&&<p>Профиля нет в заявленном составе. Обратитесь к организатору.</p>}
  {ready&&<><p>Подтвердите GPS со своего телефона. Автоматическая проверка работает, пока вкладка открыта и видна. Если GPS не работает в точке сбора, обратитесь к организатору.</p>
   <button type="button" className="primary" onClick={()=>{if(auto){disable();setNote("GPS-проверка остановлена.");}else{setAuto(true);if(s.unifiedFinish&&end!==null)void fingerprint("gps",teamToken,playerToken).then(key=>{scope.current=key;saveFinishConsent(key,end);});}}}>{auto?"Остановить GPS-проверку":"Начать GPS-проверку"}</button>{" "}
   <button type="button" disabled={busy} onClick={()=>send()}>{busy?"Проверяем…":"Проверить GPS сейчас"}</button>
  </>}
  {note&&gathering&&!code&&<p role="status">{note}</p>}
 </section>;
}
export default function FinishPanel(p:Props){return <FinishStatus key={JSON.stringify([p.teamToken,p.playerToken])} {...p}/>;}
