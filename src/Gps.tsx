import {useEffect,useRef,useState} from "react";
import {useMutation} from "convex/react";
import {anyApi} from "convex/server";

type Props={onRun:(run:string)=>void,canStart:boolean,playerToken:string,teamToken:string,ready:boolean,shared:boolean,showSetup:boolean}
export default function Gps({onRun,canStart,playerToken,teamToken,ready,shared,showSetup}:Props){
  const begin=useMutation(anyApi.players.beginGps);
  const send=useMutation(anyApi.players.shareMyLocation);
  const stop=useMutation(anyApi.players.stopSharingLocation);
  const active=useRef("");
  const [teamMode,setTeamMode]=useState(false);
  const [run,setRun]=useState("");
  const [status,setStatus]=useState("");
  const [deadline,setDeadline]=useState(0);
  function finish(msg:string,force=false){
    const old=active.current;
    active.current="";setRun("");onRun("");setDeadline(0);setStatus(msg);
    if((old||force)&&playerToken)void stop({playerToken,...(old?{run:old}:{})}).then(result=>{
      if(!result.ok){if(!active.current)setStatus("Сеанс сменился. Проверьте GPS на другой вкладке.");return;}
      if(!active.current)setStatus(msg+" Передача выключена.");
    }).catch(()=>{if(!active.current)setStatus("GPS выключен на телефоне. Сервер не подтвердил удаление. Повторите после подключения.");});
  }
  async function start(shareTeam:boolean){
    if(!ready||!canStart||active.current)return;
    if(!navigator.geolocation||!window.isSecureContext){setStatus("Геолокация недоступна в этом браузере.");return;}
    const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
    active.current=id;setRun(id);onRun(id);setTeamMode(shareTeam);setStatus("Проверяем время игры…");
    try{
      const data=await begin({playerToken,teamToken,run:id,shareTeam});
      if(active.current!==id)return;
      setDeadline(Date.now()+data.endsAt-data.serverNow);setStatus("Разрешите доступ к геопозиции.");
    }catch{if(active.current===id)finish("Проверьте время игры, подключение и профиль.");}
  }
  useEffect(()=>{
    if(!run||!deadline)return;
    if(!ready){finish("Профиль изменился.");return;}
    let closed=false,busy=false,last=0;
    const valid=()=>!closed&&active.current===run;
    const tick=()=>{
      if(!valid())return;
      if(Date.now()>=deadline){finish("Время игры вышло.");return;}
      if(document.hidden||busy||Date.now()-last<29500)return;
      if(!navigator.onLine){setStatus("Нет сети. Ожидаю подключения.");return;}
      busy=true;last=Date.now();
      navigator.geolocation.getCurrentPosition(async p=>{
        if(!valid()||document.hidden||Date.now()>=deadline){busy=false;return;}
        if(p.coords.accuracy>1000||p.coords.accuracy<=0){setStatus("Низкая точность. Жду следующего измерения.");busy=false;return;}
        try{
          setStatus("Отправляем точку…");
          await send({playerToken,teamToken,run,latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,measuredAt:p.timestamp});
          if(valid())setStatus("Принято в "+new Date().toLocaleTimeString("ru-RU")+" · ±"+Math.round(p.coords.accuracy)+" м");
        }catch(e){if(valid()){
          if(/остановлен|отозван|отключена|активной игры/.test(String(e)))finish("Сеанс закрыт.");
          else setStatus("Точка не принята. Повторим автоматически.");
        }}finally{busy=false;}
      },e=>{
        busy=false;if(!valid())return;
        if(e.code===1)finish("Нет разрешения на геолокацию. Проверьте настройки браузера и доступ для встроенного сайта.");
        else setStatus("Нет сигнала GPS. Повторим автоматически.");
      },{enableHighAccuracy:true,maximumAge:0,timeout:18000});
    };
    const visible=()=>{if(document.hidden)setStatus("Пауза до возвращения в игру");else tick();};
    const exit=()=>{if(valid())finish("Страница закрыта.");};
    const timer=window.setInterval(tick,5000);
    document.addEventListener("visibilitychange",visible);window.addEventListener("pagehide",exit);
    tick();
    return ()=>{closed=true;window.clearInterval(timer);document.removeEventListener("visibilitychange",visible);window.removeEventListener("pagehide",exit);};
  },[run,deadline,ready,playerToken,teamToken]);
  useEffect(()=>()=>{const id=active.current;active.current="";if(id)onRun("");if(id)void stop({playerToken,run:id}).catch(()=>{});},[playerToken,teamToken]);
  if(!playerToken||(!showSetup&&!run&&!shared&&!status))return null;
  return <section className="panel content" aria-label="Геопозиция">
    <strong>{run?(teamMode?"🟢 GPS · организатор и команда":"🟢 GPS · только организатор"):"GPS выключен"}</strong>
    <p role="status">{status}</p>
    {showSetup&&!run&&<><p>По вашему согласию организатор будет получать последнюю точку примерно раз в 30 секунд, пока игра открыта на экране. История маршрута не ведётся. Через 10 минут без обновлений точка исчезнет с карты. После перезагрузки включите GPS заново.</p>
    <button className="primary" disabled={!ready||!canStart} onClick={()=>start(false)}>Включить GPS · только организатору</button>
    <p>Если выберете второй вариант, ваш позывной и точное положение будут также видны игрокам с доступом по ссылке вашей команды. Не пересылайте ссылку посторонним. Командная карта обновляется раз в 30 секунд и скрывает точки старше двух минут. Для смены режима сначала остановите GPS.</p>
    <button className="primary" disabled={!ready||!canStart} onClick={()=>start(true)}>Разрешаю GPS организатору и команде</button></>}
    {(run||shared)&&<button onClick={()=>finish("Запрошено удаление точки.",true)}>Остановить GPS и удалить точку</button>}
  </section>;
}
