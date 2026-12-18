import {useEffect,useRef,useState} from "react";
import {useMutation} from "convex/react";
import {anyApi} from "convex/server";
import {clearLease,fingerprint,readLease,saveLease,saveFinishConsent,clearFinishConsent} from "./gpsResume";

type Props={onRun:(run:string)=>void,canStart:boolean,playerToken:string,teamToken:string,ready:boolean,shared:boolean,showSetup:boolean,finishCloses?:number}
export default function Gps({onRun,canStart,playerToken,teamToken,ready,shared,showSetup,finishCloses}:Props){
  const begin=useMutation(anyApi.players.beginGps);
  const send=useMutation(anyApi.players.shareMyLocation);
  const stop=useMutation(anyApi.players.stopSharingLocation);
  const active=useRef("");
  const scope=useRef("");
  const stopped=useRef(false);
  const [teamMode,setTeamMode]=useState(false);
  const [run,setRun]=useState("");
  const [status,setStatus]=useState("");
  const [deadline,setDeadline]=useState(0);
  function finish(msg:string,force=false){
    const old=active.current;
    stopped.current=true;clearLease(scope.current);
    if(msg!=="Время игры вышло.")clearFinishConsent(scope.current);
    active.current="";setRun("");onRun("");setDeadline(0);setStatus(msg);
    if((old||force)&&playerToken)void stop({playerToken,...(old?{run:old}:{})}).then(result=>{
      if(!result.ok){if(!active.current)setStatus("Сеанс сменился. Проверьте GPS на другой вкладке.");return;}
      if(!active.current)setStatus(msg+" Передача выключена.");
    }).catch(()=>{if(!active.current)setStatus("GPS выключен на телефоне. Сервер не подтвердил удаление. Повторите после подключения.");});
  }
  useEffect(()=>{
    if(!ready||!canStart||!teamToken||!playerToken)return;
    let cancelled=false;
    void fingerprint("gps",teamToken,playerToken).then(value=>{
      if(cancelled)return;
      scope.current=value;
      if(stopped.current||active.current||!value)return;
      const saved=readLease(value);
      if(!saved)return;
      active.current=saved.run;setRun(saved.run);onRun(saved.run);setDeadline(saved.until);
      setTeamMode(saved.shareTeam===true);setStatus("Восстанавливаем GPS. Ждём новую точку…");
    });
    return ()=>{cancelled=true;};
  },[ready,canStart,teamToken,playerToken,onRun]);
  async function start(shareTeam:boolean){
    if(!ready||!canStart||active.current)return;
    if(!navigator.geolocation||!window.isSecureContext){setStatus("Геолокация недоступна в этом браузере.");return;}
    const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
    stopped.current=false;active.current=id;setRun(id);onRun(id);setTeamMode(shareTeam);setStatus("Проверяем время игры…");
    try{
      const data=await begin({playerToken,teamToken,run:id,shareTeam});
      if(active.current!==id)return;
      const until=Date.now()+data.endsAt-data.serverNow;
      setDeadline(until);setStatus("Ждём новую точку GPS.");
      const key=scope.current||await fingerprint("gps",teamToken,playerToken);
      if(active.current===id){scope.current=key;saveLease({scope:key,run:id,until,shareTeam});if(finishCloses)saveFinishConsent(key,finishCloses);}
    }catch{if(active.current===id)finish("Проверьте время игры, подключение и профиль.");}
  }
  useEffect(()=>{
    if(!run||!deadline)return;
    if(!ready){finish("Профиль изменился.");return;}
    let closed=false,busy=false,last=0,epoch=0;
    const valid=()=>!closed&&active.current===run;
    const tick=()=>{
      if(!valid())return;
      if(Date.now()>=deadline){finish("Время игры вышло.");return;}
      if(document.hidden||busy||Date.now()-last<29500)return;
      if(!navigator.onLine){setStatus("Нет сети. Ожидаю подключения.");return;}
      busy=true;last=Date.now();const turn=epoch;
      navigator.geolocation.getCurrentPosition(async p=>{
        if(!valid()||turn!==epoch||document.hidden||Date.now()>=deadline){busy=false;return;}
        if(p.coords.accuracy>1000||p.coords.accuracy<=0){setStatus("Низкая точность. Жду следующего измерения.");busy=false;return;}
        try{
          setStatus("Отправляем точку…");
          await send({playerToken,teamToken,run,latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,measuredAt:p.timestamp});
          if(valid()&&turn===epoch&&!document.hidden)setStatus("Принято в "+new Date().toLocaleTimeString("ru-RU")+" · ±"+Math.round(p.coords.accuracy)+" м");
        }catch(e){if(valid()&&turn===epoch&&!document.hidden){
          if(/остановлен|отозван|отключена|активной игры/.test(String(e)))finish("Сеанс закрыт.");
          else setStatus("Точка не принята. Повторим автоматически.");
        }}finally{busy=false;}
      },e=>{
        busy=false;if(!valid())return;
        if(e.code===1)finish("Нет разрешения на геолокацию. Проверьте настройки браузера и доступ для встроенного сайта.");
        else setStatus("Нет сигнала GPS. Повторим автоматически.");
      },{enableHighAccuracy:true,maximumAge:0,timeout:18000});
    };
    const visible=()=>{epoch++;if(document.hidden)setStatus("Пауза до возвращения в игру");else {last=0;tick();}};
    const exit=()=>{epoch++;};
    const enter=()=>{if(valid()&&!document.hidden){last=0;tick();}};
    const timer=window.setInterval(tick,5000);
    document.addEventListener("visibilitychange",visible);window.addEventListener("pagehide",exit);window.addEventListener("pageshow",enter);
    tick();
    return ()=>{closed=true;window.clearInterval(timer);document.removeEventListener("visibilitychange",visible);window.removeEventListener("pagehide",exit);window.removeEventListener("pageshow",enter);};
  },[run,deadline,ready,playerToken,teamToken]);
  if(!playerToken||(!showSetup&&!run&&!shared&&!status))return null;
  return <section className="panel content" aria-label="Геопозиция">
    <strong>{run?(teamMode?"🟢 GPS · организатор и команда":"🟢 GPS · только организатор"):"GPS выключен"}</strong>
    <p role="status">{status}</p>
    {showSetup&&!run&&<><p>По вашему согласию организатор будет получать последнюю точку примерно раз в 30 секунд, пока игра открыта на экране. История маршрута не ведётся. Через 10 минут без обновлений точка исчезнет с карты. После обновления страницы GPS запросит свежую точку автоматически, если браузер сохранил сеанс. {finishCloses&&"В 02:00 GPS переключится на проверку финиша в этой же вкладке до сбора команды или до 02:30."}</p>
    <button className="primary" disabled={!ready||!canStart} onClick={()=>start(false)}>Включить GPS · только организатору</button>
    <p>Если выберете второй вариант, ваш позывной и точное положение будут также видны игрокам с доступом по ссылке вашей команды. Не пересылайте ссылку посторонним. Командная карта обновляется раз в 30 секунд и скрывает точки старше двух минут. Для смены режима сначала остановите GPS.</p>
    <button className="primary" disabled={!ready||!canStart} onClick={()=>start(true)}>Разрешаю GPS организатору и команде</button></>}
    {(run||shared)&&<button onClick={()=>finish("Запрошено удаление точки.",true)}>Остановить GPS и удалить точку</button>}
  </section>;
}
