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
  const exchangeStarted = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const ticket = fragment.get("ticket") || "";
    if (ticket && !exchangeStarted.current) {
      exchangeStarted.current = true;
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      void exchange({ ticket }).then((result: any) => {
        if (cancelled) return;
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
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Не удалось подтвердить ссылку запуска");
          setLoading(false);
        }
      });
    } else if (!ticket && readStoredValue("encounter_team_token")) {
      // A previously issued device session is allowed to resume on this device.
      setLoading(false);
    } else if (!ticket) {
      setError("Нет ссылки запуска для вашей команды. Откройте персональную ссылку из первого задания Encounter.");
      setLoading(false);
    }
    return () => { cancelled = true; };
  }, [exchange]);

  const params = new URLSearchParams(window.location.search);
  const gameId = params.get("gameId") || "";
  const levelId = params.get("levelId") || "";

  if (loading) return <main className="encounter-level-shell"><section className="encounter-level-context"><b>Подключение к команде…</b><p>Проверяем защищённую ссылку запуска.</p></section></main>;
  if (error) return <main className="encounter-level-shell"><section className="encounter-level-context" role="alert"><b>Не удалось открыть игровой интерфейс</b><p>{error}</p></section></main>;

  return (
    <main className="encounter-level-shell">
      <header className="encounter-level-header">
        <div>
          <div className="eyebrow">ENCOUNTER · ИГРОВОЙ ИНТЕРФЕЙС</div>
          <h1>Игровой уровень</h1>
          <p>Дополнительные игровые инструменты команды</p>
        </div>
        <span className="encounter-level-status">ЗАЩИЩЁННЫЙ ЗАПУСК</span>
      </header>
      <section className="encounter-level-context" aria-label="Контекст запуска">
        <b>Контекст запуска</b>
        <span>Игра: {gameId || "не передана"}</span>
        <span>Уровень: {levelId || "не передан"}</span>
        <p>Команда подтверждена сервером по индивидуальной ссылке запуска. Параметры адресной строки не используются для определения команды.</p>
      </section>
      <div className="encounter-level-app">
        <App encounterMode />
      </div>
    </main>
  );
}
