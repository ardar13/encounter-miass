import { useState } from "react";
import { anyApi } from "convex/server";
import { useMutation, useQuery } from "convex/react";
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
  const liveDispatch = useQuery(api.admin.liveDispatch, enabled && token ? {adminToken:token} : "skip") as any;
  const activityLog = useQuery(api.admin.activityLog, enabled && token ? {adminToken:token} : "skip") as any[] | undefined;
  const adminCancelAuction = useMutation(api.economy.adminCancelAuction);

  const run = async (fn:()=>Promise<any>, message:string) => { try { await fn(); onNotice(message); } catch(e) { onNotice(e instanceof Error ? e.message : "Ошибка"); } };
  if (!enabled) return <section className="panel content"><div className="eyebrow">ПАНЕЛЬ ОРГАНИЗАТОРА</div><h2>Вход администратора</h2><p>Ключ проверяется сервером и не сохраняется в браузере.</p><label>ADMIN_SECRET<input type="password" value={secret} onChange={e=>setSecret(e.target.value)}/></label><button className="primary" disabled={!secret} onClick={async()=>{try{const result = await login({adminSecret:secret});setToken(result.token);setSecret("");setEnabled(true);}catch(e){onNotice(e instanceof Error?e.message:"Ошибка проверки ключа");}}}>Открыть панель</button></section>;
  if (!data) return <section className="panel content"><h2>Загрузка панели…</h2><button onClick={()=>{void logout({adminToken:token});setEnabled(false);setToken("");setSecret("");}}>Закрыть</button></section>;
  return <section className="panel content">
    <div className="eyebrow">ПАНЕЛЬ ОРГАНИЗАТОРА</div><h2>Управление операцией</h2>
    <div className="rank"><span>Объекты: <b>{data.objects.length}</b></span><span>Команды: <b>{data.teams.length}</b></span><span>Статус: <b>{data.config?.status || "setup"}</b></span></div>
    <h3>Создать объект карты</h3>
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
    <button className="primary" onClick={()=>run(async()=>{if(fieldCode.trim().length<4)throw new Error("Укажите полевой код длиной не менее 4 символов");await create({adminToken:token,code,title,kind,x:Number(x),y:Number(y),points:Number(points),unique,fieldCode,status:"available"});setCode("");setTitle("");setFieldCode("");},"Объект добавлен")}>Добавить объект</button>
    <h3>Объекты</h3>
    {data.objects.map((o:any)=><div className="rank" key={o._id}><span><b>{o.code}</b> — {o.title}<br/><small>{o.x}%, {o.y}% · {o.points} стат. очков · {o.loot.length} предметов · {o.status}</small></span><button onClick={()=>run(()=>update({adminToken:token,objectId:o._id,status:o.status==="locked"?"available":o.status==="available"?"locked":"available"}),"Статус объекта изменён")}>{o.status==="locked"?"Открыть":o.status==="taken"?"Сбросить":"Закрыть"}</button><button onClick={()=>setObjectId(o._id)}>Добавить предмет</button></div>)}
    {objectId && <div className="panel"><h3>Предмет к объекту</h3><label>Название<input value={lootTitle} onChange={e=>setLootTitle(e.target.value)}/></label><label>Описание<input value={lootDescription} onChange={e=>setLootDescription(e.target.value)}/></label><label>Содержимое документа (если есть)<textarea value={documentContent} onChange={e=>setDocumentContent(e.target.value)} rows={5} placeholder="Полный текст секретного документа"/></label><label>Код ключа для открытия (необязательно)<input value={requiredBonusKeyCode} onChange={e=>setRequiredBonusKeyCode(e.target.value)} placeholder="KEY-01 … KEY-07"/></label><div className="questions"><label>Категория<select value={lootCategory} onChange={e=>setLootCategory(e.target.value as any)}><option value="document">Документ</option><option value="finance">Финансы</option><option value="identity">Личность</option><option value="key">Ключ</option><option value="evidence">Доказательство</option><option value="false_lead">Ложный след</option></select></label><label>Вес<input type="number" value={lootWeight} onChange={e=>setLootWeight(e.target.value)}/></label></div><button className="primary" onClick={()=>run(async()=>{await addLoot({adminToken:token,objectId,title:lootTitle,description:lootDescription,category:lootCategory,weight:Number(lootWeight),documentContent:documentContent||undefined,requiredBonusKeyCode:requiredBonusKeyCode||undefined});setLootTitle("");setLootDescription("");setDocumentContent("");setRequiredBonusKeyCode("");setObjectId("");},"Предмет добавлен")}>Сохранить предмет</button></div>}
    <h3>Команды</h3>{data.teams.map((t:any)=><div className="rank" key={t._id}><span>{t.name} · {t.score} стат. очков</span><button onClick={()=>run(()=>setTeam({adminToken:token,teamId:t._id,active:!t.active}),"Статус команды изменён")}>{t.active?"Отключить":"Включить"}</button></div>)}
    <h3>Состояние игры</h3>
    <button onClick={()=>run(()=>setStatus({adminToken:token,title:"Двенадцать стульев. Часть II. В Москве",status:"setup",startsAt:Date.now(),endsAt:Date.now()+14400000,inventoryLimit:12}),"Режим подготовки")}>Подготовка</button>
    <button onClick={()=>run(()=>setStatus({adminToken:token,title:"Двенадцать стульев. Часть II. В Москве",status:"live",startsAt:Date.now(),endsAt:Date.now()+14400000,inventoryLimit:12}),"Игра запущена")}>Запустить</button>
    <button onClick={()=>run(()=>setStatus({adminToken:token,title:"Двенадцать стульев. Часть II. В Москве",status:"finished",startsAt:Date.now(),endsAt:Date.now()+14400000,inventoryLimit:12}),"Игра завершена")}>Завершить</button>


    <h3>Диспетчерская: геопозиции игроков</h3>
    <p>Показываются только последние точки, которые игроки отправили вручную. Фоновое отслеживание не используется. Данные доступны только организатору во время активной игры.</p>
    {!liveDispatch ? <p>Загрузка геопозиций…</p> : !liveDispatch.active ? <p>Игра не активна. Геопозиции скрыты.</p> : <>
      <div className="rank"><span>Команд в игре</span><b>{liveDispatch.teams.length}</b><span>Игроков с актуальной точкой</span><b>{liveDispatch.players.length}</b></div>
      <h4>Сводка по командам</h4>
      {liveDispatch.teams.map((team:any)=><div className="rank" key={team.teamId}>
        <span><b>{team.teamName}</b><br/><small>Игроков: {team.activePlayerCount} · передали точку: {team.sharingPlayerCount}
          {team.lastReceivedAt ? ` · последняя: ${new Date(team.lastReceivedAt).toLocaleTimeString()}` : " · координат нет"}</small></span>
        <b>{team.signalStatus === "fresh" ? "Сигнал свежий" : team.signalStatus === "aging" ? "Сигнал устаревает" : "Нет сигнала"}</b>
      </div>)}
      <h4>Карта последних точек</h4>
      <label>Показать команду
        <select value={dispatchTeamFilter} onChange={e=>setDispatchTeamFilter(e.target.value)}>
          <option value="all">Все команды</option>
          {liveDispatch.teams.map((team:any)=><option key={team.teamId} value={team.teamId}>{team.teamName}</option>)}
        </select>
      </label>
      {(() => {
        const points = liveDispatch.players.filter((p:any)=>dispatchTeamFilter==="all" || p.teamId===dispatchTeamFilter);
        if (!points.length) return <p>Для выбранной команды нет актуальных координат.</p>;
        const minLon=Math.min(...points.map((p:any)=>p.longitude)), maxLon=Math.max(...points.map((p:any)=>p.longitude));
        const minLat=Math.min(...points.map((p:any)=>p.latitude)), maxLat=Math.max(...points.map((p:any)=>p.latitude));
        const lonSpan=Math.max(maxLon-minLon,0.0001), latSpan=Math.max(maxLat-minLat,0.0001);
        const colorFor=(name:string) => {
          let hash=0; for(let i=0;i<name.length;i++) hash=(hash*31+name.charCodeAt(i))|0;
          return `hsl(${Math.abs(hash)%360} 68% 62%)`;
        };
        return <div className="map" style={{minHeight:360,marginTop:12}}>
          <svg viewBox="0 0 1000 600" role="img" aria-label="Схема расположения последних добровольно переданных координат">
            {Array.from({length:9},(_,i)=><line key={`v${i}`} x1={50+i*112.5} y1="35" x2={50+i*112.5} y2="565" stroke="#38504b" strokeWidth="1" strokeDasharray="3 8"/>)}
            {Array.from({length:5},(_,i)=><line key={`h${i}`} x1="50" y1={35+i*132.5} x2="950" y2={35+i*132.5} stroke="#38504b" strokeWidth="1" strokeDasharray="3 8"/>)}
            <text x="65" y="25" fill="#9eb0a7" fontSize="16">СЕВЕР ↑</text>
            {points.map((p:any)=>{
              const x=50+(p.longitude-minLon)/lonSpan*900;
              const y=35+(maxLat-p.latitude)/latSpan*530;
              const color=colorFor(p.teamName);
              return <g key={p.playerId}>
                <circle cx={x} cy={y} r="18" fill={color} fillOpacity=".22" stroke={color} strokeWidth="3"/>
                <circle cx={x} cy={y} r="6" fill={color}/>
                <text x={x+13} y={y-13} fill="#f2f4ed" fontSize="17" stroke="#142126" strokeWidth="4" paintOrder="stroke">{p.teamName}</text>
                <title>{p.teamName} · {p.playerName} · {p.signalStatus==="fresh"?"свежая точка":"точка старше 2 минут"}</title>
              </g>;
            })}
          </svg>
        </div>;
      })()}
      <p><small>Это схема взаимного расположения координат, не дорожная карта и не трек движения. Цвет команды стабилен по её названию. Для просмотра адресного контекста откройте точку в OpenStreetMap.</small></p>
      <h4>Последние координаты</h4>
      {liveDispatch.players.filter((p:any)=>dispatchTeamFilter==="all" || p.teamId===dispatchTeamFilter).length === 0 ? <p>Пока нет игроков, добровольно передавших координаты.</p> : liveDispatch.players.filter((p:any)=>dispatchTeamFilter==="all" || p.teamId===dispatchTeamFilter).map((player:any)=><div className="rank" key={player.playerId}>
        <span><b>{player.teamName}</b> · {player.playerName}<br/><small>{player.signalStatus === "fresh" ? "Свежая точка" : "Точка старше 2 минут"} · точность ±{Math.round(player.accuracy)} м · получено {new Date(player.receivedAt).toLocaleTimeString()}</small></span>
        <a href={`https://www.openstreetmap.org/?mlat=${player.latitude}&mlon=${player.longitude}#map=17/${player.latitude}/${player.longitude}`} target="_blank" rel="noreferrer">Открыть карту</a>
      </div>)}
    </>}

    <h3>Журнал действий</h3>
    <p>Последние 100 записанных событий. Журнал показывает только действия, которые приложение действительно сохранило; отсутствие события не означает, что действие не происходило.</p>
    <label>Фильтр по команде
      <select value={activityTeamFilter} onChange={e=>setActivityTeamFilter(e.target.value)}>
        <option value="all">Все команды и системные события</option>
        {data.teams.map((team:any)=><option key={team._id} value={team._id}>{team.name}</option>)}
      </select>
    </label>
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
