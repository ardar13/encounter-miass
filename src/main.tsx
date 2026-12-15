import React from "react";
import ReactDOM from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import App from "./App";
import EncounterLevel from "./EncounterLevel";
import "./style.css";
import "leaflet/dist/leaflet.css";

const configuredConvexUrl = (import.meta as ImportMeta & { env?: { VITE_CONVEX_URL?: string } }).env?.VITE_CONVEX_URL;
declare const __APP_RELEASE_343__: boolean;
if (__APP_RELEASE_343__ && !configuredConvexUrl) throw Error("Нет подключения к базе №343");
const convexUrl = configuredConvexUrl || (__APP_RELEASE_343__ ? "" : "https://trustworthy-oyster-725.eu-west-1.convex.cloud");
import {practice,rehearsal,opening,phase,tickDemo} from "./practice";
function Classroom(){
 const [now,setNow]=React.useState(Date.now);
 React.useEffect(()=>{
    const update=()=>{setNow(Date.now());tickDemo();};
    const id=window.setInterval(update,1000);document.addEventListener("visibilitychange",update);
    return ()=>{clearInterval(id);document.removeEventListener("visibilitychange",update);};
 },[]);
 const view=rehearsal?"train":phase(now);
 if(view==="wait")return <main className="shell"><h1>Двенадцать стульев</h1><h2>Песочница откроется 19 декабря в 21:00</h2><p>Миасс · до открытия {Math.ceil((opening-now)/60000)} мин. Оставьте страницу открытой.</p></main>;
 if(view==="play")return <main className="shell"><h1>Тренировка окончена</h1><p>Деньги, документы и имя из тренировки не переносятся. Войдите под участником своей команды.</p><a href="https://miass.en.cx/GameDetails.aspx?gid=83309" target="_top">Перейти к игре №343</a></main>;
 return <><div className="trainingFlag">{rehearsal?"РЕПЕТИЦИЯ":"ОБУЧЕНИЕ ДО 22:00 • МИАСС"} · БЕЗ ЗАЧЁТА</div><App encounterMode initialTeamToken="training" initialTeamName="Учебный экипаж"/></>;
}
const isEncounterLevel = window.location.pathname.endsWith("/level/") || window.location.pathname.endsWith("/level");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {practice?<Classroom/>:<ConvexProvider client={new ConvexReactClient(convexUrl)}>
      {isEncounterLevel ? <EncounterLevel /> : <App />}
    </ConvexProvider>}
  </React.StrictMode>
);
