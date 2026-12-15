import {useState} from "react";
import {useQuery,useMutation,useConvex} from "convex/react";
import {anyApi} from "convex/server";

type Row={slot:number,name:string,tid:string};
const blank=():Row[]=>Array.from({length:8},(_,i)=>({slot:i+1,name:"",tid:""}));
function getId(value:string){
 const url=value.trim().match(/^https?:\/\/(?:www\.)?miass\.en\.cx\/Teams\/TeamDetails\.aspx\?tid=(\d+)$/i);
 return url?url[1]:value.trim();
}
export default function Roster343({token,game}:{token:string,game:any}){
 const client=useConvex();
 const preset=useMutation(anyApi.admin.setupEconomy343);
 const [report,setReport]=useState<any>();
 const data=useQuery(anyApi.admin.roster343,{adminToken:token});
 const save=useMutation(anyApi.admin.saveRoster343),activate=useMutation(anyApi.admin.activate343);
 const prepare=useMutation(anyApi.admin.prepareMoscow343);
 const issue=useMutation(anyApi.admin.issueEncounterLaunchTicket);
 const [draft,setDraft]=useState<Row[]|null>(null),[rev,setRev]=useState(0);
 const [notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[accepted,setAccepted]=useState<string[]>([]);
 const [privateTask,setTask]=useState<{name:string,html:string}|null>(null);
 if(data===undefined)return <p>Загружаем реестр…</p>;
 const rows:Row[]=draft??data?.slots??blank();
 const activeGame=game?.mandatoryGps===true;
 function edit(items:Row[]){if(!draft)setRev(data?.revision??0);setDraft(items);setAccepted([]);setTask(null);}
 async function apply(fn:()=>Promise<string>){
  setNotice("");setBusy(true);setTask(null);
  try{setNotice(await fn());}catch(e){setNotice(String(e));}finally{setBusy(false);}
 }
 return <details className="panel content" onToggle={e=>{if(!e.currentTarget.open)setTask(null);}}>
 <summary>Игра №343 · команды и персональные задания · {rows.filter(r=>r.tid).length}/8</summary>
 {!game&&<button disabled={busy} onClick={()=>apply(async()=>{
   await prepare({adminToken:token});return "Подготовка №343 создана без запуска. Маршрут можно загрузить позже.";
 })}>Подготовить №343 без запуска</button>}
 <p>Миасс · ID 83309. Сохранение списка не принимает заявки и не выдаёт доступ. Для резервного места укажите название и ссылку на профиль.</p>
 <label>Импорт списка JSON<input type="file" accept=".json" disabled={busy} onChange={async e=>{
 const f=e.target.files?.[0];if(!f)return;
 try{const x=JSON.parse(await f.text());if(x.gameId!=="83309"||!Array.isArray(x.slots)||x.slots.length!==8||x.slots.some((r:any,i:number)=>r.slot!==i+1||typeof r.tid!=="string"||typeof r.name!=="string"))throw Error();
 edit(x.slots.map(({slot,name,tid}:Row)=>({slot,name,tid})));setNotice("Проверьте и сохраните список.");
 }catch{setNotice("Нужен реестр №343 с восемью строками.");}
 }}/></label>
 {rows.map((r,i)=>{
  const link=data?.links.find((l:any)=>l.tid===r.tid);
  const change=(x:Partial<Row>)=>edit(rows.map((s,j)=>i===j?{...s,...x}:s));
  return <section key={i} style={{padding:"12px 0",borderTop:"1px solid #415359"}}>
   <b>№ {i+1} · {link?.status==="verified"?"Привязана":link?"Проверить связь":r.tid?"Подготовлена":"Резерв"}</b>
   <div className="questions">
    <label>Команда<input disabled={!!link||busy} value={r.name} maxLength={40} onChange={e=>change({name:e.target.value})}/></label>
    <label>ID или ссылка<input disabled={!!link||busy} value={r.tid} onChange={e=>change({tid:getId(e.target.value)})}/></label>
   </div>
   {/^[1-9]\d*$/.test(r.tid)&&<a style={{color:"#f8cf78"}} href={"https://miass.en.cx/Teams/TeamDetails.aspx?tid="+r.tid} target="_blank" rel="noreferrer">Профиль {r.tid} ↗</a>}
   {!draft&&r.tid&&!link&&activeGame&&game.status==="setup"&&<label><input type="checkbox" style={{width:"auto"}} disabled={busy} checked={accepted.includes(r.tid)} onChange={e=>setAccepted(e.target.checked?[...accepted,r.tid]:accepted.filter(id=>id!==r.tid))}/> Заявка принята в Encounter</label>}
   {!draft&&link?.status==="verified"&&activeGame&&<button disabled={busy} onClick={()=>apply(async()=>{
     const result=await issue({adminToken:token,encounterGameId:"83309",encounterTeamId:r.tid,expiresInHours:168});
     const src=window.location.origin+"/level#ticket="+result.ticket;
     setTask({name:r.name+" · ID "+r.tid,html:'<p>Включите GPS для допуска к игре. Не пересылайте персональную ссылку.</p><a target="_blank" rel="noopener noreferrer" href="'+src+'">Открыть на весь экран</a><iframe title="В Москве" referrerpolicy="no-referrer" allow="geolocation" width="100%" height="780" style="border:0" src="'+src+'"></iframe>'});
     return "Секрет создан до финиша. Для размещения только в персональном задании этой команды.";
   })}>Создать персональный HTML</button>}
  </section>;
 })}
 {draft&&<><button disabled={busy} onClick={()=>apply(async()=>{
   await save({adminToken:token,gameId:"83309",slots:rows,expectedRevision:rev});setDraft(null);return "Реестр сохранён.";
 })}>Сохранить реестр</button><button disabled={busy} onClick={()=>{setDraft(null);setNotice("");}}>Отменить правки</button></>}
 {!draft&&accepted.length>0&&<button disabled={busy} onClick={()=>apply(async()=>{
   const r=await activate({adminToken:token,revision:data.revision,accepted});setAccepted([]);return "Создано команд в приложении — "+r.created;
 })}>Привязать отмеченные команды ({accepted.length})</button>}
 {activeGame&&<details><summary>Экономика и резервная ведомость</summary>
 <p>Пробный набор на команду — 100 капитала, 5 влияния и 1 пропуск. Банк меняет 2 капитала на 1 влияние. Пропуск стоит 4 капитала или 2 влияния. Комплект из трёх пропусков возвращает 10 капитала. В зачёт идёт остаток капитала.</p>
 {game.status==="setup"&&<button disabled={busy||!!draft} onClick={()=>apply(async()=>{
  const r=await preset({adminToken:token});
  return "Добавлено балансов — "+r.added+". После сверки зафиксируйте правила расчёта версии 1.";
 })}>Применить набор к активированным командам</button>}
 <button disabled={busy} onClick={()=>apply(async()=>{
   const value=await client.query(anyApi.admin.checkpoint343,{adminToken:token});
   setReport(value);return "Ведомость обновлена.";
 })}>Сверить состав, доступы и баланс</button>
 {report&&<><p>Состояние на {new Date(report.at).toLocaleString("ru-RU",{timeZone:"Asia/Yekaterinburg"})} по Миассу. Открыто торгов — {report.auctions.length}, обменов — {report.offers.length}.</p>
 {report.warnings.map((w:string,i:number)=><p key={i}>{w}</p>)}
 {report.teams.map((t:any)=><p key={t.id}>{t.name} · {t.claims.length} точек · {t.funds.map((f:any)=>f.resource+" "+f.amount).join(" · ")} · архивов {t.archives.length}</p>)}
 <button onClick={()=>{
  const href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"}));
  const a=document.createElement("a");a.href=href;a.download="EN343-"+report.at+".json";a.click();setTimeout(()=>URL.revokeObjectURL(href),30000);
 }}>Скачать ведомость без ключей доступа и GPS</button>
 <p>Перед финишем обновите ведомость. Незавершённые торги и обмены требуют сверки. Файл пригоден для ручного контроля и не заменяет полную копию базы.</p></>}
 </details>}
 <p role="status">{notice}</p>
 {privateTask&&<><b>Только для {privateTask.name}</b><textarea readOnly value={privateTask.html}/><button onClick={()=>setTask(null)}>Скрыть ключ</button></>}
 </details>;
}