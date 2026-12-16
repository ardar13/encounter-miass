import { useEffect, useRef, useState } from "react";
import { readStoredValue } from "./storage";
import { useMutation } from "convex/react";
import { anyApi } from "convex/server";
import App from "./App";
import { writeStoredValue } from "./storage";
import { fingerprint,readLaunch,saveLaunch } from "./gpsResume";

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
    if (ticket) {
      // The promise is shared across React StrictMode effect replays, preventing
      // duplicate sessions and avoiding a permanently stuck loading screen.
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      if (!exchangePromise.current) exchangePromise.current = (async()=>{
        const ticketHash=await fingerprint("encounter-ticket",ticket);
        const priorToken=readStoredValue("encounter_team_token"),priorName=readStoredValue("encounter_team_name");
        if(ticketHash&&priorToken&&priorName&&readLaunch(ticketHash,await fingerprint("encounter-device",priorToken)))
          return {teamToken:priorToken,teamName:priorName};
        const result=await exchange({ticket});
        if(writeStoredValue("encounter_team_token",result.teamToken)&&writeStoredValue("encounter_team_name",result.teamName))
          saveLaunch(ticketHash,await fingerprint("encounter-device",result.teamToken));
        return result;
      })();
      void exchangePromise.current.then((result: any) => {
        // Third-party storage can be blocked inside Encounter's iframe (notably
        // in mobile privacy modes). Keep this device's session in React memory.
        // The reusable team ticket can mint a fresh session if the iframe reloads.
        setSession({ token: result.teamToken, name: result.teamName });
        setLoading(false);
      }).catch((e: unknown) => {
        setError(e instanceof Error ? e.message : "Не удалось подтвердить ссылку запуска");
        setLoading(false);
      });
    } else if (readStoredValue("encounter_team_token")) {
      setLoading(false);
    } else {
      setError("Нет ссылки запуска для вашей команды. Откройте персональную ссылку из задания Encounter.");
      setLoading(false);
    }
  }, [exchange]);

  if (loading) {
    return <main className="app-shell"><section className="panel content"><h2>Подключаем команду…</h2><p>Проверяем персональную ссылку и открываем игровой интерфейс.</p></section></main>;
  }

  if (error) {
    return <main className="app-shell"><section className="panel content"><h2>Не удалось открыть игру</h2><p role="alert">{error}</p><p>Вернитесь в задание Encounter и откройте персональную ссылку команды ещё раз.</p></section></main>;
  }

  if (session || readStoredValue("encounter_team_token")) {
    return <App encounterMode initialTeamToken={session?.token} initialTeamName={session?.name} />;
  }

  return <main className="app-shell"><section className="panel content"><h2>Нет доступа к игре</h2><p>Откройте персональную ссылку из задания Encounter.</p></section></main>;
}
