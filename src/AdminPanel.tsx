import {ExpeditionSetup} from "./Expedition";
import DossierAdminPanel from "./DossierAdminPanel";
import FinishAdminPanel from "./FinishAdminPanel";
import Roster343 from "./Roster343";
import MoscowPanel from "./MoscowPanel";
import { lazy, Suspense, useState, useEffect } from "react";
const DispatchMap = lazy(() => import("./DispatchMap"));
import { anyApi } from "convex/server";
import { useConvex, useMutation, useQuery } from "convex/react";
const api = anyApi;
export default function AdminPanel({ onNotice }: { onNotice: (s: string) => void }) {
  const [secret,setSecret] = useState("");
  const [token,setToken] = useState("");
  const [enabled,setEnabled] = useState(false);
  const [activityTeamFilter,setActivityTeamFilter] = useState("all");
  const [dispatchTeamFilter,setDispatchTeamFilter] = useState("all");
  const [code,setCode] = useState("");
  const [title,setTitle] = useState("");
  const [kind,setKind] = useState<"cache"|"complex"|"archive"|"rare">("cache");
  const [x,setX] = useState("50");
  const [y,setY] = useState("50");
  const [points,setPoints] = useState("5");
  const awardArchive=useMutation(api.admin.carryArchiveKey);
  const [recipient,setRecipient]=useState("");
  const [slot,setSlot]=useState("1");
  const [rewardCode,setRewardCode]=useState("");
  const [rewardValue,setRewardValue]=useState("1");
  const [fieldCode,setFieldCode] = useState("");
  const [unique,setUnique] = useState(true);
  const [objectId,setObjectId] = useState("");
  const [lootTitle,setLootTitle] = useState("");
  const [lootDescription,setLootDescription] = useState("");
  const [lootCategory,setLootCategory] = useState<"document"|"finance"|"identity"|"key"|"evidence"|"false_lead">("document");
  const [lootWeight,setLootWeight] = useState("1");
  const [documentContent,setDocumentContent] = useState("");
  const [requiredBonusKeyCode,setRequiredBonusKeyCode] = useState("");
  const [settlementVersion,setSettlementVersion] = useState("1");
  const [primaryResourceCode,setPrimaryResourceCode] = useState("");
  const [bankVersion,setBankVersion] = useState("1");
  const [bankToResource,setBankToResource] = useState("");
  const [bankNumerator,setBankNumerator] = useState("1");
  const [bankDenominator,setBankDenominator] = useState("1");
  const [resourceCode,setResourceCode] = useState("");
  const [resourceName,setResourceName] = useState("");
  const [resourceUnit,setResourceUnit] = useState("ед.");
  const [resourceRole,setResourceRole] = useState<"primary"|"special">("primary");
  const [resourceTransferable,setResourceTransferable] = useState(true);
  const [resourceBankable,setResourceBankable] = useState(true);
  const [resourceConvertible,setResourceConvertible] = useState(false);
  const [initialTeamId,setInitialTeamId] = useState("");
  const [initialResourceCode,setInitialResourceCode] = useState("");
  const [initialAmount,setInitialAmount] = useState("100");
  const [storeCode,setStoreCode] = useState("");
  const [storeTitle,setStoreTitle] = useState("");
  const [storeDescription,setStoreDescription] = useState("");
  const [storePriceCode,setStorePriceCode] = useState("");
  const [storePriceAmount,setStorePriceAmount] = useState("10");
  const [storeRewardCode,setStoreRewardCode] = useState("");
  const [storeRewardAmount,setStoreRewardAmount] = useState("1");
  const [storeStockLimit,setStoreStockLimit] = useState("");
  const [storeTeamLimit,setStoreTeamLimit] = useState("");
  const [newTeamName,setNewTeamName] = useState("");
  const [encounterGameId,setEncounterGameId] = useState("");
  const [encounterTeamId,setEncounterTeamId] = useState("");
  const [encounterAppTeamId,setEncounterAppTeamId] = useState("");
  const [launchHtml,setLaunchHtml] = useState("");

  const login = useMutation(api.admin.login);
  const logout = useMutation(api.admin.logout);
  const data = useQuery(api.admin.overview, enabled && token ? {adminToken:token} : "skip") as any;
  const create = useMutation(api.admin.createObject);
  const update = useMutation(api.admin.updateObject);
  const addLoot = useMutation(api.admin.addLoot);
  const setStatus = useMutation(api.admin.setGameStatus);
  const setTeam = useMutation(api.admin.setTeamActive);
  const settlementData = useQuery(api.admin.settlementOverview, enabled && token ? {adminToken:token} : "skip") as any;
  const createSettlementRule = useMutation(api.admin.createSettlementRule);
  const lockSettlementRule = useMutation(api.admin.lockSettlementRule);
  const runSettlement = useMutation(api.admin.runSettlement);
  const createBankRate = useMutation(api.admin.createBankRate);
  const closeBankRate = useMutation(api.admin.closeBankRate);
  const createResource = useMutation(api.admin.createResource);
  const setInitialBalance = useMutation(api.admin.setInitialBalance);
  const storeCatalog = useQuery(api.admin.storeCatalogOverview, enabled && token ? {adminToken:token} : "skip") as any[] | undefined;
  const createStoreItem = useMutation(api.admin.createStoreItem);
  const setStoreItemActive = useMutation(api.admin.setStoreItemActive);
  const auctionOverview = useQuery(api.admin.auctionOverview, enabled && token ? {adminToken:token} : "skip") as any[] | undefined;
  const client = useConvex();
  const [dispatchOpen,setDispatchOpen] = useState(true);
  const [snapshot,setSnapshot] = useState<{key:string,data:any}>();
  const dispatchData = enabled && dispatchOpen && snapshot?.key===token ? snapshot.data : undefined;
  useEffect(()=>{
    setSnapshot(undefined);
    if(!enabled || !token || !dispatchOpen) return;
    let closed=false, busy=false;
    const load=async()=>{
      if(closed || busy || document.hidden) return;
      busy=true;
      try {
        const data=await client.query(api.admin.liveDispatch,{adminToken:token});
        if(!closed)setSnapshot({key:token,data});
      } catch {
        if(!closed)setSnapshot(undefined);
      } finally {busy=false;}
    };
    void load();
    const timer=setInterval(load,30000);
    document.addEventListener("visibilitychange",load);
    return ()=>{closed=true;clearInterval(timer);document.removeEventListener("visibilitychange",load);};
  },[enabled,token,client,dispatchOpen]);
  const [clock,setClock]=useState(Date.now);
  const [person,setPerson]=useState("all");
  useEffect(()=>{
    if(!enabled)return;
    const update=()=>setClock(Date.now());
    const timer=window.setInterval(update,10000);
    window.addEventListener("focus",update);
    return ()=>{clearInterval(timer);window.removeEventListener("focus",update);};
  },[enabled]);
  const liveDispatch=dispatchView(dispatchData,clock);
  const selectedPoints=(liveDispatch?.players??[]).filter((p:any)=>(dispatchTeamFilter==="all"||p.teamId===dispatchTeamFilter)&&(person==="all"||person===p.playerId));
  const activityLog = useQuery(api.admin.activityLog, enabled && token ? {adminToken:token} : "skip") as any[] | undefined;
  const adminCancelAuction = useMutation(api.economy.adminCancelAuction);
  const createAppTeam = useMutation(api.admin.createTeam);
  const linkEncounterTeam = useMutation(api.admin.linkEncounterTeam);
  const issueEncounterLaunchTicket = useMutation(api.admin.issueEncounterLaunchTicket);
  const encounterLinks = useQuery(api.admin.encounterTeamLinksOverview, enabled && token ? {adminToken:token} : "skip") as any[] | undefined;
  const reassignEncounterLink = useMutation(api.admin.reassignEncounterTeamLink);
  const revokeEncounterLink = useMutation(api.admin.revokeEncounterTeamLink);

  const run = async (fn:()=>Promise<any>, message:string) => { try { await fn(); onNotice(message); } catch(e) { onNotice(e instanceof Error ? e.message : "Ошибка"); } };
  if (!enabled) return <section className="panel content"><div className="eyebrow">ПАНЕЛЬ ОРГАНИЗАТОРА</div><h2>Вход администратора</h2><p>Ключ проверяется сервером и не сохраняется в браузере.</p><label>ADMIN_SECRET<input type="password" value={secret} onChange={e=>setSecret(e.target.value)}/></label><button className="primary" disabled={!secret} onClick={async()=>{try{const result = await login({adminSecret:secret});setToken(result.token);setSecret("");setEnabled(true);}catch(e){onNotice(e instanceof Error?e.message:"Ошибка проверки ключа");}}}>Открыть панель</button></section>;
  if (!data) return <section className="panel content"><h2>Загрузка панели…</h2><button onClick={()=>{void logout({adminToken:token});setEnabled(false);setToken("");setSecret("");}}>Закрыть</button></section>;
  return <section className="panel content">
    <div className="eyebrow">ПАНЕЛЬ ОРГАНИЗАТОРА</div><h2>Управление операцией</h2><Roster343 token={token} game={data.config}/><MoscowPanel token={token}/>{data.config?.mandatoryGps&&<p>GPS обязателен для каждого устройства. Допуск с 21:50, старт в 22:00 по Миассу. Включите запуск по расписанию заранее.</p>}
    <div className="rank"><span>Объекты: <b>{data.objects.length}</b></span><span>Команды: <b>{data.teams.length}</b></span><span>Статус: <b>{data.config?.status || "setup"}</b></span></div>
    <details open={dispatchOpen} onToggle={e=>setDispatchOpen(e.currentTarget.open)} className="enDispatch">
      <summary>Диспетчерская GPS · обновление раз в 30 с · {liveDispatch?.active?(clock<liveDispatch.startsAt?"Проверка GPS":"Игра идёт"):"Ожидание"}</summary>
      {!liveDispatch?<p>Подключаемся…</p>:!liveDispatch.active?<p>Вне игрового времени координаты скрыты.</p>:<>
        {liveDispatch.mandatoryGps&&<p>GPS подтверждён у {liveDispatch.roster.filter((p:any)=>p.hasPass&&liveDispatch.players.some((f:any)=>f.playerId===p.playerId&&f.age<120000)).length} из {liveDispatch.roster.length} зарегистрированных игроков. Состояние на момент последнего обновления.</p>}
        <p>Профилей {liveDispatch.roster.length} · свежих точек {liveDispatch.players.filter((p:any)=>p.signalStatus==="fresh").length} · без координат {liveDispatch.roster.length-liveDispatch.players.length}</p>
        <div className="enChoices">
        <label>Команда<select value={dispatchTeamFilter} onChange={e=>{setDispatchTeamFilter(e.target.value);setPerson("all")}}>
          <option value="all">Все команды</option>
          {liveDispatch.teams.map((team:any)=><option key={team.teamId} value={team.teamId}>{team.teamName} · {liveDispatch.players.filter((p:any)=>p.teamId===team.teamId).length}/{team.activePlayerCount}</option>)}
        </select></label>
        <label>Позывной<select value={person} onChange={e=>setPerson(e.target.value)}>
          <option value="all">Все игроки</option>
          {liveDispatch.roster.filter((p:any)=>dispatchTeamFilter==="all"||p.teamId===dispatchTeamFilter).map((p:any)=><option key={p.playerId} value={p.playerId}>{p.playerName} · {liveDispatch.teams.find((t:any)=>t.teamId===p.teamId)?.teamName}</option>)}
        </select></label></div>
        {selectedPoints.length?<Suspense fallback={<p>Загружаем карту…</p>}><DispatchMap players={selectedPoints}/></Suspense>:<p>Для выбранных игроков нет свежих координат.</p>}
        <p>До 2 мин — свежий сигнал. До 10 мин — последняя известная позиция. Затем метка скрывается. Выберите позывной, чтобы приблизить игрока.</p>
        {liveDispatch.teams.filter((team:any)=>dispatchTeamFilter==="all"||team.teamId===dispatchTeamFilter).map((team:any)=>{
          const list=liveDispatch.roster.filter((p:any)=>p.teamId===team.teamId&&(person==="all"||person===p.playerId));
          if(person!=="all"&&!list.length)return null;
          return <div key={team.teamId}><h4>{team.teamName} · {list.length}</h4>
            {!list.length&&<p>Нет зарегистрированных игроков</p>}
            {list.map((p:any)=>{
              const fix=selectedPoints.find((x:any)=>x.playerId===p.playerId);
              return <div className="rank" key={p.playerId}>
                <button onClick={()=>setPerson(person===p.playerId?"all":p.playerId)}>{p.playerName}</button>
                {liveDispatch.mandatoryGps&&<b>{p.hasPass&&fix&&fix.age<120000?"GPS подтверждён":"Нет допуска"}</b>}
                {fix?<span><b style={{color:fix.signalStatus==="fresh"?"#23ad86":"#c88729"}}>{fix.signalStatus==="fresh"?"Свежая":"Устаревает"}</b> · {Math.round(fix.age/1000)} с · ±{Math.ceil(fix.accuracy)} м<br/><small>{fix.latitude.toFixed(5)}, {fix.longitude.toFixed(5)}</small></span>:<span>Нет координат</span>}
              </div>})}</div>
        })}
      </>}
    </details>
    <details><summary>Досье команд · последние 50 версий ({data.dossiers?.length??0})</summary>
      {data.dossiers?.map((row:any)=><article className="panel" key={row.id}><b>{row.team} · {new Date(row.submittedAt).toLocaleString("ru-RU")}</b>
      <p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{row.claim}</p><small>Улики · {row.documents.join(", ")||"нет"}</small></article>)}
    </details>
    <details><summary>Перенос семи ключей из Старгорода</summary>
      <p>Проверьте результат команды в первой части. Каждый ключ открывает документы с соответствующим обозначением KEY-01 … KEY-07.</p>
      <label>Получатель ключа<select value={recipient} onChange={e=>setRecipient(e.target.value)}><option value="">Выберите команду</option>{data.teams.filter((t:any)=>t.active).map((t:any)=><option key={t._id} value={t._id}>{t.name}</option>)}</select></label>
      <label>Номер ключа<select value={slot} onChange={e=>setSlot(e.target.value)}>{[1,2,3,4,5,6,7].map(i=><option key={i} value={i}>KEY-0{i}</option>)}</select></label>
      <button disabled={!recipient} onClick={()=>run(async()=>{const result=await awardArchive({adminToken:token,teamId:recipient,slot:Number(slot)});if(result.duplicate)throw new Error("Этот ключ уже есть у команды");setRecipient("")},"Ключ перенесён")}>Выдать подтверждённый ключ</button>
    </details>
    <h3>Создать объект карты</h3>
    <label>Награда за подтверждённый захват<select value={rewardCode} onChange={e=>setRewardCode(e.target.value)}><option value="">Без начисления ресурсов</option>{[...(settlementData?.resources??[]),...(settlementData?.specialResources??[])].map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
    {rewardCode&&<label>Сумма начисления<input type="number" min="1" step="1" value={rewardValue} onChange={e=>setRewardValue(e.target.value)}/></label>}
    <div className="questions">
      <label>Код<input value={code} onChange={e=>setCode(e.target.value)} placeholder="M-01"/></label>
      <label>Название<input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Папка аукциона"/></label>
      <label>Тип<select value={kind} onChange={e=>setKind(e.target.value as any)}><option value="cache">Тайник</option><option value="complex">Комплексный</option><option value="archive">Архив</option><option value="rare">Редкая улика</option></select></label>
      <label>X %<input type="number" value={x} onChange={e=>setX(e.target.value)}/></label>
      <label>Y %<input type="number" value={y} onChange={e=>setY(e.target.value)}/></label>
      <label>Стат. очки захватов<input type="number" value={points} onChange={e=>setPoints(e.target.value)}/></label>
      <label>Полевой код (наносится на точку)<input value={fieldCode} onChange={e=>setFieldCode(e.target.value)} placeholder="Например, MOSKVA27"/></label>
      <label><input type="checkbox" checked={unique} onChange={e=>setUnique(e.target.checked)}/> Уникальный объект</label>
    </div>
    <button className="primary" onClick={()=>run(async()=>{if(fieldCode.trim().length<4)throw new Error("Укажите полевой код длиной не менее 4 символов");await create({adminToken:token,code,title,kind,x:Number(x),y:Number(y),points:Number(points),unique,fieldCode,status:"available",...(rewardCode?{reward:{resourceCode:rewardCode,amount:Number(rewardValue)}}:{})});setRewardCode("");setCode("");setTitle("");setFieldCode("");},"Объект добавлен")}>Добавить объект</button>
    <h3>Объекты</h3>
    {data.objects.map((o:any)=><div className="rank" key={o._id}><span><b>{o.code}</b> — {o.title}<br/><small>{o.x}%, {o.y}% · {o.points} стат. очков · {o.reward&&("+"+o.reward.amount+" "+o.reward.resourceCode+" · ")}{o.loot.length} предметов · {o.status}</small></span><button onClick={()=>run(()=>update({adminToken:token,objectId:o._id,status:o.status==="locked"?"available":o.status==="available"?"locked":"available"}),"Статус объекта изменён")}>{o.status==="locked"?"Открыть":o.status==="taken"?"Сбросить":"Закрыть"}</button><button onClick={()=>setObjectId(o._id)}>Добавить предмет</button></div>)}
    {objectId && <div className="panel"><h3>Предмет к объекту</h3><label>Название<input value={lootTitle} onChange={e=>setLootTitle(e.target.value)}/></label><label>Описание<input value={lootDescription} onChange={e=>setLootDescription(e.target.value)}/></label><label>Содержимое документа (если есть)<textarea value={documentContent} onChange={e=>setDocumentContent(e.target.value)} rows={5} placeholder="Полный текст секретного документа"/></label><label>Код ключа для открытия (необязательно)<input value={requiredBonusKeyCode} onChange={e=>setRequiredBonusKeyCode(e.target.value)} placeholder="KEY-01 … KEY-07"/></label><div className="questions"><label>Категория<select value={lootCategory} onChange={e=>setLootCategory(e.target.value as any)}><option value="document">Документ</option><option value="finance">Финансы</option><option value="identity">Личность</option><option value="key">Ключ</option><option value="evidence">Доказательство</option><option value="false_lead">Ложный след</option></select></label><label>Вес<input type="number" value={lootWeight} onChange={e=>setLootWeight(e.target.value)}/></label></div><button className="primary" onClick={()=>run(async()=>{await addLoot({adminToken:token,objectId,title:lootTitle,description:lootDescription,category:lootCategory,weight:Number(lootWeight),documentContent:documentContent||undefined,requiredBonusKeyCode:requiredBonusKeyCode||undefined});setLootTitle("");setLootDescription("");setDocumentContent("");setRequiredBonusKeyCode("");setObjectId("");},"Предмет добавлен")}>Сохранить предмет</button></div>}
    <h3>Создать команду приложения для теста</h3>
    <p>Создаётся отдельная команда с нулевым балансом. Секреты команды в браузер не выводятся.</p>
    <div className="questions">
      <label>Название команды<input value={newTeamName} onChange={e=>setNewTeamName(e.target.value)} maxLength={40} placeholder="Например, Тестовая команда 1"/></label>
    </div>
    <button className="primary" disabled={newTeamName.trim().length<2||newTeamName.trim().length>40} onClick={()=>run(async()=>{await createAppTeam({adminToken:token,name:newTeamName});setNewTeamName("");}, "Команда приложения создана")}>Создать команду</button>
    <ExpeditionSetup adminToken={token} gameStatus={data.config?.status??null}/>
    <FinishAdminPanel adminToken={token}/>
    <DossierAdminPanel adminToken={token} objects={data.objects} gameStatus={data.config?.status??null}/>
    <h3>Команды</h3>{data.teams.map((t:any)=><div className="rank" key={t._id}><span>{t.name} · {t.score} стат. очков</span><button onClick={()=>run(()=>setTeam({adminToken:token,teamId:t._id,active:!t.active}),"Статус команды изменён")}>{t.active?"Отключить":"Включить"}</button></div>)}

    <h3>Интеграция с Encounter: персональный запуск команды</h3>
    <p>Укажи ID команды из состава игры Encounter и соответствующую команду приложения. Сначала фиксируется проверенная связь, затем создаётся секретная ссылка. Ссылка действует 72 часа и может открываться на нескольких устройствах команды; не публикуй её в общем доступе.</p>
    <div className="questions">
      <label>ID игры Encounter<input value={encounterGameId} onChange={e=>setEncounterGameId(e.target.value)} placeholder="ID тестовой игры" /></label>
      <label>ID команды Encounter<input value={encounterTeamId} onChange={e=>setEncounterTeamId(e.target.value)} placeholder="ID из списка участников Encounter" /></label>
      <label>Команда приложения<select value={encounterAppTeamId} onChange={e=>setEncounterAppTeamId(e.target.value)}><option value="">Выберите команду</option>{data.teams.filter((t:any)=>t.active).map((t:any)=><option key={t._id} value={t._id}>{t.name}</option>)}</select></label>
    </div>
    <button className="primary" disabled={!/^[0-9]{1,20}$/.test(encounterGameId)||!/^[0-9]{1,20}$/.test(encounterTeamId)||!encounterAppTeamId} onClick={()=>run(async()=>{
      await linkEncounterTeam({adminToken:token,encounterGameId,encounterTeamId,teamId:encounterAppTeamId as any});
      const result=await issueEncounterLaunchTicket({adminToken:token,encounterGameId,encounterTeamId,expiresInHours:72});
      const url=window.location.origin+"/level#ticket="+result.ticket;
      setLaunchHtml('<iframe src="'+url+'" title="Игровой интерфейс Encounter" width="100%" height="760" style="border:0" allow="geolocation"></iframe>');
    },"Персональная ссылка запуска создана")}>Подтвердить связь и создать ссылку</button>
    <h4>Существующие связи Encounter</h4>
    {!encounterLinks ? <p>Загрузка связей…</p> : encounterLinks.length === 0 ? <p>Связей пока нет.</p> : encounterLinks.map((link:any)=><div className="rank" key={link._id}>
      <span><b>Игра {link.encounterGameId} · команда {link.encounterTeamId}</b><br/>
        <small>Команда приложения: {link.teamName} · {link.status === "verified" ? "подтверждена" : link.status === "revoked" ? "отозвана" : "ожидает проверки"} · {link.teamActive ? "активна" : "отключена"}</small>
      </span>
      {link.status === "verified" && <>
        <button disabled={!encounterAppTeamId || encounterAppTeamId === link.teamId} onClick={()=>run(async()=>{
          if(!window.confirm(`Переназначить связь игры ${link.encounterGameId}, команды ${link.encounterTeamId} с «${link.teamName}» на выбранную команду приложения?`)) return;
          await reassignEncounterLink({adminToken:token,linkId:link._id,teamId:encounterAppTeamId as any});
        },"Связь переназначена")}>Переназначить на выбранную команду</button>
        <button onClick={()=>run(async()=>{
          if(!window.confirm(`Отозвать связь игры ${link.encounterGameId}, команды ${link.encounterTeamId}?`)) return;
          await revokeEncounterLink({adminToken:token,linkId:link._id});
        },"Связь отозвана")}>Отвязать</button>
      </>}
    </div>)}
    {launchHtml && <div className="panel"><b>HTML для персонального задания Encounter</b><p>Вставь этот код в HTML первого задания, назначенного только указанной команде. Ссылка — секретный ключ команды.</p><textarea readOnly value={launchHtml} rows={4} /><button onClick={()=>{void navigator.clipboard?.writeText(launchHtml).then(()=>onNotice("HTML скопирован")).catch(()=>onNotice("Не удалось скопировать автоматически — выдели текст вручную"));}}>Скопировать HTML</button></div>}

    <h3>Состояние игры</h3>
    <button onClick={()=>run(()=>setStatus({adminToken:token,title:"Двенадцать стульев. Часть II. В Москве",status:"setup",startsAt:data.config?.mandatoryGps?data.config.startsAt:Date.now(),endsAt:data.config?.mandatoryGps?data.config.endsAt:Date.now()+14400000,inventoryLimit:12}),"Режим подготовки")}>Подготовка</button>
    <button onClick={()=>run(()=>setStatus({adminToken:token,title:"Двенадцать стульев. Часть II. В Москве",status:"live",startsAt:data.config?.mandatoryGps?data.config.startsAt:Date.now(),endsAt:data.config?.mandatoryGps?data.config.endsAt:Date.now()+14400000,inventoryLimit:12}),data.config?.mandatoryGps?"Старт по расписанию разрешён":"Игра запущена")}>{data.config?.mandatoryGps?"Разрешить старт по расписанию":"Запустить"}</button>
    <button onClick={()=>run(()=>setStatus({adminToken:token,title:"Двенадцать стульев. Часть II. В Москве",status:"finished",startsAt:data.config?.mandatoryGps?data.config.startsAt:Date.now(),endsAt:data.config?.mandatoryGps?data.config.endsAt:Date.now()+14400000,inventoryLimit:12}),"Игра завершена")}>Завершить</button>


    <h3>Журнал действий</h3>
    <p>Последние 100 записанных событий. Журнал показывает только действия, которые приложение действительно сохранило; отсутствие события не означает, что действие не происходило.</p>
    <label>Фильтр по команде
      <select value={activityTeamFilter} onChange={e=>setActivityTeamFilter(e.target.value)}>
        <option value="all">Все команды и системные события</option>
        {data.teams.map((team:any)=><option key={team._id} value={team._id}>{team.name}</option>)}
      </select>
    </label>
    {!activityLog ? null : (() => {
      const events = activityLog.filter((event:any)=>activityTeamFilter==="all" || event.teamId===activityTeamFilter);
      const fieldCount = events.filter((event:any)=>event.eventType==="field").length;
      const economyCount = events.filter((event:any)=>event.eventType==="economy").length;
      const byTeam = new Map<string,{name:string,count:number,lastAt:number}>(); 
      for (const event of events) {
        if (!event.teamId) continue;
        const current = byTeam.get(event.teamId) ?? {name:event.teamName || "Команда",count:0,lastAt:0};
        current.count += 1;
        current.lastAt = Math.max(current.lastAt,event.createdAt);
        byTeam.set(event.teamId,current);
      }
      const busiest = [...byTeam.values()].sort((a,b)=>b.count-a.count)[0];
      const now = Date.now();
      const bucketMs = 15 * 60_000;
      const windowStart = now - 2 * 60 * 60_000;
      const buckets = Array.from({length:8},(_,index)=>({
        start:windowStart + index * bucketMs,
        end:windowStart + (index + 1) * bucketMs,
        count:events.filter((event:any)=>event.createdAt >= windowStart + index * bucketMs && event.createdAt < windowStart + (index + 1) * bucketMs).length,
      }));
      const maxBucket = Math.max(1,...buckets.map(bucket=>bucket.count));
      const teamActivity = [...byTeam.entries()].map(([teamId,team])=>({
        teamId,...team,minutesSinceLast:Math.max(0,Math.floor((now-team.lastAt)/60_000)),
      })).sort((a,b)=>b.lastAt-a.lastAt);
      return <>
        <div className="rank">
          <span>Событий в выборке (макс. 100)</span><b>{events.length}</b>
          <span>Полевые действия</span><b>{fieldCount}</b>
          <span>Экономические операции</span><b>{economyCount}</b>
        </div>
        {busiest && <p><small>Больше всего записей в этой выборке: {busiest.name} — {busiest.count}. Это число записанных событий, а не оценка качества игры или фактической активности вне приложения.</small></p>}
        <h4>Динамика записанных событий за последние 2 часа</h4>
        <p><small>Интервалы по 15 минут. Учитываются только события из текущей выборки последних 100 записей; пустой интервал не доказывает отсутствие действий команды.</small></p>
        <div className="activity-timeline" role="img" aria-label="Количество записанных событий по 15-минутным интервалам за последние два часа">
          {buckets.map((bucket:any,index:number)=><div className="activity-bucket" key={bucket.start} title={`${new Date(bucket.start).toLocaleTimeString()}–${new Date(bucket.end).toLocaleTimeString()}: ${bucket.count} событий`}>
            <div className="activity-bar-wrap"><div className="activity-bar" style={{height:`${Math.max(bucket.count ? 8 : 2,(bucket.count/maxBucket)*100)}%`}} /></div>
            <b>{bucket.count}</b><small>{new Date(bucket.start).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</small>
          </div>)}
        </div>
        <h4>Последнее зарегистрированное событие по командам</h4>
        {teamActivity.length===0 ? <p>В выборке нет событий, привязанных к командам.</p> : teamActivity.map((team:any)=><div className="rank" key={team.teamId}>
          <span><b>{team.name}</b><br/><small>Последняя запись: {new Date(team.lastAt).toLocaleString()} · событий в выборке: {team.count}</small></span>
          <b>{team.minutesSinceLast < 1 ? "менее минуты назад" : `${team.minutesSinceLast} мин. назад`}</b>
        </div>)}
        <p><small>«Нет зарегистрированных событий» означает только отсутствие записи в журнале. Это не показатель физического местонахождения, активности или бездействия команды.</small></p>
      </>;
    })()}
    {!activityLog ? <p>Загрузка журнала…</p> : activityLog.filter((event:any)=>activityTeamFilter==="all" || event.teamId===activityTeamFilter).length===0 ? <p>Записанных событий нет.</p> :
      activityLog.filter((event:any)=>activityTeamFilter==="all" || event.teamId===activityTeamFilter).map((event:any)=><div className="rank" key={event.id}>
        <span><b>{event.teamName || "Система"}</b>{event.objectCode ? " · "+event.objectCode : ""}<br/><small>{event.action} · {event.detail}</small></span>
        <small>{new Date(event.createdAt).toLocaleString()}</small>
      </div>)}

    <h3>Активные аукционы</h3>
    <p>Принудительная отмена возвращает лот продавцу и все действующие резервы ставок участникам. Перебитые ставки уже возвращены ранее.</p>
    {!auctionOverview ? <p>Загрузка аукционов…</p> : auctionOverview.length===0 ? <p>Активных аукционов нет.</p> : auctionOverview.map((auction:any)=><div className="rank" key={auction.id}>
      <span><b>{auction.sellerName}</b> · лот {auction.lotAmount} {auction.lotResourceCode}<br/><small>
        Ставок: {auction.bidCount} · текущая ставка: {auction.highestBidAmount??"нет"} {auction.bidResourceCode}
        {auction.highestBidderName ? " · лидер: "+auction.highestBidderName : ""}<br/>
        Завершение: {new Date(auction.endsAt).toLocaleString()}
      </small></span>
      <button className="danger" onClick={()=>run(async()=>{
        if(!window.confirm("Отменить аукцион? Лот и действующая ставка будут возвращены владельцам.")) return;
        const result=await adminCancelAuction({adminToken:token,auctionId:auction.id});
        onNotice(result.duplicate?"Аукцион уже закрыт.":"Аукцион отменён. Возвращённых действующих ставок: "+(result.refundedBids??0)+".");
      },"Аукцион отменён")}>Отменить торги</button>
    </div>)}

    <h3>Настройка ресурсов и стартовых балансов</h3>
    {!settlementData ? <p>Загрузка конфигурации…</p> : <>
      <div className="questions">
        <label>Код ресурса<input value={resourceCode} onChange={e=>setResourceCode(e.target.value)} placeholder="CAPITAL / INFLUENCE"/></label>
        <label>Название<input value={resourceName} onChange={e=>setResourceName(e.target.value)} placeholder="Капитал / Влияние"/></label>
        <label>Единица<input value={resourceUnit} onChange={e=>setResourceUnit(e.target.value)}/></label>
        <label>Роль<select value={resourceRole} onChange={e=>{const role=e.target.value as "primary"|"special";setResourceRole(role);if(role==="special")setResourceBankable(false);}}><option value="primary">Основной</option><option value="special">Специальный</option></select></label>
        <label><input type="checkbox" checked={resourceTransferable} onChange={e=>setResourceTransferable(e.target.checked)}/> Можно передавать</label>
        <label><input type="checkbox" checked={resourceBankable} onChange={e=>setResourceBankable(e.target.checked)}/> Доступен для банка</label>
        <label><input type="checkbox" checked={resourceConvertible} onChange={e=>setResourceConvertible(e.target.checked)}/> Разрешена конвертация</label>
      </div>
      <button className="primary" disabled={!resourceCode.trim()||resourceName.trim().length<2||!resourceUnit.trim()||(resourceRole==="primary"&&!resourceBankable)} onClick={()=>run(async()=>{await createResource({adminToken:token,code:resourceCode,name:resourceName,unit:resourceUnit,role:resourceRole,transferable:resourceTransferable,bankable:resourceBankable,convertible:resourceConvertible});setResourceCode("");setResourceName("");}, "Ресурс создан")}>Создать ресурс</button>
      <h4>Стартовый баланс (только до запуска)</h4>
      <div className="questions">
        <label>Команда<select value={initialTeamId} onChange={e=>setInitialTeamId(e.target.value)}><option value="">Выбери команду</option>{settlementData.teams.filter((t:any)=>t.active).map((t:any)=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Ресурс<select value={initialResourceCode} onChange={e=>setInitialResourceCode(e.target.value)}><option value="">Выбери ресурс</option>{[...settlementData.resources,...settlementData.specialResources].map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
        <label>Количество<input type="number" min="0" step="1" value={initialAmount} onChange={e=>setInitialAmount(e.target.value)}/></label>
      </div>
      <button className="primary" disabled={settlementData.game?.status!=="setup"||!initialTeamId||!initialResourceCode||!Number.isSafeInteger(Number(initialAmount))||Number(initialAmount)<0} onClick={()=>run(()=>setInitialBalance({adminToken:token,teamId:initialTeamId as any,resourceCode:initialResourceCode,amount:Number(initialAmount),idempotencyKey:crypto.randomUUID()}),"Стартовый баланс установлен")}>Установить стартовый баланс</button>
    </>}

    <h3>Банк и курс обмена</h3>
    <p>Разрешено только направление: основной ресурс → специальный ресурс. Обратный обмен и комиссия отключены. Курс после создания не редактируется — для изменения создаётся новая версия.</p>
    {!settlementData ? <p>Загрузка ресурсов…</p> : <>
      <div className="questions">
        <label>Версия курса<input type="number" min="1" step="1" value={bankVersion} onChange={e=>setBankVersion(e.target.value)}/></label>
        <label>Основной ресурс<select value={primaryResourceCode} onChange={e=>setPrimaryResourceCode(e.target.value)}><option value="">Выбери основной ресурс</option>{settlementData.resources.map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
        <label>Получаемый специальный ресурс<select value={bankToResource} onChange={e=>setBankToResource(e.target.value)}><option value="">Выбери специальный ресурс</option>{settlementData.specialResources.map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
        <label>Числитель курса<input type="number" min="1" step="1" value={bankNumerator} onChange={e=>setBankNumerator(e.target.value)}/></label>
        <label>Знаменатель курса<input type="number" min="1" step="1" value={bankDenominator} onChange={e=>setBankDenominator(e.target.value)}/></label>
      </div>
      <button className="primary" disabled={!primaryResourceCode||!bankToResource||!Number.isSafeInteger(Number(bankVersion))||Number(bankVersion)<1||!Number.isSafeInteger(Number(bankNumerator))||Number(bankNumerator)<1||!Number.isSafeInteger(Number(bankDenominator))||Number(bankDenominator)<1} onClick={()=>run(()=>createBankRate({adminToken:token,version:Number(bankVersion),fromResource:primaryResourceCode,toResource:bankToResource,rateNumerator:Number(bankNumerator),rateDenominator:Number(bankDenominator),effectiveFrom:Date.now()+60000}),"Курс банка создан и начнёт действовать через минуту")}>Создать курс (старт через 1 минуту)</button>
      {settlementData.bankRates.map((rate:any)=><div className="rank" key={rate._id}>
        <span><b>Курс v{rate.version}</b> · {rate.fromResource} → {rate.toResource}<br/><small>{rate.rateNumerator}/{rate.rateDenominator} · комиссия {rate.feeBasisPoints/100}% · {rate.effectiveTo!==undefined?"назначено закрытие":"активен"}</small></span>
        {rate.active&&rate.effectiveTo===undefined&&<button onClick={()=>run(()=>closeBankRate({adminToken:token,version:rate.version,effectiveTo:Date.now()+60000}),"Курс будет закрыт через минуту")}>Закрыть через минуту</button>}
      </div>)}
    </>}


    <h3>Магазин: каталог товаров</h3>
    <p>Каталог настраивается только до запуска игры. Цена списывается из одного ресурса, награда зачисляется в другой.</p>
    <div className="questions">
      <label>Код товара<input value={storeCode} onChange={e=>setStoreCode(e.target.value)} placeholder="CLUE_PACK"/></label>
      <label>Название<input value={storeTitle} onChange={e=>setStoreTitle(e.target.value)} placeholder="Пакет подсказок"/></label>
      <label>Описание<input value={storeDescription} onChange={e=>setStoreDescription(e.target.value)} placeholder="Что получает команда"/></label>
      <label>Ресурс цены<select value={storePriceCode} onChange={e=>setStorePriceCode(e.target.value)}><option value="">Выберите ресурс</option>{settlementData?.resources.concat(settlementData.specialResources).map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
      <label>Цена<input type="number" min="1" step="1" value={storePriceAmount} onChange={e=>setStorePriceAmount(e.target.value)}/></label>
      <label>Ресурс награды<select value={storeRewardCode} onChange={e=>setStoreRewardCode(e.target.value)}><option value="">Выберите ресурс</option>{settlementData?.resources.concat(settlementData.specialResources).map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
      <label>Количество награды<input type="number" min="1" step="1" value={storeRewardAmount} onChange={e=>setStoreRewardAmount(e.target.value)}/></label>
      <label>Общий запас (пусто — без лимита)<input type="number" min="1" step="1" value={storeStockLimit} onChange={e=>setStoreStockLimit(e.target.value)}/></label>
      <label>Лимит на команду (пусто — без лимита)<input type="number" min="1" step="1" value={storeTeamLimit} onChange={e=>setStoreTeamLimit(e.target.value)}/></label>
    </div>
    <button className="primary" disabled={data.config?.status!=="setup"||!storeCode.trim()||storeTitle.trim().length<2||!storePriceCode||!storeRewardCode||storePriceCode===storeRewardCode||!Number.isSafeInteger(Number(storePriceAmount))||Number(storePriceAmount)<=0||!Number.isSafeInteger(Number(storeRewardAmount))||Number(storeRewardAmount)<=0|| (storeStockLimit!==""&&(!Number.isSafeInteger(Number(storeStockLimit))||Number(storeStockLimit)<=0)) || (storeTeamLimit!==""&&(!Number.isSafeInteger(Number(storeTeamLimit))||Number(storeTeamLimit)<=0))} onClick={()=>run(async()=>{
      await createStoreItem({adminToken:token,code:storeCode,title:storeTitle,description:storeDescription,priceResourceCode:storePriceCode,priceAmount:Number(storePriceAmount),rewardResourceCode:storeRewardCode,rewardAmount:Number(storeRewardAmount),stockLimit:storeStockLimit===""?undefined:Number(storeStockLimit),perTeamLimit:storeTeamLimit===""?undefined:Number(storeTeamLimit)});
      setStoreCode("");setStoreTitle("");setStoreDescription("");setStorePriceCode("");setStoreRewardCode("");setStoreStockLimit("");setStoreTeamLimit("");
    },"Товар добавлен в каталог")}>Добавить товар</button>
    <h4>Текущий каталог</h4>
    {!storeCatalog?<p>Загрузка каталога…</p>:storeCatalog.length?storeCatalog.map((item:any)=><div className="rank" key={item._id}>
      <span><b>{item.title}</b> ({item.code})<br/><small>{item.priceAmount} {item.priceResourceName} → {item.rewardAmount} {item.rewardResourceName} · Продано: {item.stockSold}{item.stockLimit===undefined?"":"/"+item.stockLimit} · {item.active?"В продаже":"Снято"}</small></span>
      <button disabled={data.config?.status!=="setup"} onClick={()=>run(()=>setStoreItemActive({adminToken:token,itemId:item._id,active:!item.active}),item.active?"Товар снят с продажи":"Товар возвращён в продажу")}>{item.active?"Снять":"Включить"}</button>
    </div>):<p>Товаров пока нет.</p>}

    <h3>Итоговый расчёт</h3>
    {!settlementData ? <p>Загрузка параметров расчёта…</p> : <>
      <p>Сессия: <b>{settlementData.game?.title || "Не определена"}</b> · статус: <b>{settlementData.game?.status || "ошибка конфигурации"}</b></p>
      <p>Формула первой версии: остаток основного ресурса × 1. Влияние, предметы, ключи и статистические очки захватов не учитываются.</p>
      <div className="questions">
        <label>Версия правил<input type="number" min="1" step="1" value={settlementVersion} onChange={e=>setSettlementVersion(e.target.value)}/></label>
        <label>Основной ресурс<select value={primaryResourceCode} onChange={e=>setPrimaryResourceCode(e.target.value)}><option value="">Выбери ресурс</option>{settlementData.resources.map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
      </div>
      <button className="primary" disabled={settlementData.game?.status!=="setup" || !primaryResourceCode || !Number.isSafeInteger(Number(settlementVersion)) || Number(settlementVersion)<1} onClick={()=>run(async()=>{await createSettlementRule({adminToken:token,version:Number(settlementVersion),primaryResourceCode});}, "Черновик правил расчёта создан")}>Создать черновик правил</button>
      {settlementData.rules.map((rule:any)=><div className="rank" key={rule._id}>
        <span><b>Правила v{rule.version}</b> · {rule.primaryResourceCode || "ресурс не указан"} · 1:1 · {rule.status}</span>
        {rule.status==="draft" && <button disabled={settlementData.game?.status!=="setup"} onClick={()=>run(()=>lockSettlementRule({adminToken:token,version:rule.version}),"Правила заблокированы")}>Заблокировать</button>}
        {rule.status==="locked" && <button disabled={settlementData.game?.status!=="finished" || settlementData.results.some((r:any)=>r.rulesVersion===rule.version)} onClick={()=>run(()=>runSettlement({adminToken:token,rulesVersion:rule.version}),"Итоговый расчёт выполнен")}>Рассчитать итоги</button>}
      </div>)}
      {settlementData.results.length>0 && <>
        <h4>Зафиксированные результаты</h4>
        {settlementData.results.map((result:any,index:number)=><div className="rank" key={result.teamId}><span>{index+1}. {result.teamName}</span><b>{result.totalScore}</b></div>)}
        <small>Это сохранённый снимок итогов. Изменение балансов после расчёта не меняет рейтинг.</small>
      </>}
    </>}

    <button onClick={()=>{void logout({adminToken:token});setEnabled(false);setToken("");setSecret("");}}>Закрыть панель</button>
  </section>;
}

function dispatchView(data:any,now:number){
  if(!data?.active)return data;
  if(now>=data.endsAt)return {active:false};
  const players=data.players.map((p:any)=>{
    const age=Math.max(0,now-Math.min(p.measuredAt,p.receivedAt));
    return {...p,age,signalStatus:age<=120000?"fresh":"aging"};
  }).filter((p:any)=>p.age<600000);
  return {...data,players,roster:data.roster??players};
}
