import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { anyApi } from "convex/server";
import FinishProtocol from "./FinishProtocol";

type Team = { id: string; name: string; players: { id: string; name: string }[];
  roster: null | { players: string[]; captainId: string; issuedAt?: number; finishCapital?: number; finishMethod?:"gps"|"manual" } };
type Overview = { cutoff: number | null; closes: number | null; target?: {latitude:number,longitude:number}|null; teams: Team[]; unifiedFinish?: boolean; gpsWaived?: boolean };
const date = (n: number) => new Date(n).toLocaleString("ru-RU", {
  timeZone:"Asia/Yekaterinburg", day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit",
});

function Roster({ team, adminToken, disabled, unified }: { team: Team; adminToken: string; disabled: boolean; unified:boolean }) {
  const update = useMutation(anyApi.admin.setFinishRoster);
  const [picked, setPicked] = useState(team.roster?.players ?? []);
  const [captainId, setCaptain] = useState(team.roster?.captainId ?? "");
  const [code, setCode] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState("");
  const valid = /^F[0-9A-F]{16}$/.test(code);
  const available = team.players.filter(p => picked.includes(p.id));
  const select = (id: string) => {
    if (picked.includes(id)) {
      setPicked(picked.filter(p => p !== id));
      if (captainId === id) setCaptain("");
    } else if (picked.length < 5) setPicked([...picked, id]);
  };
  function generate() {
    try {
      const bytes = crypto.getRandomValues(new Uint8Array(8));
      setCode("F" + Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("").toUpperCase());
      setNote("");
    } catch { setNote("Браузер не смог создать код. Можно вставить свой код нужного формата."); }
  }
  async function save() {
    if (disabled || busy || !available.some(p => p.id === captainId) || available.length > 5 || !valid) return;
    setBusy(true);setNote("");
    try {
      await update({ adminToken, teamId: team.id, players: available.map(p => p.id), captainId, code });
      setSaved(code);setNote("Состав и код сохранены.");
    } catch {
      setNote("Не удалось сохранить состав. Проверьте, что приём настроен, отсечка ещё не прошла и код не используется другой командой.");
    } finally { setBusy(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(code);setNote("Код скопирован."); }
    catch { setVisible(true);setNote("Не удалось скопировать автоматически. Выделите видимый код и скопируйте вручную."); }
  }
  return <div>
    {team.roster && <p>Сохранённый состав: {team.roster.players.length}. {team.roster.issuedAt ? "Финишный код выдан заявленным участникам." : "Код ещё не выдан игрокам."}</p>}
    <fieldset disabled={disabled || busy}>
      <legend>Состав: от 1 до 5 участников</legend>
      {!team.players.length && <p>У команды нет активных профилей.</p>}
      {team.players.map(p => <label key={p.id} style={{display:"block"}}>
        <input type="checkbox" checked={picked.includes(p.id)} disabled={!picked.includes(p.id) && picked.length >= 5} onChange={() => select(p.id)} /> {p.name}
      </label>)}
      <label>Капитан <select value={captainId} onChange={e => setCaptain(e.target.value)}>
        <option value="">Выберите капитана</option>
        {available.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label>Код для этой команды <input type={visible ? "text" : "password"} value={code}
        onChange={e => { setCode(e.target.value.trim().toUpperCase());setNote(""); }}
        maxLength={17} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="F и 16 символов 0–9 / A–F" /></label>
      <div>
        {!unified&&<><button type="button" onClick={generate}>Создать код</button>{" "}</>}
        <button type="button" onClick={() => setVisible(!visible)}>{visible ? "Скрыть код" : "Показать код"}</button>{" "}
        <button type="button" disabled={!valid || code !== saved} onClick={copy}>Скопировать сохранённый код</button>
      </div>
      <p>{unified?"Вставьте уже прописанный для этой команды ответ первого задания EN. Код второго задания сюда не вводите.":"При повторном сохранении новый код заменит прежний."}</p>
      <button type="button" className="primary" onClick={save} disabled={!valid || !available.some(p => p.id === captainId)}>Сохранить состав и код</button>
    </fieldset>
    {note && <p role="status">{note}</p>}
  </div>;
}

type Result={team:string;teamId:string;capital:number;penalty:number;issuedAt:number|null;acceptedAt:number|null;solvedAt:number|null};
function FinishResults({adminToken}:{adminToken:string}){
 const data=useQuery(anyApi.admin.finishStandings,{adminToken}) as {rows:Result[]}|null|undefined;
 const confirm=useMutation(anyApi.admin.confirmEncounterFinish);
 const [times,setTimes]=useState<Record<string,string>>({}),[note,setNote]=useState(""),[busy,setBusy]=useState(false);
 if(!data)return null;
 return <section><h3>Зачёт после 02:00</h3><p>Записывайте только время принятого кода по журналу уровня 2. Ввод времени по Миассу.</p>
 {data.rows.map(r=><div key={r.teamId} className="rank"><span><b>{r.team}</b> · {r.capital} зачётного капитала (штраф {r.penalty})<br/>{r.acceptedAt?"В зачёте · "+date(r.acceptedAt):r.issuedAt?"Код выдан; ответ Encounter не подтверждён":"Финиш не подтверждён"}</span>
 {r.issuedAt&&!r.acceptedAt&&<div><input aria-label={"Время принятого ответа "+r.team} type="datetime-local" step="1" value={times[r.teamId]??""} onChange={e=>setTimes({...times,[r.teamId]:e.target.value})}/>
 <button type="button" disabled={busy||!times[r.teamId]} onClick={async()=>{
  setBusy(true);setNote("");
  try{const acceptedAt=Date.parse(times[r.teamId]+"+05:00");if(!Number.isFinite(acceptedAt))throw Error();await confirm({adminToken,teamId:r.teamId,acceptedAt});setNote("Финиш подтверждён.");}
  catch{setNote("Не принято. Проверьте время в журнале и что команда уже получила код.");}
  finally{setBusy(false);}
 }}>Подтвердить по журналу</button></div>}</div>)}
 {note&&<p role="status">{note}</p>}</section>;
}

function ManualControls({adminToken,data,team}:{adminToken:string,data:Overview,team?:Team}) {
 const manual=useMutation(anyApi.admin.confirmManualFinish), waive=useMutation(anyApi.admin.waiveGpsFinish);
 const [arrived,setArrived]=useState(""),[busy,setBusy]=useState(false),[note,setNote]=useState("");
 const [now,setNow]=useState(Date.now), enabled=data.cutoff!==null&&now>=data.cutoff;
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
 async function record(){
  if(!team?.roster||!arrived||busy)return;
  setBusy(true);setNote("");
  try{
   const arrivedAt=Date.parse(arrived+"+05:00");
   if(!Number.isFinite(arrivedAt))throw Error("Укажите фактическое время.");
   await manual({adminToken,teamId:team.id,arrivedAt});
   setNote("Сбор команды подтверждён вручную.");
  }catch(e){setNote(e instanceof Error&&e.message.includes("ConvexError")?e.message:"Не сохранено. Проверьте состав и фактическое время с 02:00 до 02:30.");}
  finally{setBusy(false);}
 }
 async function cancelPenalty(){
  if(!window.confirm("Исключить финишный штраф для ВСЕХ команд? Места будут по капиталу на 02:00."))return;
  setBusy(true);setNote("");
  try{await waive({adminToken});setNote("Финишный штраф отменён для всех команд.");}catch{setNote("Не удалось отменить штраф. Проверьте, что наступило 02:00 и капитал зафиксирован.");}
  finally{setBusy(false);}
 }
 return <section aria-label="Резерв при сбое GPS">
  <h3>Если GPS не работает</h3>
  {team?.roster&&!team.roster.issuedAt&&<div>
   <p>Подтверждайте только если лично видите весь заявленный состав команды «{team.name}» в точке сбора.</p>
   <label>Когда собрался весь состав (время Миасса) <input type="datetime-local" step="1" value={arrived} onChange={e=>setArrived(e.target.value)}/></label>
   <button type="button" onClick={()=>void record()} disabled={!enabled||!arrived||busy}>Подтвердить сбор вручную</button>
  </div>}
  {team?.roster?.issuedAt&&<p>Сбор уже зафиксирован: {team.roster.finishMethod==="manual"?"организатором":"по GPS"}.</p>}
  {data.gpsWaived?<p><b>Финишный штраф отменён для всех команд.</b></p>:<button type="button" disabled={!data.closes||!enabled||busy} onClick={()=>void cancelPenalty()}>Отменить финишный штраф для всех</button>}
  {note&&<p role="status">{note}</p>}
 </section>;
}
export default function FinishAdminPanel({ adminToken }: { adminToken: string }) {
  const data = useQuery(anyApi.admin.finishOrganizerOverview, adminToken ? { adminToken } : "skip") as Overview | undefined;
  const configure = useMutation(anyApi.admin.configureFinish);
  const [teamId, setTeamId] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [lat,setLat]=useState(""),[lon,setLon]=useState("");
  if (!adminToken) return null;
  if (!data) return <p role="status">Загружаем настройки финиша…</p>;
  const cutoff = data.cutoff;
  const proposed = cutoff === null ? null : cutoff + 30 * 60_000;
  const locked = cutoff === null || Date.now() >= cutoff;
  const coord=(raw:string,fallback?:number)=>raw.trim()?Number(raw.trim().replace(",",".")):fallback??NaN;
  const latitude=coord(lat,data.target?.latitude),longitude=coord(lon,data.target?.longitude);
  const valid=Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180;
  const team = data.teams.find(t => t.id === teamId);
  async function enable() {
    if (proposed === null || locked || busy || !valid) return;
    setBusy(true);setNote("");
    try { await configure({ adminToken, closes: proposed, latitude, longitude });setLat("");setLon("");setNote("Координаты финиша сохранены."); }
    catch { setNote("Не удалось настроить финиш. Проверьте координаты и время окончания основного уровня."); }
    finally { setBusy(false); }
  }
  return <section className="panel content" aria-label="Настройки геофиниша">
    <h2>Геофиниш</h2>
    <p>Отсечка основного уровня: <strong>{cutoff === null ? "не настроена" : date(cutoff)}</strong>.</p>
    <p>Закрытие сбора: <strong>{proposed === null ? "—" : date(data.closes ?? proposed)}</strong> по Миассу. Окно: 30 минут.</p>
    {locked && <p>Координаты и составы после 02:00 закрыты для изменения.</p>}
    <p>Точка сбора: {data.target ? `${data.target.latitude}, ${data.target.longitude}` : "не задана"}. Радиус проверки: 30 м.</p>
    <div className="questions"><label>Широта <input inputMode="decimal" value={lat} placeholder={data.target?String(data.target.latitude):"Введите широту"} disabled={locked||busy} onChange={e=>setLat(e.target.value)}/></label><label>Долгота <input inputMode="decimal" value={lon} placeholder={data.target?String(data.target.longitude):"Введите долготу"} disabled={locked||busy} onChange={e=>setLon(e.target.value)}/></label></div>
    <button type="button" className="primary" onClick={enable} disabled={locked||busy||!valid}>{data.target?"Сохранить координаты":"Включить геофиниш"}</button>
    {note && <p role="status">{note}</p>}
    <label>Команда <select value={teamId} onChange={e => setTeamId(e.target.value)}>
      <option value="">Выберите команду</option>
      {data.teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select></label>
    {(!data.target || data.closes === null) && <p>Сначала задайте точку геофиниша, затем сохраните составы команд.</p>}
    {team && <Roster key={team.id} team={team} adminToken={adminToken} disabled={locked || data.closes === null || !data.target} unified={Boolean(data.unifiedFinish)} />}
    {data.unifiedFinish&&<ManualControls key={team?.id??"no-team"} adminToken={adminToken} data={data} team={team}/> }
    <FinishProtocol key={adminToken} adminToken={adminToken} fallback={<FinishResults adminToken={adminToken}/>}/>
  </section>;
}
