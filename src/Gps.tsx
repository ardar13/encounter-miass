import {useEffect,useRef,useState} from "react";
import {useMutation} from "convex/react";
import {anyApi} from "convex/server";
import {clearLease,fingerprint,readLease,saveLease} from "./gpsResume";

type Props={playerToken:string;teamToken:string;ready:boolean;shared:boolean;showSetup:boolean}
type Phase="idle"|"acquiring"|"sent"|"paused";
export default function Gps({playerToken,teamToken,ready,shared,showSetup}:Props){
  const begin=useMutation(anyApi.players.beginGps);
  const send=useMutation(anyApi.players.shareMyLocation);
  const stop=useMutation(anyApi.players.stopSharingLocation);
  const active=useRef("");
  const scope=useRef("");
  const [run,setRun]=useState("");
  const [status,setStatus]=useState("");
  const [deadline,setDeadline]=useState(0);
  const [phase,setPhase]=useState<Phase>("idle");
  const [busyStart,setBusyStart]=useState(false);
  const disabledLocally=useRef(false);
  function finish(msg:string,force=false){
    const old=active.current;
    disabledLocally.current=true;clearLease(scope.current);
    active.current="";setRun("");setBusyStart(false);setDeadline(0);setPhase("idle");setStatus(msg);
    if((old||force)&&playerToken)void stop({playerToken,...(old?{run:old}:{})}).catch(()=>{
      if(!active.current)setStatus("На этом устройстве GPS остановлен. Сервер не подтвердил удаление точки.");
    });
  }
  useEffect(()=>{
    if(!ready||!teamToken||!playerToken)return;
    let cancelled=false;
    void fingerprint("gps",teamToken,playerToken).then(value=>{
      if(cancelled)return;
      scope.current=value;
      if(disabledLocally.current||active.current||!value)return;
      const saved=readLease(value);
      if(!saved)return;
      active.current=saved.run;setRun(saved.run);setDeadline(saved.until);
      setPhase("acquiring");setStatus("Восстанавливаем GPS. Ждём новую точку…");
    });
    return ()=>{cancelled=true;};
  },[ready,teamToken,playerToken]);
  async function start(){
    if(!ready||active.current)return;
    if(!navigator.geolocation||!window.isSecureContext){setStatus("Геолокация недоступна в этом браузере.");return;}
    const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
    disabledLocally.current=false;active.current=id;setRun(id);setBusyStart(true);setPhase("acquiring");setStatus("Проверяем время игры…");
    try{
      const data=await begin({playerToken,teamToken,run:id});
      if(active.current!==id)return;
      const until=Date.now()+data.endsAt-data.serverNow;
      setDeadline(until);setBusyStart(false);setStatus("Ждём свежую точку GPS…");
      const key=scope.current||await fingerprint("gps",teamToken,playerToken);
      if(active.current===id){scope.current=key;saveLease({scope:key,run:id,until});}
    }catch{if(active.current===id)finish("Проверьте время игры, подключение и профиль.");}
  }
  useEffect(()=>{
    if(!run||!deadline)return;
    if(!ready){finish("Профиль изменился.");return;}
    let closed=false,suspended=false,busy=false,last=0,epoch=0;
    const valid=()=>!closed&&active.current===run;
    const waiting=(msg:string)=>{setPhase("acquiring");setStatus(msg);};
    const tick=()=>{
      if(!valid())return;
      if(Date.now()>=deadline){finish("Время игры вышло.");return;}
      if(document.hidden||suspended||busy||Date.now()-last<29500)return;
      if(!navigator.onLine){waiting("Нет сети. Ждём подключения.");return;}
      if(!navigator.geolocation){finish("Геолокация недоступна в этом браузере.");return;}
      const turn=epoch;
      busy=true;last=Date.now();
      navigator.geolocation.getCurrentPosition(async p=>{
        if(!valid()||suspended||document.hidden||turn!==epoch||Date.now()>=deadline){busy=false;return;}
        if(p.coords.accuracy>1000||p.coords.accuracy<=0){waiting("Низкая точность. Ждём следующего измерения.");busy=false;return;}
        try{
          await send({playerToken,teamToken,run,latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,measuredAt:p.timestamp});
          if(valid()&&!suspended&&!document.hidden&&turn===epoch){setPhase("sent");setStatus("Сервер принял точку в "+new Date().toLocaleTimeString("ru-RU")+" · ±"+Math.round(p.coords.accuracy)+" м");}
        }catch(e){if(valid()&&!suspended&&!document.hidden&&turn===epoch){
          if(/остановлен|отозван|отключена|активной игры/i.test(String(e)))finish("Сеанс GPS закрыт. Включите передачу снова.");
          else waiting("Точка не принята. Повторим автоматически.");
        }}finally{busy=false;}
      },e=>{
        busy=false;if(!valid()||suspended||document.hidden||turn!==epoch)return;
        if(e.code===1)finish("Браузер не разрешил геолокацию. Проверьте разрешение для игры.");
        else waiting("Нет сигнала GPS. Повторим автоматически.");
      },{enableHighAccuracy:true,maximumAge:0,timeout:14000});
    };
    const pause=()=>{epoch++;setPhase("paused");setStatus("Координаты не отправляются, пока игра скрыта.");};
    const resume=()=>{epoch++;last=0;waiting("Ждём новую точку GPS…");tick();};
    const visible=()=>{if(document.hidden)pause();else resume();};
    const hide=()=>{suspended=true;pause();};
    const show=(event:PageTransitionEvent)=>{if(event.persisted||suspended){suspended=false;if(!document.hidden)resume();}};
    const online=()=>{if(!document.hidden&&!suspended)resume();};
    const offline=()=>{if(!document.hidden&&!suspended)waiting("Нет сети. Ждём подключения.");};
    const timer=window.setInterval(tick,4000);
    document.addEventListener("visibilitychange",visible);
    window.addEventListener("pagehide",hide);window.addEventListener("pageshow",show);
    window.addEventListener("online",online);window.addEventListener("offline",offline);
    if(document.hidden)pause();else tick();
    return ()=>{closed=true;window.clearInterval(timer);document.removeEventListener("visibilitychange",visible);window.removeEventListener("pagehide",hide);window.removeEventListener("pageshow",show);window.removeEventListener("online",online);window.removeEventListener("offline",offline);};
  },[run,deadline,ready,playerToken,teamToken,send,stop]);
  // A reload cannot be distinguished reliably from closing the tab. Stop sending
  // immediately either way; the server expires the last point and the access pass.
  // An explicit stop still removes the server-side point and revokes the run.
  if(!playerToken||(!showSetup&&!run&&!shared&&!status))return null;
  const title=phase==="sent"?"🟢 GPS: точка принята":phase==="paused"?"GPS на паузе":phase==="acquiring"?"GPS: ждём координаты":"GPS выключен";
  return <section className="panel content" aria-label="Геопозиция">
    <strong>{title}</strong>
    <p role="status">{status}</p>
    {(showSetup||status)&&!run&&<><p>Организатор получает последнюю точку примерно раз в 30 секунд, только пока игра открыта на экране. История маршрута не ведётся. В этой вкладке ваш выбор действует до конца игры, в том числе после обновления. Передачу можно остановить в любой момент.</p>
    <button className="primary" disabled={!ready||busyStart} onClick={start}>Разрешаю передачу GPS организатору</button></>}
    {(run||shared)&&<button onClick={()=>finish("GPS остановлен.",true)}>Остановить GPS и удалить точку</button>}
  </section>;
}
