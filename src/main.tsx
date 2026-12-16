import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./style.css";
import "leaflet/dist/leaflet.css";

import {rehearsal,captains,opening,phase,tickDemo} from "./practice";
function Classroom(){
 const [now,setNow]=React.useState(Date.now);
 React.useEffect(()=>{
    const update=()=>{setNow(Date.now());tickDemo();};
    const id=window.setInterval(update,1000);document.addEventListener("visibilitychange",update);
    return ()=>{clearInterval(id);document.removeEventListener("visibilitychange",update);};
 },[]);
 const view=(rehearsal||captains)?"train":phase(now);
 if(view==="wait")return <main className="shell"><h1>Двенадцать стульев</h1><h2>Песочница откроется 19 декабря в 21:00</h2><p>Миасс · до открытия {Math.ceil((opening-now)/60000)} мин. Оставьте страницу открытой.</p></main>;
 if(view==="play")return <main className="shell"><h1>Тренировка окончена</h1><p>Деньги, документы и имя из тренировки не переносятся. Войдите под участником своей команды.</p><a href="https://miass.en.cx/GameDetails.aspx?gid=83309" target="_top">Перейти к игре №343</a></main>;
 return <><div className="trainingFlag">{captains?"КАПИТАНСКАЯ ПЕСОЧНИЦА · ВИРТУАЛЬНО":rehearsal?"РЕПЕТИЦИЯ":"ОБУЧЕНИЕ ДО 22:00 • МИАСС"} · БЕЗ ЗАЧЁТА</div><App encounterMode initialTeamToken="training" initialTeamName="Учебный экипаж"/></>;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {captains?<Classroom/>:<main className="shell"><h1>Песочница капитанов</h1><p>Откройте учебное задание в техническом Encounter.</p></main>}
  </React.StrictMode>
);
