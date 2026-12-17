import answers from "./organizer-key.json";
import Gps from "./Gps";
import AdminPanel from "./AdminPanel";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { anyApi } from "convex/server";
import { useMutation as useRealMutation, useQuery as useRealQuery } from "convex/react";
import * as actualOps from "./pendingOperations";
import * as actualStorage from "./storage";
import {practice,captains,usePracticeMutation,usePracticeQuery,localOnly} from "./practice";
const useQuery=practice?usePracticeQuery:useRealQuery;
const useMutation=practice?usePracticeMutation:useRealMutation;
const {getPendingOperation,clearPendingOperation}=practice?localOnly:actualOps;
const {isPersistentStorageAvailable,readStoredValue,removeStoredValue,writeStoredValue}=practice?localOnly:actualStorage;

type Tab = "map" | "inventory" | "store" | "auction" | "economy" | "dossier" | "ranking" | "team" | "admin";
import {pinsFor} from "./cityModel";
const CityMap=lazy(()=>import("./CityMap"));
const api = anyApi;
const TOKEN_KEY = "encounter_team_token";
const NAME_KEY = "encounter_team_name";
const PENDING_REGISTRATION_KEY = "encounter_pending_registration";
declare const __APP_PREVIEW__: boolean;



function CaptainCodeSheet(){return <ul>{answers.map(a=><li key={a.point}>{a.point.slice(-2)}: <code>{a.answer}</code></li>)}</ul>;}

