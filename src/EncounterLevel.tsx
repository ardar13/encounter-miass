import {rehearsalEntry} from "./playerEntry";
import { useEffect, useRef, useState } from "react";
import { readStoredValue, writeStoredValue } from "./storage";
import { fingerprint,readLaunch,saveLaunch } from "./gpsResume";
import { useMutation } from "convex/react";
import { anyApi } from "convex/server";
import App from "./App";

const api = anyApi;

/**
 * Encounter launch URL carries a bearer ticket in the fragment (#ticket=...).
 * Fragments are not sent in HTTP requests or referrers. Remove it from browser
 * history before exchanging it, then keep only a per-device session token.
 */
export default function EncounterLevel() {
  const exchange = useMutation(api.admin.exchangeEncounterLaunchTicket);
  const [session, setSession] = useState<{ token: string; name: string } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const exchangePromise = useRef<Promise<any> | null>(null);

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const ticket = fragment.get("ticket") || "";
    if(ticket&&!exchangePromise.current){
      window.history.replaceState(null,"",window.location.pathname+window.location.search);
      exchangePromise.current=(async()=>{
        const ticketHash=await fingerprint("encounter-ticket",ticket);
        const priorToken=readStoredValue("encounter_team_token");
        const priorName=readStoredValue("encounter_team_name");
        if(ticketHash&&priorToken&&priorName&&readLaunch(ticketHash,await fingerprint("encounter-device",priorToken))){
          // This is the same launch on the same tab, not another team's link.
          // Keep the existing device binding so a GPS lease can resume.
          return {teamToken:priorToken,teamName:priorName};
        }
        const result=await exchange({ticket});
        if(writeStoredValue("encounter_team_token",result.teamToken)&&writeStoredValue("encounter_team_name",result.teamName)){
          saveLaunch(ticketHash,await fingerprint("encounter-device",result.teamToken));
        }
        return result;
      })();
    }
    const pending=exchangePromise.current;
    if(pending){
      let cancelled=false;
      void pending.then(result=>{
        if(cancelled)return;
        setSession({token:result.teamToken,name:result.teamName});setLoading(false);
      }).catch((e:unknown)=>{
        if(cancelled)return;
        setError(e instanceof Error?e.message:"Не удалось подтвердить ссылку запуска");setLoading(false);
      });
      return ()=>{cancelled=true;};
    }
    if(!readStoredValue("encounter_team_token"))setError("Нет ссылки запуска для вашей команды. <a href={rehearsalEntry} target="_top">Откройте игру в Encounter</a>.");
    setLoading(false);
  },[exchange]);

  if (loading) {
    return <main className="app-shell"><section className="panel content"><h2>Подключаем команду…</h2><p>Проверяем персональную ссылку и открываем игровой интерфейс.</p></section></main>;
  }

  if (error) {
    return <main className="app-shell"><section className="panel content"><h2>Не удалось открыть игру</h2><p role="alert">{error}</p><p><a href={rehearsalEntry} target="_top">Вернуться в «Ардарство»</a>. Название и код команды вводить не нужно.</p></section></main>;
  }

  if (session || readStoredValue("encounter_team_token")) {
    return <App encounterMode initialTeamToken={session?.token} initialTeamName={session?.name} />;
  }

  return <main className="app-shell"><section className="panel content"><h2>Нет доступа к игре</h2><p><a href={rehearsalEntry} target="_top">Откройте игру в Encounter</a>.</p></section></main>;
}
