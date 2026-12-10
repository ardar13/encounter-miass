import AdminPanel from "./AdminPanel";
import { useMemo, useState } from "react";
import { anyApi } from "convex/server";
import { useMutation, useQuery } from "convex/react";

type Tab = "map" | "inventory" | "dossier" | "ranking" | "team" | "admin";
const api = anyApi;
const TOKEN_KEY = "encounter_team_token";
const NAME_KEY = "encounter_team_name";

export default function App() {
  const [tab, setTab] = useState<Tab>("map");
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const [teamName, setTeamName] = useState(() => localStorage.getItem(NAME_KEY) || "");
  const [registerName, setRegisterName] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [fieldCode, setFieldCode] = useState("");
  const [claimText, setClaimText] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeKind, setNoticeKind] = useState<"normal" | "duplicate">("normal");
  const objects = useQuery(api.game.listMapObjects, token ? { teamToken: token } : {}) as any[] | undefined;
  const ranking = useQuery(api.game.captureStats) as any[] | undefined;
  const inventory = useQuery(api.game.myInventory, token ? { teamToken: token } : "skip") as any[] | undefined;
  const register = useMutation(api.game.registerTeam);
  const claim = useMutation(api.game.claimObject);
  const submit = useMutation(api.game.submitEvidence);

  const active = objects?.find((o) => o._id === selected);
  const score = ranking?.find((t) => t.name === teamName)?.capturePoints ?? 0;
  const weight = useMemo(() => (inventory || []).reduce((n, item) => n + item.weight, 0), [inventory]);

  async function doRegister() {
    try {
      const result = await register({ name: registerName, accessCode });
      localStorage.setItem(TOKEN_KEY, result.teamToken);
      localStorage.setItem(NAME_KEY, result.name);
      setToken(result.teamToken);
      setTeamName(result.name);
      setRegisterName("");
      setAccessCode("");
      setNotice("Команда зарегистрирована. Ключ сохранён на этом устройстве.");
      setTab("map");
    } catch (e) { setNotice(errorText(e)); }
  }
  async function doClaim() {
    if (!active || !token) return;
    try {
      const result = await claim({ teamToken: token, objectId: active._id, fieldCode });
      setFieldCode("");
      setNoticeKind("normal");
      setNotice(`Находка получена. Статистика захвата: ${result.capturePoints} очков; предметов: ${result.items}.`);
    } catch (e) {
      const message = errorText(e);
      if (message.includes("Ваша команда уже забирала эту находку")) {
        setNoticeKind("duplicate");
        setNotice("НАХОДКА УЖЕ ПОЛУЧЕНА\nВаша команда уже забрала этот объект. Повторное получение невозможно.");
      } else {
        setNoticeKind("normal");
        setNotice(message);
      }
    }
  }
  async function doSubmit() {
    if (!token || claimText.trim().length < 10) return;
    try {
      await submit({ teamToken: token, claim: claimText, evidenceLootIds: (inventory || []).map((x) => x.id) });
      setNotice("Версия расследования отправлена на сервер.");
    } catch (e) { setNotice(errorText(e)); }
  }
  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(NAME_KEY);
    setToken("");
    setTeamName("");
    setNotice("Ключ команды удалён с этого устройства.");
  }

  return <main className="shell">
    <header><div className="eyebrow">ENCOUNTER • ОПЕРАЦИЯ «МОСКВА»</div><h1>Двенадцать стульев</h1><p>Общий игровой мир. Уникальную улику забирает только одна команда.</p><span className="pill">● СЕРВЕРНОЕ ПОДКЛЮЧЕНИЕ</span></header>
    <section className="brief"><b>{teamName || "КОМАНДА НЕ АВТОРИЗОВАНА"}</b><span>Предметов: {inventory?.length ?? "—"} · Вес: {weight}/12 · Стат. очки захватов: {score}</span></section>
    <nav>{([["map","Карта"],["inventory","Инвентарь"],["dossier","Досье"],["ranking","Рейтинг"],["team","Команда"],["admin","Админ"]] as [Tab,string][]).map(([id,label])=><button className={tab===id?"active":""} key={id} onClick={()=>setTab(id)}>{label}</button>)}</nav>
    {!token && tab !== "admin" ? <section className="panel content"><div className="eyebrow">ДОСТУП К ОПЕРАЦИИ</div><h2>Регистрация команды</h2><p>Введите название команды и код доступа, выданный организатором.</p><div className="questions"><label>Название команды<input value={registerName} onChange={e=>setRegisterName(e.target.value)} placeholder="Например, Остап Бендер"/></label><label>Код доступа<input value={accessCode} onChange={e=>setAccessCode(e.target.value)} type="password" placeholder="Код игры"/></label></div><button className="primary" disabled={registerName.trim().length<2||!accessCode} onClick={doRegister}>Зарегистрировать команду</button></section> :
    <>
      {tab==="map"&&<section className="layout"><div className="panel"><div className="eyebrow">ОБЩАЯ КАРТА / {objects?.length ?? "…"} ОБЪЕКТОВ</div><div className="map"><span className="district d1">СТАРЫЙ ГОРОД</span><span className="district d2">ЦЕНТР</span><span className="district d3">МАШГОРОДОК</span><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 42L24 34L38 43L59 36L80 48L100 42M18 0L28 25L23 48L38 72L34 100M62 0L58 25L69 52L64 75L82 100M0 82L25 70L48 78L72 66L100 79"/></svg>{objects?.map((o,i)=><button key={o._id} className={`marker ${o.status} ${selected===o._id?"selected":""}`} style={{left:o.x+"%",top:o.y+"%"}} onClick={()=>setSelected(o._id)}>{i+1}</button>)}</div><div className="legend">🟡 Доступно　⚪ Изъято　🟠 Закрыто</div>{!objects?.length&&<p>На карте пока нет размещённых объектов. Их добавит организатор.</p>}</div><aside className="panel side"><div className="eyebrow">ОБЪЕКТ РАЗВЕДКИ</div>{active?<><small>{kindName(active.kind)} · {active.code}</small><h2>{active.status==="taken"?(active.claimedByYou?"Находка ваша":"Объект изъят"):active.unique?"Уникальная находка":"Общая находка"}</h2><p>{active.status==="available"?"Найдите физическую точку и введите код, размещённый организатором на месте.":active.status==="taken"?(active.claimedByYou?"Ваша команда первой обнаружила и получила эту улику. Она закреплена за вами.":"Эту уникальную находку раньше вас получила другая команда. Повторный захват невозможен."):"Доступ закрыт. Нужна предварительная зацепка."}</p>{active.status==="available"&&<label>Полевой код<input value={fieldCode} onChange={e=>setFieldCode(e.target.value)} placeholder="Код с места"/></label>}<div className="meta">{active.points} стат. очков · {active.unique?"Только одной команде":"Доступна каждой команде один раз"}</div><button className="primary" disabled={active.status!=="available"||fieldCode.trim().length<4} onClick={doClaim}>Подтвердить код и получить находку</button></>:<div className="empty"><h2>Выберите метку</h2><p>Нажмите на объект на карте.</p></div>}<div className="team"><small>ВАША КОМАНДА</small><b>{teamName}</b><span>{inventory?.length ?? 0} предметов · {score} стат. очков захватов</span></div></aside></section>}
      {tab==="inventory"&&<section className="panel content"><div className="eyebrow">ИНВЕНТАРЬ / 12 ЕДИНИЦ ВЕСА</div><h2>Изъятые материалы</h2><p>Занято: {weight} / 12</p>{inventory?.length?inventory.map((item)=><div className="rank" key={item.id}><b>{item.weight}</b><span><strong>{item.title}</strong><br/><small>{categoryName(item.category)} · {item.description}{item.documentLocked?" · 🔒 Нужен ключ "+item.requiredBonusKeyCode:""}{item.documentContent?" · Документ открыт":""}</small>{item.documentContent&&<p className="document-content">{item.documentContent}</p>}</span></div>):<p>Пока нет полученных предметов.</p>}</section>}
      {tab==="dossier"&&<section className="panel content"><div className="eyebrow">СЛЕДСТВЕННОЕ ДОСЬЕ</div><h2>Кто провернул махинацию?</h2><p>Изложите версию расследования. К отправке будут приложены ваши найденные улики.</p><textarea value={claimText} onChange={e=>setClaimText(e.target.value)} placeholder="Организатор, подставной покупатель, движение денег, законный наследник…" rows={7}/><button className="primary" disabled={claimText.trim().length<10} onClick={doSubmit}>Отправить версию</button></section>}
      {tab==="ranking"&&<section className="panel content"><div className="eyebrow">СТАТИСТИКА ЗАХВАТОВ · НЕ ФИНАЛЬНЫЙ РЕЙТИНГ</div><h2>Команды по очкам захватов</h2>{ranking?.map((t,i)=><div className="rank" key={t._id}><b>{String(i+1).padStart(2,"0")}</b><span>{t.name}</span><strong>{t.capturePoints} стат. очков</strong></div>)}</section>}
      {tab==="team"&&<section className="panel content"><div className="eyebrow">УЧАСТИЕ / КОМАНДА</div><h2>{teamName}</h2><p>Ключ команды хранится только на этом устройстве. Не очищайте данные браузера, пока идёт игра.</p><button className="primary" onClick={logout}>Выйти из команды на этом устройстве</button></section>}
      {tab==="admin"&&<AdminPanel onNotice={setNotice}/>}
    </>}
    {notice&&<div className="notice" role="status" aria-live="polite" style={noticeKind === "duplicate" ? { background:"#3b171b", border:"2px solid #e0525b", color:"#ffb8bd", padding:"18px 20px", borderRadius:"12px", fontWeight:700, whiteSpace:"pre-line", boxShadow:"0 0 0 1px rgba(224,82,91,.18)" } : undefined}>{notice}</div>}<footer>ENCOUNTER / BUILD 0.3.0 <span>ДАННЫЕ КАРТЫ И РЕЙТИНГА С СЕРВЕРА</span></footer>
  </main>;
}
function errorText(e: unknown) { return e instanceof Error ? e.message : "Не удалось выполнить действие"; }
function kindName(kind: string) { return ({cache:"Тайник",complex:"Комплексный объект",archive:"Архив",rare:"Редкая улика"} as Record<string,string>)[kind] || kind; }
function categoryName(kind: string) { return ({document:"Документ",finance:"Финансы",identity:"Личность",key:"Ключ",evidence:"Доказательство",false_lead:"Ложный след"} as Record<string,string>)[kind] || kind; }