export default function App({ encounterMode = false, initialTeamToken = "", initialTeamName = "" }: { encounterMode?: boolean; initialTeamToken?: string; initialTeamName?: string }) {
  const [mockGps,setMockGps]=useState(false);
  const [requestedTab, setTab] = useState<Tab>("map");
  const [storageAvailable] = useState(() => isPersistentStorageAvailable());
  const [token, setToken] = useState(() => initialTeamToken || readStoredValue(TOKEN_KEY) || "");
  const [teamName, setTeamName] = useState(() => initialTeamName || readStoredValue(NAME_KEY) || "");
  const [playerToken, setPlayerToken] = useState(() => readStoredValue("encounter_player_token") || "");
  const [playerName, setPlayerName] = useState(() => readStoredValue("encounter_player_name") || "");
  const [newPlayerName, setNewPlayerName] = useState("");
  const [registerName, setRegisterName] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [fieldCode, setFieldCode] = useState("");
  const [captainClaimError, setCaptainClaimError] = useState<{pointId:string; text:string} | null>(null);
  const [claimText, setClaimText] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeKind, setNoticeKind] = useState<"normal" | "duplicate">("normal");
  const [recipientTeamId, setRecipientTeamId] = useState("");
  const [offerResource, setOfferResource] = useState("CAPITAL");
  const [offerAmount, setOfferAmount] = useState("10");
  const [requestResource, setRequestResource] = useState("CAPITAL");
  const [requestAmount, setRequestAmount] = useState("5");
  const [exchangeAmount, setExchangeAmount] = useState("10");
  const [auctionLotCode,setAuctionLotCode] = useState("CAPITAL");
  const [auctionLotAmount,setAuctionLotAmount] = useState("10");
  const [auctionBidCode,setAuctionBidCode] = useState("CAPITAL");
  const [auctionStartBid,setAuctionStartBid] = useState("10");
  const [auctionMinIncrement,setAuctionMinIncrement] = useState("1");
  const [auctionDuration,setAuctionDuration] = useState("30");
  const [pendingAuctionRequest,setPendingAuctionRequest] = useState<any>(() => { try { const raw=readStoredValue("encounter_pending_auction"); return raw?JSON.parse(raw):null; } catch { return null; } });

  const [auctionBidAmounts,setAuctionBidAmounts] = useState<Record<string,string>>({});

  const [gpsRun,onRun]=useState("");
  const gate=useQuery(api.players.admission,!practice&&token?{teamToken:token,...(playerToken?{playerToken}:{}),...(gpsRun?{run:gpsRun}:{})}:"skip") as any;
  const [wall,setWall]=useState(Date.now);
  const correction=useMemo(()=>gate?.now?gate.now-Date.now():0,[gate?.now]);
  useEffect(()=>{
   if(!gate?.required)return;
   const update=()=>setWall(Date.now());
   update();const id=setInterval(update,1000);document.addEventListener("visibilitychange",update);
   return ()=>{clearInterval(id);document.removeEventListener("visibilitychange",update);};
  },[gate?.required]);
  const serverTime=Math.max(wall,Date.now())+correction;
  const canStart=!gate?.required||(gate.active&&serverTime>=gate.openAt&&serverTime<gate.end);
  const verified=Boolean(gpsRun&&gate?.expires>serverTime);
  const locked=Boolean(!practice&&token&&(!gate||(gate.required&&(!verified||!canStart||serverTime<gate.start))));
  const play=Boolean(token&&!locked);
  const tab:Tab=locked&&requestedTab!=="admin"?"team":requestedTab;
  const countdown=(to:number)=>{const s=Math.max(0,Math.ceil((to-serverTime)/1000));return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(v=>String(v).padStart(2,"0")).join(":");};
  const objects = useQuery(api.game.listMapObjects, play ? { teamToken: token } : "skip") as any[] | undefined;
  const mapDiagnostics = useQuery(api.game.mapDiagnostics, play ? { teamToken: token } : "skip") as any;
  const ranking = useQuery(api.game.captureStats, play ? { teamToken: token } : "skip") as any[] | undefined;
  const inventory = useQuery(api.game.myInventory, play ? { teamToken: token } : "skip") as any[] | undefined;
  const register = useMutation(api.game.registerTeam);
  const registerPlayer = useMutation(api.players.registerPlayer);
  const revokePlayerSession = useMutation(api.players.revokeMySession);
  const playerLocationStatus = useQuery(api.players.myLocationStatus, playerToken ? { playerToken } : "skip") as any;
  const playerProfile = useQuery(api.players.myProfile, playerToken ? { playerToken } : "skip") as any;
  const claim = useMutation(api.game.claimObject);
  const captainTraining = useQuery(api.game.captainTraining,captains?{}:"skip") as any;
  const openCaptainPoint = useMutation(api.game.openCaptainPoint);
  const takeCaptainItem = useMutation(api.game.takeCaptainItem);
  const sellCaptainItem = useMutation(api.game.sellCaptainItem);
  const sellCaptainKit = useMutation(api.game.sellCaptainKit);
  async function captainTrade(fn:(args:any)=>Promise<unknown>,args:any,success:string){
    try{await fn(args);setNotice(success);}catch(e){setNotice(e instanceof Error?e.message:String(e));}
  }
  const solveCaptainDossier = useMutation(api.game.solveCaptainDossier);
  const submit = useMutation(api.game.submitEvidence);
  const economy = useQuery(api.economy.myEconomy, play ? { teamToken: token } : "skip") as any;
  const bank = useQuery(api.economy.bankOverview, play && tab==="economy" ? { teamToken: token } : "skip") as any;
  const tradeTargets = useQuery(api.economy.listTradeTargets, play && tab==="economy" ? { teamToken: token } : "skip") as any[] | undefined;
  const tradeOffers = useQuery(api.economy.listMyTradeOffers, play && tab==="economy" ? { teamToken: token } : "skip") as any;
  const createTradeOffer = useMutation(api.economy.createTradeOffer);
  const respondTrade = useMutation(api.economy.respondToTradeOffer);
  const cancelTrade = useMutation(api.economy.cancelTradeOffer);
  const exchangeBank = useMutation(api.economy.exchangeAtBank);
  const storeItems = useQuery(api.economy.listStoreCatalog, play && tab==="store" ? { teamToken: token } : "skip") as any[] | undefined;
  const storeHistory = useQuery(api.economy.listMyStorePurchases, play && tab==="store" ? { teamToken: token } : "skip") as any[] | undefined;
  const purchaseStoreItem = useMutation(api.economy.purchaseStoreItem);
  const auctions = useQuery(api.economy.listAuctions, play && tab==="auction" ? {teamToken:token} : "skip") as any[] | undefined;
  const createAuction = useMutation(api.economy.createAuction);
  const placeAuctionBid = useMutation(api.economy.placeAuctionBid);
  const cancelAuction = useMutation(api.economy.cancelAuction);

  const completed = new Set<string>(mapDiagnostics?.claimed ?? []);
  const plans = useQuery(api.players.teamPlans,play&&tab==="map"?{teamToken:token}:"skip") as any[]|undefined;
  const destination = useMutation(api.players.setDestination);
  const [stamp,setStamp]=useState(Date.now);
  useEffect(()=>{const id=setInterval(()=>setStamp(Date.now()),10000);return ()=>clearInterval(id);},[]);
  const going=(id:string)=>completed.has(id)?"":(plans??[]).filter(p=>p.objectId===id && p.until>Math.max(stamp,Date.now())).map(p=>(p.mode==="walk"?"🚶 ":"🚗 ")+p.name).join(", ");
  async function mark(mode:"walk"|"car"|"clear"){
    try{
     await destination({teamToken:token,playerToken,...(mode==="clear"?{}:{objectId:selected}),mode:mode==="car"?"car":"walk"});
     setNotice(mode==="clear"?"Отметка снята":"Команда видит ваш выбор на 15 минут. Точка доступна всем.");
    }catch{setNotice("Проверьте профиль и доступность точки.");}
  }
  const cityPins=pinsFor(objects??[],practice&&!captains,completed,going);
  const current = objects?.find((o) => o._id === selected);
  const active = current && completed.has(current._id) ? {...current,status:"taken",claimedByYou:true} : current;
  const [filter,setFilter] = useState("all");
  const [search,setSearch] = useState("");
  const capacity = mapDiagnostics?.inventoryLimit ?? 12;
  const [claiming,setClaiming]=useState(false);
  const [sending,setSending]=useState(false);
  const [excluded,setExcluded]=useState<string[]>([]);
  function selectPoint(id:string){setSelected(id);setFieldCode("");}
  const picked = (inventory??[]).filter(item=>!excluded.includes(item.id));
  const history = mapDiagnostics?.history ?? [];
  const score = ranking?.find((t) => t.name === teamName)?.capturePoints ?? 0;
  const weight = useMemo(() => (inventory || []).reduce((n, item) => n + item.weight, 0), [inventory]);

  async function doRegister() {
    try {
      const name = registerName.trim();
      if (name.length < 2 || name.length > 40) throw new Error("Название команды: от 2 до 40 символов");
      const pendingRaw = readStoredValue(PENDING_REGISTRATION_KEY);
      let pending: { name: string; token: string } | null = pendingRaw ? JSON.parse(pendingRaw) : null;
      if (pending && pending.name !== name) {
        throw new Error("На этом устройстве уже начата регистрация команды «" + pending.name + "». Повторите её с первоначальным названием, чтобы не создать дубликат.");
      }
      if (!pending) {
        const bytes = new Uint8Array(32);
        crypto.getRandomValues(bytes);
        const teamToken = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
        pending = { name, token: teamToken };
        // Persist before the network call so a retry after a timeout uses the same identity.
        if (!writeStoredValue(PENDING_REGISTRATION_KEY, JSON.stringify(pending))) {
          throw new Error("Браузер не позволяет сохранить ключ регистрации. Разрешите хранение данных сайта и повторите попытку; запрос на сервер не отправлялся.");
        }
      }
      const result = await register({ name, accessCode, teamToken: pending.token });
      if (!writeStoredValue(TOKEN_KEY, result.teamToken) || !writeStoredValue(NAME_KEY, result.name)) {
        removeStoredValue(TOKEN_KEY);
        throw new Error("Команда создана на сервере, но браузер не сохранил сессию. Не очищайте данные сайта; повторите регистрацию с тем же названием и кодом доступа.");
      }
      removeStoredValue(PENDING_REGISTRATION_KEY);
      setToken(result.teamToken);
      setTeamName(result.name);
      setRegisterName("");
      setAccessCode("");
      setNotice(result.duplicate
        ? "Регистрация подтверждена повторным запросом. Дубликат команды не создан."
        : "Команда зарегистрирована. Ключ сохранён на этом устройстве.");
      setTab("map");
    } catch (e) { setNotice(errorText(e)); }
  }
  async function doRegisterPlayer() {
    if (!token) return;
    try {
      const displayName = newPlayerName.trim();
      if (displayName.length < 2 || displayName.length > 32) throw new Error("Имя или позывной: от 2 до 32 символов");
      let pendingToken = readStoredValue("encounter_pending_player_token");
      if (!pendingToken) {
        const bytes = new Uint8Array(32);
        crypto.getRandomValues(bytes);
        pendingToken = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
        // Persist before the request so a timeout can be retried with the same identity.
        if (!writeStoredValue("encounter_pending_player_token", pendingToken)) {
          throw new Error("Браузер не позволяет сохранить личную сессию. Разрешите хранение данных сайта и повторите попытку; запрос не отправлялся.");
        }
      }
      const result = await registerPlayer({ teamToken: token, displayName, playerToken: pendingToken });
      if (!writeStoredValue("encounter_player_token", result.playerToken) || !writeStoredValue("encounter_player_name", result.displayName)) {
        removeStoredValue("encounter_player_token");
        throw new Error("Профиль создан на сервере, но браузер не сохранил личную сессию. Повторите создание профиля с тем же именем.");
      }
      removeStoredValue("encounter_pending_player_token");
      setPlayerToken(result.playerToken);
      setPlayerName(result.displayName);
      setNewPlayerName("");
      setNotice(result.duplicate ? "Личный профиль подтверждён повторно." : "Личный профиль создан и привязан к команде.");
    } catch (e) { setNotice(errorText(e)); }
  }

  async function doClaim() {
    if (!active || !token || claiming || completed.has(active._id)) return;
    setClaiming(true);
    if (captains) { setCaptainClaimError(null); setNotice(""); }
    try {
      const result = await claim({ teamToken: token, objectId: active._id, fieldCode });
      setFieldCode("");
      setNoticeKind("normal");
      setNotice(result.duplicate
        ? `Подтверждён ранее выполненный захват. Статистика: ${result.capturePoints} очков; предметов: ${result.items}.`
        : `Находка получена. Статистика захвата: ${result.capturePoints} очков; предметов: ${result.items}.`);
    } catch (e) {
      const message = errorText(e);
      if (captains) { setCaptainClaimError({pointId:active._id,text:message}); return; }
      if (message.includes("Ваша команда уже забирала эту находку")) {
        setNoticeKind("duplicate");
        setNotice("НАХОДКА УЖЕ ПОЛУЧЕНА\nВаша команда уже забрала этот объект. Повторное получение невозможно.");
      } else {
        setNoticeKind("normal");
        setNotice(message);
      }
    } finally {setClaiming(false);}
  }
  async function doCreateTrade() {
    if (!token || !recipientTeamId) return;
    try {
      const offeredResources = [{ resourceCode: economy?.tradeableResources?.some((r:any)=>r.code===offerResource) ? offerResource : economy?.tradeableResources?.[0]?.code, amount: Number(offerAmount) }];
      const requestedResources = [{ resourceCode: economy?.tradeableResources?.some((r:any)=>r.code===requestResource) ? requestResource : economy?.tradeableResources?.[0]?.code, amount: Number(requestAmount) }];
      const fingerprint = JSON.stringify({recipientTeamId,offeredResources,requestedResources});
      const pending = await getPendingOperation("trade",fingerprint);
      const result = await createTradeOffer({
        teamToken: token, recipientTeamId, offeredResources, requestedResources,
        expiresAt: pending.createdAt + 15 * 60_000,
        idempotencyKey: pending.key,
      });
      clearPendingOperation("trade",pending.key);
      setNotice(result.duplicate ? "Предложение уже было зарегистрировано ранее." : "Предложение отправлено. Предлагаемый ресурс зарезервирован до ответа или истечения срока.");
    } catch (e) { setNotice(errorText(e)); }
  }
  async function doExchange(rateVersion: number) {
    if (!token) return;
    try {
      const amountIn = Number(exchangeAmount);
      const pending = await getPendingOperation("bank_exchange",JSON.stringify({rateVersion,amountIn}));
      const result = await exchangeBank({
        teamToken: token, rateVersion, amountIn,
        idempotencyKey: pending.key,
      });
      clearPendingOperation("bank_exchange",pending.key);
      setNotice(`Обмен выполнен: получено ${result.amountOut}. ${result.duplicate ? "Повтор запроса не создал новую операцию." : ""}`);
    } catch (e) { setNotice(errorText(e)); }
  }

  async function doCreateAuction() {
    if (!token) return;
    try {
      let pending = pendingAuctionRequest;
      if (!pending) {
        pending = {
          lotResourceCode:auctionLotCode,lotAmount:Number(auctionLotAmount),
          bidResourceCode:auctionBidCode,startingBid:Number(auctionStartBid),
          minIncrement:Number(auctionMinIncrement),endsAt:Date.now()+Number(auctionDuration)*60_000,
          idempotencyKey:crypto.randomUUID(),
        };
        // Keep the exact request identity and end time if the response is lost.
        if (!writeStoredValue("encounter_pending_auction",JSON.stringify(pending))) throw new Error("Не удалось сохранить запрос аукциона на устройстве. Проверьте настройки хранения данных браузера.");
        setPendingAuctionRequest(pending);
      }
      await createAuction({teamToken:token,...pending});
      removeStoredValue("encounter_pending_auction");
      setPendingAuctionRequest(null);
      setNotice("Лот выставлен. Ресурс зарезервирован до завершения аукциона.");
    } catch(e) { setNotice(errorText(e)); }
  }
  async function doCancelAuction(auction:any) {
    if(!token) return;
    if(!window.confirm("Отменить лот? Резерв будет возвращён. После первой ставки отмена продавцом невозможна.")) return;
    try {
      const result=await cancelAuction({teamToken:token,auctionId:auction.id});
      setNotice(result.duplicate?"Лот уже был отменён.":"Лот отменён, зарезервированный ресурс возвращён.");
    } catch(e) { setNotice(errorText(e)); }
  }
  async function doAuctionBid(auction:any) {
    if(!token) return;
    const amount=Number(auctionBidAmounts[auction.id]??"");
    if(!Number.isSafeInteger(amount)||amount<=0) { setNotice("Введите целую положительную ставку."); return; }
    if(!window.confirm(`Подтвердить ставку ${amount} ${auction.bidResourceCode}?`)) return;
    try {
      const pending=await getPendingOperation("auction_bid",JSON.stringify({auctionId:auction.id,amount}));
      const result=await placeAuctionBid({teamToken:token,auctionId:auction.id,amount,idempotencyKey:pending.key});
      clearPendingOperation("auction_bid",pending.key);
      setNotice(result.duplicate?"Ставка уже обработана.":"Ставка принята, сумма зарезервирована.");
      setAuctionBidAmounts(old=>({...old,[auction.id]:""}));
    } catch(e) { setNotice(errorText(e)); }
  }
  async function doPurchase(item: any) {
    if (!token || !item?.id) return;
    if (!window.confirm(`Подтвердить операцию? Будет списано: ${item.price.amount} ${item.price.name}. Вы получите ${item.reward.amount} ${item.reward.name}.`)) return;
    try {
      const pending=await getPendingOperation("store_purchase",JSON.stringify({catalogItemId:item.id}));
      const result = await purchaseStoreItem({
        teamToken: token, catalogItemId: item.id, idempotencyKey: pending.key,
      });
      clearPendingOperation("store_purchase",pending.key);
      setNotice(result.duplicate ? "Покупка уже была обработана ранее." : `Готово: получено ${result.rewardAmount} ${item.reward.name}.`);
    } catch (e) { setNotice(errorText(e)); }
  }
  async function doSubmit() {
    if (sending || !token || !inventory || claimText.trim().length < 10) return;
    setSending(true);
    try {
      const evidenceLootIds = [...new Set(picked.map((x) => x.lootId))].sort();
      if(evidenceLootIds.some(id=>!id)) throw new Error("Обновите приложение и дождитесь синхронизации находок.");
      const fingerprint = JSON.stringify({claim:claimText.trim(),evidenceLootIds});
      const pending = await getPendingOperation("evidence_submit",fingerprint);
      const result = await submit({ teamToken: token, claim: claimText, evidenceLootIds, idempotencyKey: pending.key });
      clearPendingOperation("evidence_submit",pending.key);
      setNotice(practice?"Учебная версия сохранена только на этом экране.":result.duplicate ? "Эта версия уже была принята ранее." : "Версия расследования отправлена на сервер.");
    } catch (e) { setNotice(errorText(e)); } finally {setSending(false);}
  }
  async function logoutPlayer() {
    if (playerToken) {
      try { await revokePlayerSession({ playerToken }); } catch { /* Local sign-out must remain available offline. */ }
    }
    removeStoredValue("encounter_player_token");
    removeStoredValue("encounter_player_name");
    removeStoredValue("encounter_pending_player_token");
    setPlayerToken("");setMockGps(false);
    setPlayerName("");
    setNotice("Личный профиль удалён с этого устройства. Серверная сессия отозвана, если устройство было онлайн.");
  }

  function logout() {
    removeStoredValue("encounter_player_token");
    removeStoredValue("encounter_player_name");
    removeStoredValue("encounter_pending_player_token");
    setPlayerToken("");setMockGps(false);
    setPlayerName("");
    removeStoredValue(TOKEN_KEY);
    removeStoredValue(NAME_KEY);
    setToken("");
    setTeamName("");
    setNotice("Ключ команды удалён с этого устройства.");
  }

  return <main className="shell">
    {practice?<header><div className="eyebrow">ОТДЕЛЬНЫЙ УЧЕБНЫЙ СЕАНС</div><h1>Песочница</h1>
      <p>Все действия остаются на этом устройстве. После перезагрузки начнёте заново. Соперник и координаты учебные.</p>
      <div className="notice">{({
        map:captains?"30 виртуальных точек. Ехать не нужно. До взятия видны номер и координаты. На общей точке первый получает +1 влияния: сразу, если предмета нет, или после выдачи предмета; одноразовая головоломка такой премии не даёт. Соперник в песочнице имитируется. Учебный бонус может открыть содержимое одной точки. Прогресс сбросится после обновления.":"Выберите метку 1 и введите КАССА. Коды остальных меток — ОПИСЬ, КРЕСЛО и ПЕЧАТЬ. Каждая даёт документ и 10 капитала.",
        inventory:captains?"Здесь появляются предметы с учебных точек. Сюжетные слова собраны отдельно, в разделе «Досье».":"Сопоставьте номера лотов в двух документах. Передайте версию в разделе «Досье».",
        auction:"Попробуйте поставить 5 капитала за два пропуска. Можно выставить и отменить свой лот.",
        store:captains?"Купите два пропуска по 2 влияния и обменяйте их вместе со стартовым пропуском на 10 капитала. Баланс проверьте во вкладке «Экономика».":"Купите билет за 4 капитала. Остаток проверьте во вкладке «Экономика».",
        economy:"Обменяйте 10 капитала на 5 влияния. Затем примите входящее предложение или создайте и отмените своё.",
        dossier:captains?"Соберите учебную историю из найденных слов и ответьте на вопрос.":"Отметьте улики, напишите, как перепутали лоты, и проверьте отправленную версию.",
        ranking:"Статистика захватов показывает активность. Итог зависит от остатка капитала.",
        team:"Создайте тренировочный позывной. Настоящие координаты не запрашиваются.",
        admin:""
      })[tab]}</div><button onClick={()=>window.location.reload()}>Сбросить тренировку</button></header>:<header><div className="eyebrow">ENCOUNTER • ОПЕРАЦИЯ «МОСКВА»</div><h1>Двенадцать стульев</h1><p>Штурм · свободный порядок точек · общий результат команды.</p><span className="pill">● СЕРВЕРНОЕ ПОДКЛЮЧЕНИЕ</span>{__APP_PREVIEW__ && <div className="notice" role="status"><b>ТЕСТОВЫЙ СТЕНД</b> · Данные изолированы от боевой версии. Не используйте реальные игровые коды и команды.</div>}</header>}
    {!storageAvailable && <div className="notice" role="alert"><b>Внимание: нет надёжного локального хранилища.</b> Браузер блокирует сохранение данных сайта. Не начинайте регистрацию и финансовые операции: после перезагрузки устройства ключи и незавершённые запросы могут быть потеряны. Разрешите хранение данных сайта в настройках браузера.</div>}
    <section className="brief"><b>{teamName || "КОМАНДА НЕ АВТОРИЗОВАНА"}</b><span>Предметов: {inventory?.length ?? "—"} · Вес: {weight}/{capacity} · Стат. очки захватов: {score}</span></section>
    {token&&mapDiagnostics?.authorized&&<div className="brief">
      <span>{mapDiagnostics.gameId ? "EN "+mapDiagnostics.gameId+" · команда "+mapDiagnostics.encounterTeamId : teamName} · Изучено {completed.size} из {objects?.length??"…"} · Версий {history.length===10?"10+":history.length}</span>
      <b>{gate?.required?"До финиша "+countdown(gate.end):mapDiagnostics.gameStatus==="live"&&mapDiagnostics.endsAt>mapDiagnostics.serverNow?"До "+new Date(mapDiagnostics.endsAt).toLocaleTimeString("ru-RU",{timeZone:"Asia/Yekaterinburg",hour:"2-digit",minute:"2-digit"})+" по Миассу":"Захват закрыт"}</b>
    </div>}
    {(!locked||!encounterMode)&&<nav>{([["map","Карта"],["inventory","Инвентарь"],["store","Магазин"],["auction","Аукцион"],["economy","Экономика"],["dossier","Досье"],["ranking","Рейтинг"],["team","Команда"],...(!encounterMode?[["admin","Админ"]]:[])] as [Tab,string][]).map(([id,label])=><button disabled={locked&&id!=="admin"&&id!=="team"} className={tab===id?"active":""} key={id} onClick={()=>{setNotice("");setTab(id)}}>{label}</button>)}</nav>}
    {locked&&<section className="panel content">
      <div className="eyebrow">ДОПУСК К ИГРЕ · {teamName}</div>
      <h2>{!gate?"Проверяем условия входа…":serverTime>=gate.end?"Игра завершена":!gate.active?"Ждём разрешения организатора":serverTime<gate.openAt?"До проверки GPS "+countdown(gate.openAt):!playerToken?"Создайте личный позывной":!verified?"Подтвердите позицию по GPS":"GPS подтверждён · до старта "+countdown(gate.start)}</h2>
      {gate?.required&&serverTime<gate.end&&<p>Каждый игрок включает GPS на своём телефоне. Игровые действия откроются после старта и первой принятой позиции. Если остановить передачу или более двух минут нет свежих данных, доступ приостановится. Прогресс команды сохранится.</p>}
      {gate?.required&&<p>Держите игру открытой. После возвращения из навигатора дождитесь обновления. Показ позиции сокомандникам по желанию.</p>}
    </section>}
    {!practice&&token&&<Gps onRun={onRun} canStart={canStart} key={playerToken+":"+token} playerToken={playerToken} teamToken={token} ready={Boolean(playerProfile&&playerProfile.teamName===teamName)} shared={Boolean(playerLocationStatus?.sharing)} showSetup={tab==="team"}/>}
    {practice&&playerToken&&tab==="team"&&<section className="panel content"><button onClick={()=>setMockGps(!mockGps)}>{mockGps?"Остановить учебный GPS":"Показать учебную метку GPS"}</button>{mockGps&&<p>● Учебная метка · ±15 м. Откройте «Карта» и нажмите на свой позывной. Координаты не собираются.</p>}</section>}
    {play&&!playerToken&&tab==="map"&&<button onClick={()=>setTab("team")}>Мой позывной и GPS</button>}
    {!token && tab !== "admin" ? <section className="panel content"><div className="eyebrow">ДОСТУП К ОПЕРАЦИИ</div><h2>Регистрация команды</h2><p>Введите название команды и код доступа, выданный организатором.</p><div className="questions"><label>Название команды<input value={registerName} onChange={e=>setRegisterName(e.target.value)} placeholder="Например, Остап Бендер"/></label><label>Код доступа<input value={accessCode} onChange={e=>setAccessCode(e.target.value)} type="password" placeholder="Код игры"/></label></div><button className="primary" disabled={!storageAvailable||registerName.trim().length<2||!accessCode} onClick={doRegister}>Зарегистрировать команду</button></section> :
    <>
      {tab==="map"&&<section className="layout"><div className="panel"><div className="eyebrow">ОБЩАЯ КАРТА / {objects?.length ?? "…"} ОБЪЕКТОВ</div>{cityPins.length>0?<Suspense fallback={<p>Загрузка карты…</p>}><CityMap key={token+":"+playerToken} teamToken={token} playerToken={playerToken} mockName={mockGps&&playerToken?playerProfile?.displayName??"":""} pins={cityPins} selected={selected} pick={selectPoint} demo={practice}/></Suspense>:<><div className="map">{objects?.some(o=>o.field)?<small>Схема по номерам · координаты в карточках</small>:<><span className="district d1">СТАРЫЙ ГОРОД</span><span className="district d2">ЦЕНТР</span><span className="district d3">МАШГОРОДОК</span><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 42L24 34L38 43L59 36L80 48L100 42M18 0L28 25L23 48L38 72L34 100M62 0L58 25L69 52L64 75L82 100M0 82L25 70L48 78L72 66L100 79"/></svg></>}{objects?.map((o,i)=><button key={o._id} className={`marker ${o.status} ${selected===o._id?"selected":""}`} style={{left:o.x+"%",top:o.y+"%"}} aria-label={"Точка "+(i+1)+" "+o.code} onClick={()=>selectPoint(o._id)}>{completed.has(o._id)?"✓":i+1}</button>)}</div><div className="legend">🟡 Доступно　⚪ Изъято　🟠 Закрыто</div></>}<details style={{padding:"12px"}}>
      <summary>Список точек · {objects?.filter(o=>o.status==="available"&&!completed.has(o._id)).length??0} доступно</summary>
      <input placeholder="Номер или обозначение" aria-label="Поиск точки" value={search} onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="Фильтр точек" value={filter} onChange={e=>setFilter(e.target.value)}>
      <option value="all">Все точки</option><option value="available">Доступные</option><option value="mine">Изученные</option>
      {!captains&&["cache","complex","archive","rare"].map(k=><option key={k} value={k}>{kindName(k)}</option>)}</select>
      <div style={{maxHeight:240,overflowY:"auto",display:"grid",gap:6}}>
      {objects?.map((o,i)=>{const mine=completed.has(o._id);
        if(filter!=="all" && !(filter==="available"? !mine&&o.status==="available" : filter==="mine"?mine:o.kind===filter))return null;
        if(!((i+1)+" "+o.code+" "+(o.title??"")+" "+(o.field?.zone??"")).toLowerCase().includes(search.trim().toLowerCase()))return null;
        return <button key={o._id} onClick={()=>selectPoint(o._id)} aria-pressed={selected===o._id}>{captains?<>{o.title}{mine?" · ✓ Изучено":""}</>:<>{i+1}. {o.code} {o.title} {going(o._id)} {o.field&&" · "+o.field.minutes+" мин · +"+o.reward.amount} · {mine?"✓ Изучено":o.status==="available"?kindName(o.kind):o.status==="taken"?"Изъято":"Закрыто"}</>}</button>
      })}</div></details>{objects!==undefined&&!objects.length&&<><p>На карте пока нет размещённых объектов. Их добавит организатор.</p><div className="notice"><b>Диагностика подключения</b><br/>Команда: {mapDiagnostics?.teamName ?? "проверка…"}<br/>Авторизация: {mapDiagnostics===undefined?"проверка…":mapDiagnostics.authorized?"успешна":"ошибка"}<br/>Объектов в базе: {mapDiagnostics?.objectsCount ?? "—"}<br/>Игровых конфигураций: {mapDiagnostics?.configurationsCount ?? "—"}<br/>Статус игры: {mapDiagnostics?.gameStatus ?? "—"}<br/>Причина скрытия: {mapDiagnostics?.mapHiddenReason ?? "—"}<br/>Начало игры (сервер): {mapDiagnostics?.startsAt ? new Date(mapDiagnostics.startsAt).toLocaleString("ru-RU") : "—"}<br/>Окончание игры (сервер): {mapDiagnostics?.endsAt ? new Date(mapDiagnostics.endsAt).toLocaleString("ru-RU") : "—"}<br/>Время сервера: {mapDiagnostics?.serverNow ? new Date(mapDiagnostics.serverNow).toLocaleString("ru-RU") : "—"}<br/>Доступно объектов: {mapDiagnostics?.availableCount ?? "—"}<br/>Закрыто объектов: {mapDiagnostics?.lockedCount ?? "—"}{mapDiagnostics?.error&&<><br/>Ошибка: {mapDiagnostics.error}</>}</div></>}</div>{captains?<aside className="panel side">
        <section className="notice" aria-label="Бонусы первой части"><h3>Бонусы первой части</h3><p>Учебных бонусов осталось: <b>{captainTraining?.bonus??0}</b>. Один бонус открывает содержимое одной выбранной точки, но не показывает готовый код и не засчитывает взятие.</p></section>
        {active?<><h2>{active.title}</h2><p>{active.field.latitude.toFixed(5)}, {active.field.longitude.toFixed(5)}</p>
          {captainTraining?.opened.find((item:any)=>item.id===active._id)?.task&&<>{(() => {const detail=captainTraining.opened.find((item:any)=>item.id===active._id);return <><p>{detail.unique?"Одноразовая головоломка":kindName(detail.kind)} · +{detail.reward.amount} {detail.reward.resourceCode}</p><p>{detail.task}</p></>;})()}</>}
          {captainTraining?.words.find((item:any)=>item.id===active._id)?<>{(() => {const word=captainTraining.words.find((item:any)=>item.id===active._id);return <><p>{word.unique?"Одноразовая головоломка":kindName(word.kind)} · +{word.reward.amount} {word.reward.resourceCode}{word.firstBonus?" · Начислено +1 влияния за первое взятие":word.awaitsFirstBonus?" · +1 влияния после выдачи предмета":""}</p>
          {word.item&&<section><p><b>{word.item.title}</b> · 1 место · продажа за 3 капитала{word.item.set?" · входит в комплект":""}</p>
          <button type="button" disabled={word.item.taken} onClick={()=>void captainTrade(takeCaptainItem,{objectId:active._id},"Учебный предмет забран.")}>{word.item.taken?"Предмет уже забран":"Забрать предмет отдельно"}</button></section>}<p>{word.part?"Сюжетное слово":"Дополнительное слово"}: <b>{word.word}</b></p></>;})()}</>:<>
            <button type="button" disabled={!captainTraining?.bonus||captainTraining.opened.some((item:any)=>item.id===active._id)} onClick={async()=>{try{await openCaptainPoint({objectId:active._id});setNotice("Содержимое открыто. Точка ещё не взята.");}catch(e){setNotice(String(e));}}}>Открыть за бонус ({captainTraining?.bonus??0})</button>
            <label>Учебный код<input value={fieldCode} onChange={e=>{setFieldCode(e.target.value);setCaptainClaimError(null);}} aria-describedby={captainClaimError?.pointId===active._id?"captain-claim-error":undefined}/></label>
            <button className="primary" disabled={claiming||fieldCode.trim().length<4} onClick={doClaim}>Подтвердить учебный код</button>
            {captainClaimError&&captainClaimError.pointId===active._id&&<p id="captain-claim-error" className="notice" role="alert">{captainClaimError.text}</p>}
          </>}
        </>:<p>Выберите номер точки.</p>}
        <details><summary>Учебный бланк кодов (вместо поездки)</summary><p>Это коды для знакомства с интерфейсом. Они не относятся к игре 19 декабря.</p><CaptainCodeSheet/></details>
      </aside>:<aside className="panel side"><div className="eyebrow">ОБЪЕКТ РАЗВЕДКИ</div>{active?<><small>{kindName(active.kind)} · {active.code}</small>{active.field&&<><h2>{active.title}</h2><b>{active.field.zone} · ≈ {active.field.minutes} мин</b><p>{active.field.hint}</p>{!captains&&<a style={{color:"inherit"}} target="_blank" rel="noopener noreferrer" href={"https://yandex.ru/maps/?pt="+active.field.longitude+","+active.field.latitude+"&z=18"}>{active.field.latitude}, {active.field.longitude} ↗</a>}</>}<h2>{active.status==="taken"?(active.claimedByYou?"Находка ваша":"Объект изъят"):active.unique?"Уникальная находка":"Общая находка"}</h2><p>{active.status==="available"?(active.field?.task??"Найдите физическую точку и введите код, размещённый организатором на месте."):active.status==="taken"?(active.claimedByYou?"Ваша команда уже получила эту находку. Прогресс сохранён.":"Эту уникальную находку раньше вас получила другая команда. Повторный захват невозможен."):"Доступ закрыт. Нужна предварительная зацепка."}</p>{active.status==="available"&&active.claimEnabled&&<div><p>{going(active._id)}</p>{playerToken?<><small>Показать команде свой выбор на 15 минут. GPS не нужен. Новая отметка заменит предыдущую.</small><div><button onClick={()=>mark("walk")}>Иду пешком</button><button onClick={()=>mark("car")}>Еду на машине</button><button onClick={()=>mark("clear")}>Снять мою отметку</button></div></>:<button onClick={()=>setTab("team")}>Создать позывной для координации</button>}</div>}{active.status==="available"&&<label>Полевой код<input value={fieldCode} onChange={e=>setFieldCode(e.target.value)} placeholder="Код с места"/></label>}<div className="meta">{active.reward&&<b>+{active.reward.amount} {active.reward.resourceCode} · </b>}{active.points} стат. очков · {active.unique?"Только одной команде":"Доступна каждой команде один раз"}</div>{!active.claimEnabled&&<p className="notice">Предварительный просмотр: объекты видны, но захват станет доступен после запуска игры.</p>}<button className="primary" disabled={claiming||!active.claimEnabled||active.status!=="available"||fieldCode.trim().length<4} onClick={doClaim}>{completed.has(active._id)?"Уже получено":claiming?"Проверяем код…":active.status!=="available"?"Недоступно":active.claimEnabled?"Подтвердить код и получить находку":"Захват закрыт"}</button></>:<div className="empty"><h2>Выберите метку</h2><p>Нажмите на объект на карте.</p></div>}<div className="team"><small>ВАША КОМАНДА</small><b>{teamName}</b><span>{inventory?.length ?? 0} предметов · {score} стат. очков захватов</span></div></aside>}</section>}
      {tab==="inventory"&&captains&&<section className="panel content"><h2>Учебный инвентарь</h2>
       <p>Занято: <b>{inventory?.length??0}/6</b>. На 30 точках всего восемь учебных предметов: все сразу не поместятся. Очки, ресурсы и сюжетные слова засчитываются и при полном инвентаре. Предмет забирается отдельно из карточки взятой точки.</p>
       {inventory?.map(item=><div className="rank" key={item.id}><span>{item.title} · 1 место · {item.description}</span><button onClick={()=>void captainTrade(sellCaptainItem,{id:item.id},"Продано за 3 капитала.")}>Продать за 3 капитала</button></div>)}
       <p>Комплект: {(captainTraining?.kitNames??[]).join(" + ")}. За три разных предмета вместе — 15 капитала (по одному — 9).</p>
       <button disabled={captainTraining?.kitSold} onClick={()=>void captainTrade(sellCaptainKit,{},"Комплект продан за 15 капитала.")}>{captainTraining?.kitSold?"Комплект продан":"Продать комплект за 15 капитала"}</button>
      </section>}
      {tab==="inventory"&&!captains&&<section className="panel content"><div className="eyebrow">ИНВЕНТАРЬ / {capacity} ЕДИНИЦ ВЕСА</div><h2>Изъятые материалы</h2><p>Занято: {weight} / {capacity}</p>{inventory?.length?inventory.map((item)=><div className="rank" key={item.id}><b>{item.weight}</b><span><strong>{item.title}</strong><br/><small>{categoryName(item.category)} · {item.description}{item.documentLocked?" · 🔒 Нужен ключ "+item.requiredBonusKeyCode:""}{item.documentContent?" · Документ открыт":""}</small>{item.documentContent&&<p className="document-content">{item.documentContent}</p>}</span></div>):<p>Пока нет полученных предметов.</p>}</section>}


      {tab==="store"&&<section className="panel content">
        <div className="eyebrow">ТОРГОВАЯ ПЛОЩАДКА / КАТАЛОГ</div><h2>Магазин операции</h2>
        <p>Покупка списывает указанную цену и сразу зачисляет награду. Повторный сетевой запрос не создаёт вторую покупку.</p>
        {!storeItems?<p>Загрузка каталога…</p>:storeItems.length?storeItems.map((item:any)=><div className="rank" key={item.id}>
          <span><b>{item.title}</b><br/><small>{item.description}</small><br/><small>Цена: {item.price.amount} {item.price.name} · Награда: {item.reward.amount} {item.reward.name}</small><br/><small>{item.remaining===null?"Без ограничения запаса":`Остаток: ${item.remaining}`} · Ваши покупки: {item.purchasedByTeam}</small></span>
          <button className="primary" disabled={!item.available} onClick={()=>doPurchase(item)}>{!item.available?"Недоступно":item.actionLabel??"Купить"}</button>
        </div>):<p>Каталог пока пуст. Организатор добавит товары до начала игры.</p>}
        <h3>История покупок</h3>
        {storeHistory?.length?storeHistory.map((purchase:any)=><div className="rank" key={purchase.id}>
          <span><b>{purchase.title}</b><br/><small>{new Date(purchase.purchasedAt).toLocaleString()}</small><br/><small>Списано: {purchase.priceAmount} {purchase.priceResourceCode} · Получено: {purchase.rewardAmount} {purchase.rewardResourceCode}</small></span>
        </div>):<p>Покупок пока нет.</p>}
      </section>}

      {tab==="auction"&&<section className="panel content">
        <div className="eyebrow">МЕЖКОМАНДНЫЕ ТОРГИ / ЭСКРОУ</div><h2>Аукцион</h2>
        <p>Выставьте часть передаваемого ресурса или сделайте ставку. Лот и ведущая ставка резервируются автоматически. Перебитая ставка возвращается прежнему участнику. По окончании времени сервер сам рассчитывает сделку.</p>
        <h3>Выставить свой лот</h3>
        <div className="questions">
          <label>Что продаёте<select value={auctionLotCode} onChange={e=>setAuctionLotCode(e.target.value)}>{economy?.tradeableResources?.map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
          <label>Количество лота<input type="number" min="1" step="1" value={auctionLotAmount} onChange={e=>setAuctionLotAmount(e.target.value)}/></label>
          <label>Валюта ставок<select value={auctionBidCode} onChange={e=>setAuctionBidCode(e.target.value)}>{economy?.tradeableResources?.map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
          <label>Начальная ставка<input type="number" min="1" step="1" value={auctionStartBid} onChange={e=>setAuctionStartBid(e.target.value)}/></label>
          <label>Минимальный шаг<input type="number" min="1" step="1" value={auctionMinIncrement} onChange={e=>setAuctionMinIncrement(e.target.value)}/></label>
          <label>Длительность (минут)<input type="number" min="1" max="1440" step="1" value={auctionDuration} onChange={e=>setAuctionDuration(e.target.value)}/></label>
        </div>
        <button className="primary" disabled={!economy?.tradeableResources?.length||!auctionLotCode||!auctionBidCode||!Number.isSafeInteger(Number(auctionLotAmount))||Number(auctionLotAmount)<=0||!Number.isSafeInteger(Number(auctionStartBid))||Number(auctionStartBid)<=0||!Number.isSafeInteger(Number(auctionMinIncrement))||Number(auctionMinIncrement)<=0||!Number.isSafeInteger(Number(auctionDuration))||Number(auctionDuration)<1||Number(auctionDuration)>1440} onClick={doCreateAuction}>Выставить лот</button>
        <h3>Текущие и завершённые торги</h3>
        {!auctions?<p>Загрузка аукционов…</p>:auctions.length?auctions.map((auction:any)=><div className="rank" key={auction.id}>
          <span><b>{auction.lotAmount} {auction.lotResourceCode}</b> · продавец: {auction.sellerName}<br/>
            <small>{auction.status==="open"?"До "+new Date(auction.endsAt).toLocaleTimeString():auction.status==="sold"?"Продано":auction.status==="no_bids"?"Нет ставок":"Отменено"}</small><br/>
            <small>Начало: {auction.startingBid} {auction.bidResourceCode} · шаг: {auction.minIncrement} · Текущая ставка: {auction.highestBidAmount??"нет"} {auction.bidResourceCode}</small><br/>
            <small>{auction.highestBidderName?"Лидер: "+auction.highestBidderName:"Пока нет участников"}</small><br/>
            {auction.myBids?.some((bid:any)=>bid.status==="outbid")&&<small className="warning">Ваша ставка перебита. Средства возвращены на баланс.</small>}
            {auction.myLeadingBid&&<small className="success">Вы лидируете в торгах.</small>}
            {auction.status!=="open"&&auction.myBids?.some((bid:any)=>bid.status==="won")&&<small className="success">Вы выиграли этот аукцион.</small>}
            {auction.status!=="open"&&auction.myBids?.some((bid:any)=>bid.status==="refunded")&&<small>Ставка возвращена.</small>}
            {auction.recentBids?.length>0&&<details><summary>История ставок ({auction.myBidCount} ваших)</summary>
              {auction.recentBids.map((bid:any)=><div key={bid.id}><small>{bid.bidderName}: {bid.amount} {auction.bidResourceCode} · {new Date(bid.createdAt).toLocaleTimeString()} · {bid.status==="leading"?"лидер":bid.status==="outbid"?"перебита":bid.status==="won"?"победа":"возврат"}{bid.isMine?" · ваша ставка":""}</small></div>)}
            </details>}
          </span>
          {auction.status==="open"&&auction.isSeller&&auction.recentBids?.length===0?<button onClick={()=>doCancelAuction(auction)}>Отменить лот</button>:null}{auction.status==="open"&&!auction.isSeller?<div><input aria-label="Ваша ставка" type="number" min={auction.highestBidAmount===null?auction.startingBid:auction.highestBidAmount+auction.minIncrement} step="1" placeholder={String(auction.highestBidAmount===null?auction.startingBid:auction.highestBidAmount+auction.minIncrement)} value={auctionBidAmounts[auction.id]??""} onChange={e=>setAuctionBidAmounts(current=>({...current,[auction.id]:e.target.value}))}/><button disabled={!Number.isSafeInteger(Number(auctionBidAmounts[auction.id]))||Number(auctionBidAmounts[auction.id])<(auction.highestBidAmount===null?auction.startingBid:auction.highestBidAmount+auction.minIncrement)} onClick={()=>doAuctionBid(auction)}>Сделать ставку</button></div>:auction.status==="open"?<small>Ваш лот</small>:null}
        </div>):<p>Аукционов пока нет. Команды могут выставлять ресурсы во время игры.</p>}
      </section>}
      {tab==="economy"&&<section className="panel content">
        <div className="eyebrow">ЭКОНОМИКА / БАЛАНСЫ И ОПЕРАЦИИ</div><h2>Ресурсы команды</h2>
        {!economy?<p>Загрузка балансов…</p>:economy.resources.map((r:any)=><div className="rank" key={r.code}><span><b>{r.name}</b><br/><small>{r.code} · {r.unit}</small></span><strong>{r.amount}</strong></div>)}
        <h3>История операций</h3>
        {economy?.ledger?.length?economy.ledger.map((row:any)=><div className="rank" key={row.id}><span>{row.direction==="reserve"?"Зарезервировано":row.direction==="release"?"Возвращено из резерва":row.direction==="in"?"Получено":"Списано"} · {row.reason}<br/><small>{row.resourceCode} · {new Date(row.createdAt).toLocaleString()}</small></span><b>{row.direction==="in"?"+":row.direction==="out"?"−":""}{row.amount}</b></div>):<p>Операций пока нет.</p>}
        <h3>Банк: обмен основного ресурса на «Влияние»</h3>
        <p>Обратного обмена нет. Комиссия первой версии — 0. Курс фиксируется организатором и имеет номер версии.</p>
        {bank?.rates?.length?bank.rates.map((rate:any)=><div className="rank" key={rate.version}>
          <span><b>{rate.fromResource} → {rate.toResource}</b><br/><small>Курс v{rate.version}: {rate.rateNumerator}/{rate.rateDenominator}, без комиссии</small></span>
          <div><input aria-label="Сумма обмена" type="number" min="1" step="1" value={exchangeAmount} onChange={e=>setExchangeAmount(e.target.value)}/><button disabled={!Number.isSafeInteger(Number(exchangeAmount))||Number(exchangeAmount)<=0} onClick={()=>doExchange(rate.version)}>Обменять</button></div>
        </div>):<p>Банк пока не открыт: организатор не настроил действующий курс.</p>}
        <h3>Торговля между командами</h3>
        <p>Предложение резервирует только предлагаемый ресурс. Сделка завершается после принятия второй командой; отклонение, отмена или истечение срока возвращает резерв.</p>
        <div className="questions">
          <label>Команда-получатель<select value={recipientTeamId} onChange={e=>setRecipientTeamId(e.target.value)}><option value="">Выберите команду</option>{tradeTargets?.map((t:any)=><option key={t.teamId} value={t.teamId}>{t.name}</option>)}</select></label>
          <label>Предлагаю ресурс<select value={economy?.tradeableResources?.some((r:any)=>r.code===offerResource)?offerResource:(economy?.tradeableResources?.[0]?.code??"")} onChange={e=>setOfferResource(e.target.value)}>{economy?.tradeableResources?.map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
          <label>Количество<input type="number" min="1" step="1" value={offerAmount} onChange={e=>setOfferAmount(e.target.value)}/></label>
          <label>Запрашиваю ресурс<select value={economy?.tradeableResources?.some((r:any)=>r.code===requestResource)?requestResource:(economy?.tradeableResources?.[0]?.code??"")} onChange={e=>setRequestResource(e.target.value)}>{economy?.tradeableResources?.map((r:any)=><option key={r.code} value={r.code}>{r.name} ({r.code})</option>)}</select></label>
          <label>Количество<input type="number" min="1" step="1" value={requestAmount} onChange={e=>setRequestAmount(e.target.value)}/></label>
        </div>
        <button className="primary" disabled={!recipientTeamId||!(economy?.tradeableResources?.length)||!Number.isSafeInteger(Number(offerAmount))||Number(offerAmount)<=0||!Number.isSafeInteger(Number(requestAmount))||Number(requestAmount)<=0} onClick={doCreateTrade}>{economy?.tradeableResources?.length?"Отправить предложение на 15 минут":"Нет доступных для торговли ресурсов"}</button>
        <h3>Входящие предложения</h3>
        {tradeOffers?.incoming?.length?tradeOffers.incoming.map((offer:any)=><div className="rank" key={offer._id}>
          <span>От команды · {offer.offeredResources.map((x:any)=>x.amount+" "+x.resourceCode).join(", ")} за {offer.requestedResources.map((x:any)=>x.amount+" "+x.resourceCode).join(", ")}<br/><small>До {new Date(offer.expiresAt).toLocaleTimeString()}</small></span>
          <div><button onClick={()=>respondTrade({teamToken:token,offerId:offer._id,decision:"accept"}).then(()=>setNotice("Сделка принята")).catch(e=>setNotice(errorText(e)))}>Принять</button><button onClick={()=>respondTrade({teamToken:token,offerId:offer._id,decision:"reject"}).then(()=>setNotice("Предложение отклонено")).catch(e=>setNotice(errorText(e)))}>Отклонить</button></div>
        </div>):<p>Входящих предложений нет.</p>}
        <h3>Исходящие предложения</h3>
        {tradeOffers?.outgoing?.length?tradeOffers.outgoing.map((offer:any)=><div className="rank" key={offer._id}>
          <span>{offer.offeredResources.map((x:any)=>x.amount+" "+x.resourceCode).join(", ")} → {offer.requestedResources.map((x:any)=>x.amount+" "+x.resourceCode).join(", ")}<br/><small>Статус: {offer.status}</small></span>
          {offer.status==="pending"&&<button onClick={()=>cancelTrade({teamToken:token,offerId:offer._id}).then(()=>setNotice("Предложение отменено, резерв возвращён")).catch(e=>setNotice(errorText(e)))}>Отменить</button>}
        </div>):<p>Исходящих предложений нет.</p>}
        <h3>Бонусные ключи</h3>
        {economy?.bonusKeys?.length?economy.bonusKeys.map((k:any)=><div className="rank" key={k.code}><span><b>{k.title}</b><br/><small>{k.code} · {k.description}</small></span></div>):<p>Бонусных ключей пока нет.</p>}
      </section>}
      {tab==="dossier"&&captains&&<section className="panel content"><h2>Учебное досье</h2><p>Найдите четыре сюжетных слова на разных точках. Прочитайте их по возрастанию номеров. Затем ответьте одним словом: какого цвета была папка? За верный ответ начисляется 30 капитала один раз.</p>
         <p>Сюжетных слов найдено: <b>{captainTraining?.words.filter((item:any)=>item.part).length??0}/4</b>.</p><ul>{captainTraining?.words.map((item:any)=><li key={item.id}>{String(item.n).padStart(2,"0")}: {item.word}{item.part?"":" (дополнительное)"}</li>)}</ul>
         {captainTraining?.rewardPaid?<p>Премия за досье получена: +30 капитала.</p>:<><label>Ответ досье<input value={claimText} onChange={e=>setClaimText(e.target.value)}/></label><button onClick={async()=>{try{await solveCaptainDossier({answer:claimText});setNotice("Досье принято: +30 капитала.");}catch(e){setNotice(e instanceof Error?e.message:String(e));}}}>Проверить ответ</button></>}
       </section>}
       {tab==="dossier"&&!captains&&<section className="panel content"><div className="eyebrow">СЛЕДСТВЕННОЕ ДОСЬЕ</div><h2>Кто провернул махинацию?</h2><p>Изложите версию расследования. Отметьте улики, подтверждающие версию. Документы можно перечитать в инвентаре.</p>
      {inventory?.map(item=><label key={item.id}><input type="checkbox" style={{width:"auto"}} checked={!excluded.includes(item.id)} onChange={e=>setExcluded(e.target.checked?excluded.filter(id=>id!==item.id):[...excluded,item.id])}/> {item.title}</label>)}
      <p>Приложено {picked.length} · Текст от 10 до 2000 символов.</p><textarea maxLength={2000} value={claimText} onChange={e=>setClaimText(e.target.value)} placeholder="Организатор, подставной покупатель, движение денег, законный наследник…" rows={7}/><button className="primary" disabled={sending||!inventory||claimText.trim().length<10} onClick={doSubmit}>{sending?"Отправляем…":"Отправить версию"}</button>
      <h3>Последние версии команды</h3>{history.length===0&&<p>Пока нет отправленных версий.</p>}
      {history.map((v:any)=><details key={v.id}><summary>{new Date(v.at).toLocaleString("ru-RU")} · Улик {v.count}</summary><p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{v.claim}</p></details>)}</section>}
      {tab==="ranking"&&<section className="panel content"><div className="eyebrow">СТАТИСТИКА ЗАХВАТОВ · НЕ ФИНАЛЬНЫЙ РЕЙТИНГ</div><h2>Команды по очкам захватов</h2>{ranking?.map((t,i)=><div className="rank" key={t._id}><b>{String(i+1).padStart(2,"0")}</b><span>{t.name}</span><strong>{t.capturePoints} стат. очков</strong></div>)}</section>}
      {tab==="team"&&<section className="panel content"><div className="eyebrow">УЧАСТИЕ / КОМАНДА И ИГРОКИ</div><h2>{teamName}</h2><p>Ключ команды хранится только на этом устройстве. Не очищайте данные браузера, пока идёт игра.</p><div className="rank"><span><b>Личный профиль</b><br/><small>{playerProfile?.displayName || playerName || (playerToken ? "Проверка сессии…" : "Не зарегистрирован")}</small></span><strong>{playerProfile ? "Активен" : playerToken ? "Проверка" : "Нет профиля"}</strong></div>{!playerToken ? <><p>Каждый участник регистрирует собственный профиль на своём устройстве. Командный ключ используется только для первичной привязки.</p><label>Имя или позывной игрока<input value={newPlayerName} onChange={e=>setNewPlayerName(e.target.value)} maxLength={32} placeholder="Например, Штурман"/></label><button className="primary" disabled={newPlayerName.trim().length<2} onClick={doRegisterPlayer}>Создать личный профиль</button></> : <><p>Профиль привязан к команде. Личный ключ хранится на этом устройстве отдельно от командного.</p><button onClick={logoutPlayer}>Выйти из личного профиля на этом устройстве</button></>}<div className="divider"/><button className="primary" onClick={practice?()=>window.location.reload():logout}>{practice?"Начать обучение заново":"Выйти из команды"} на этом устройстве</button></section>}
      {tab==="admin"&&<AdminPanel onNotice={setNotice}/>}
    </>}
    {notice&&<div className="notice" role="status" aria-live="polite" style={noticeKind === "duplicate" ? { background:"#3b171b", border:"2px solid #e0525b", color:"#ffb8bd", padding:"18px 20px", borderRadius:"12px", fontWeight:700, whiteSpace:"pre-line", boxShadow:"0 0 0 1px rgba(224,82,91,.18)" } : undefined}>{notice}</div>}<footer>ENCOUNTER / BUILD 0.6.0 <span>{practice?"УЧЕБНЫЕ ДАННЫЕ":"ДАННЫЕ КАРТЫ И РЕЙТИНГА С СЕРВЕРА"}</span></footer>
  </main>;
}
function errorText(e: unknown) {
  const msg=e instanceof Error?e.message:"";
  const detail=msg.match(/Uncaught (?:Convex)?Error:\s*([^\n]+)/)?.[1]?.split(/\s+at\s+/)[0]?.trim();
  if(detail&&/[А-Яа-яЁё]/.test(detail))return detail;
  if(!msg.startsWith("[CONVEX")&&/[А-Яа-яЁё]/.test(msg))return msg;
  return "Не удалось подтвердить действие. Проверьте соединение и состояние команды перед повтором.";
}
function kindName(kind: string) { return ({cache:"Тайник",complex:"Комплексный объект",archive:"Архив",rare:"Редкая улика"} as Record<string,string>)[kind] || kind; }
function categoryName(kind: string) { return ({document:"Документ",finance:"Финансы",identity:"Личность",key:"Ключ",evidence:"Доказательство",false_lead:"Ложный след"} as Record<string,string>)[kind] || kind; }
