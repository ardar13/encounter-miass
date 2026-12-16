import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { anyApi } from "convex/server";

type Status = {
  phase: "disabled" | "pending" | "gather" | "closed";
  expected: number | null;
  present: number;
  radius: number | null;
  code: string | null;
  cutoff: number | null;
  closes: number | null;
  rostered: boolean;
};

const time = (value: number | null) => value === null ? "" : new Date(value).toLocaleTimeString("ru-RU", {
  timeZone: "Asia/Yekaterinburg", hour: "2-digit", minute: "2-digit",
});

type Props = { teamToken: string; playerToken: string; onSetup: () => void };

function FinishStatus({ teamToken, playerToken, onSetup }: Props) {
  const api = anyApi.finish;
  const [clockTick, setClockTick] = useState(() => Date.now());
  const live = useQuery(api.status, teamToken ? { teamToken, playerToken, clockTick } : "skip") as Status | undefined;
  const [lastStatus, setLastStatus] = useState<Status>();
  useEffect(() => {
    const interval = window.setInterval(() => setClockTick(Date.now()), 15_000);
    const refresh = () => { if (!document.hidden) setClockTick(Date.now()); };
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", refresh); };
  }, []);
  useEffect(() => { if (live) setLastStatus(live); }, [live]);
  const submit = useMutation(api.checkIn);
  const [stamp, setStamp] = useState<{ previous: Status | undefined; result: Status } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const state = stamp && (!live || stamp.previous === live) ? stamp.result : live ?? lastStatus;

  const dispersed = state?.phase === "gather" && state.radius !== null && state.radius > 35;
  if (state?.phase === "disabled") return null;

  function checkIn() {
    if (busy || !teamToken || !playerToken || !state?.rostered || state.phase !== "gather") return;
    if (!navigator.geolocation) { setMessage("На этом устройстве браузер не определяет местоположение."); return; }
    setBusy(true);
    setMessage("Определяем местоположение…");
    navigator.geolocation.getCurrentPosition(async ({ coords, timestamp }) => {
      try {
        const result = await submit({
          teamToken, playerToken, latitude: coords.latitude, longitude: coords.longitude,
          accuracy: coords.accuracy, measuredAt: timestamp,
        }) as Status;
        setStamp({ previous: live, result });
        setMessage(result.code ? "Код получен." : result.phase === "gather" ? "Отметка принята." : "Сбор сейчас недоступен.");
      } catch {
        setMessage("Отметку не удалось принять. Проверьте, что вы у финиша, геолокация точная и есть интернет, затем попробуйте снова.");
      } finally { setBusy(false); }
    }, (error) => {
      setBusy(false);
      setMessage(error.code === 1 ? "Разрешите этому сайту доступ к геолокации и попробуйте снова." :
        "Не удалось определить местоположение. Выйдите на открытое место и попробуйте снова.");
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 });
  }

  return <section className="panel content" aria-label="Финиш">
    <div className="eyebrow">ДВЕНАДЦАТЬ СТУЛЬЕВ</div>
    <h2>Сбор команды на финише</h2>
    {!teamToken ? <p>Войдите под своей командой.</p> :
      !state ? <p role="status">Проверяем состояние финиша…</p> :
      <>
        {state.phase === "pending" && <p>Геоотметки ещё не открыты.</p>}
        {state.phase === "gather" && <p>Каждый участник отмечается со своего телефона в точке сбора.</p>}
        {state.phase === "closed" && <p>Приём геоотметок завершён.</p>}
        {state.cutoff !== null && <p>Начало сбора: <b>{time(state.cutoff)}</b> по Миассу.</p>}
        {state.closes !== null && <p>Окончание сбора: <b>{time(state.closes)}</b> по Миассу.</p>}
        {state.radius !== null && state.phase === "gather" && <p>Радиус группы по отметкам: {Math.round(state.radius)} м.</p>}
        {state.expected !== null && <p>Отметились: <b>{state.present} из {state.expected}</b>. Осталось: <b>{Math.max(0, state.expected - state.present)}</b>.</p>}
        {state.expected !== null && state.expected > 0 && state.present >= state.expected && !dispersed && !state.code && state.phase === "gather" && <p>Все участники отметились. Код финиша отображается у капитана команды.</p>}
        {dispersed && <p className="notice">Вы слишком далеко друг от друга. Соберитесь вместе и пусть каждый отметится заново.</p>}
        {state.code !== null && <div className="notice" role="status">Код финиша: <strong>{state.code}</strong></div>}
        {state.phase === "gather" && !playerToken && <>
          <p>Сначала откройте свой профиль участника команды.</p>
          <button type="button" className="primary" onClick={onSetup}>Открыть профиль</button>
        </>}
        {state.phase === "gather" && playerToken && !state.rostered && <p>Этого участника нет в списке команды на финиш. Если это ошибка, обратитесь к организатору.</p>}
        {state.phase === "gather" && playerToken && state.rostered && !state.code && (state.expected === null || state.present < state.expected || dispersed) && <>
          <p>Геолокация отправляется только при нажатии на кнопку.</p>
          <button type="button" className="primary" onClick={checkIn} disabled={busy}>{busy ? "Проверяем…" : dispersed ? "Отметиться заново" : "Отметиться на финише"}</button>
        </>}
        {message && <p role="status">{message}</p>}
      </>}
  </section>;
}

export default function FinishPanel(props: Props) {
  return <FinishStatus key={JSON.stringify([props.teamToken, props.playerToken])} {...props} />;
}
