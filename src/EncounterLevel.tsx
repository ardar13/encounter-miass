import App from "./App";

/**
 * Entry point intended to be opened as an Encounter level iframe.
 * URL parameters are displayed for diagnostics only. They are NOT trusted
 * for authentication or team association; those require a server-side handshake.
 */
export default function EncounterLevel() {
  const params = new URLSearchParams(window.location.search);
  const gameId = params.get("gameId") || "";
  const levelId = params.get("levelId") || "";
  const teamId = params.get("teamId") || "";

  return (
    <main className="encounter-level-shell">
      <header className="encounter-level-header">
        <div>
          <div className="eyebrow">ENCOUNTER · ИГРОВОЙ ИНТЕРФЕЙС</div>
          <h1>Игровой уровень</h1>
          <p>Дополнительные игровые инструменты команды</p>
        </div>
        <span className="encounter-level-status">ТЕСТОВЫЙ РЕЖИМ</span>
      </header>

      <section className="encounter-level-context" aria-label="Контекст запуска">
        <b>Контекст запуска</b>
        <span>Игра: {gameId || "не передана"}</span>
        <span>Уровень: {levelId || "не передан"}</span>
        <span>Команда: {teamId || "не передана"}</span>
        <p>
          Эти значения получены из адресной строки и пока не подтверждены Encounter.
          Они не используются для входа, выдачи прав или привязки команды.
        </p>
      </section>

      <div className="encounter-level-app">
        <App encounterMode />
      </div>
    </main>
  );
}
