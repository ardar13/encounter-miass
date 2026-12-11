import { useEffect, useRef, useState } from "react";
import { readStoredValue } from "./storage";
import { useMutation } from "convex/react";
import { anyApi } from "convex/server";
import App from "./App";
import { writeStoredValue } from "./storage";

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
      if (!exchangePromise.current) exchangePromise.current = exchange({ ticket });
      void exchangePromise.current.then((result: any) => {
        const savedToken = writeStoredValue("encounter_team_token", result.teamToken);
        const savedName = writeStoredValue("encounter_team_name", result.teamName);
        if (!savedToken || !savedName) {
          setError("Сессия создана, но браузер не сохранил доступ. Разрешите хранение данных сайта и откройте ссылку запуска повторно.");
          setLoading(false);
          return;
        }
        setSession({ token: result.teamToken, name: result.teamName });
        setLoading(false);
      }).catch((e: unknown) => {
        setError(e instanceof Error ? e.message : "Не удалось подтвердить ссылку запуска");
        setLoading(false);
      });
    } else if (readStoredValue("encounter_team_token")) {
      setLoading(false);
    } else {
      setError("Нет ссылки запуска для вашей команды. Откройте персональную ссылку из первого задания Encounter.");
      setLoading(false);
    }
  }, [exchange]);
