import {useEffect,useState,type ReactNode} from "react";
import {useMutation,useQuery} from "convex/react";
import {anyApi} from "convex/server";

type Money={income:number|null,expense:number|null,reserved:number|null,released:number|null};
export type FinishProtocolRow={
 teamId:string;team:string;rank:number|null;capital:number|null;capitalAtCutoff:number|null;penalty:number|null;influence:number|null;pass:number|null;
 gps:{expected:number|null,passed:boolean|null,issuedAt:number|null,acceptedAt:number|null,method?:"gps"|"manual"|null};
 claims:{words:number|null,puzzles:number|null,story:number|null,storyTotal:number|null,dossierSolved:boolean|null};
 capitalFlow:(Money&{categories:(Money&{name:string})[]})|null;firstInfluence:number|null;
 itemSales:{key:string,title:string,capital:number,at:number}[];
 items?:{collected?:number|null,received?:number|null,sold:number|null,setsSold:number|null,carried:number|null};
 operations?:{storePurchases:number|null,bankExchanges:number|null,settledTrades:number|null,auctionsWon:number|null,auctionsSold:number|null};
};
type Protocol={cutoff:number|null,closes:number|null,official:boolean,rows:FinishProtocolRow[],unifiedFinish?:boolean,gpsWaived?:boolean};
export type ProtocolKey="rank"|"team"|"capitalAtCutoff"|"penalty"|"capital"|"influence"|"pass"|"gps"|"en"|"words"|"puzzles"|"story"|"dossier";
const headers:[ProtocolKey,string][]=[["rank","Место"],["team","Команда"],["capitalAtCutoff","Капитал на 02:00"],["penalty","Штраф за сбор"],["capital","Зачётный капитал"],["influence","Влияние"],["pass","Пропуска"],["words","Общие"],["puzzles","Головоломки"],["story","Сюжет"],["dossier","Досье"],["gps","GPS"],["en","Encounter"]];
const collator=new Intl.Collator("ru",{numeric:true,sensitivity:"base"});
const get=(r:FinishProtocolRow,k:ProtocolKey):string|number|null=>{
 switch(k){
  case "gps":return r.gps.issuedAt!==null?2:r.gps.passed?1:r.gps.expected===null?null:0;
  case "en":return r.gps.acceptedAt!==null?2:r.gps.issuedAt!==null?1:0;
  case "words":case "puzzles":case "story":return r.claims[k];
  case "dossier":return r.claims.dossierSolved===null?null:r.claims.dossierSolved?1:0;
  default:return r[k];
 }
};
export function sortFinishRows(rows:readonly FinishProtocolRow[],key:ProtocolKey="rank",dir:"asc"|"desc"="asc"){
 const clean=(v:string|number|null|undefined)=>typeof v==="string"?(v.trim()?v:null):typeof v==="number"&&Number.isFinite(v)?v:null;
 return [...rows].sort((a,b)=>{
  const x=clean(get(a,key)),y=clean(get(b,key));
  if(x===null&&y!==null)return 1;if(y===null&&x!==null)return -1;
  const delta=x!==null&&y!==null?(typeof x==="number"&&typeof y==="number"?x-y:collator.compare(String(x),String(y))):0;
  return (dir==="asc"?delta:-delta)||((a.rank??Infinity)===(b.rank??Infinity)?0:(a.rank??Infinity)-(b.rank??Infinity))||collator.compare(a.team,b.team)||collator.compare(a.teamId,b.teamId);
 });
}
const show=(n:number|null|undefined)=>n===null||n===undefined?"—":n.toLocaleString("ru-RU");
const local=(n:number|null)=>n===null?"—":new Date(n).toLocaleString("ru-RU",{timeZone:"Asia/Yekaterinburg",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"});
const gpsLabel=(r:FinishProtocolRow)=>r.gps.issuedAt!==null?(r.gps.method==="manual"?"Подтверждён организатором":"Подтверждён по GPS"):r.gps.passed?"Группа подтверждена":r.gps.expected===null?"Состав не задан":"Не подтверждён";
const enLabel=(r:FinishProtocolRow)=>r.gps.acceptedAt!==null?"Подтверждён":r.gps.issuedAt!==null?"Ждёт сверки":"Нет финиша";
const dossierLabel=(r:FinishProtocolRow)=>r.claims.dossierSolved===null?"—":r.claims.dossierSolved?"Раскрыто":"Не раскрыто";
const story=(r:FinishProtocolRow)=>r.claims.storyTotal===null?show(r.claims.story):`${show(r.claims.story)} из ${show(r.claims.storyTotal)}`;
function cells(r:FinishProtocolRow):(string|number|null)[]{return [r.rank,r.team,r.capitalAtCutoff,r.penalty,r.capital,r.influence,r.pass,r.claims.words,r.claims.puzzles,story(r),dossierLabel(r),gpsLabel(r),enLabel(r)];}
// UTF-8 BOM, semicolon for local Excel. Prevent formulas in text fields.
export function protocolCsvCell(v:string|number|null){
 const text=v===null?"":String(v),danger=typeof v==="string"&&(/^[\s\u0000-\u001f]*[=+@-]/.test(text)||/^[\t\r\n]/.test(text));
 return '"'+(danger?"'"+text:text).replace(/"/g,'""')+'"';
}
export function makeProtocolCsv(rows:readonly FinishProtocolRow[]){return "\uFEFF"+[headers.map(([,label])=>label),...rows.map(cells)].map(r=>r.map(protocolCsvCell).join(";")).join("\r\n");}

function TeamDetails({r,adminToken,unified}:{r:FinishProtocolRow,adminToken:string,unified:boolean}){
 const [when,setWhen]=useState(""),[busy,setBusy]=useState(false),[note,setNote]=useState("");
 const confirm=useMutation(anyApi.admin.confirmEncounterFinish);
 async function save(){
  if(!when||busy)return;setBusy(true);setNote("");
  try{const acceptedAt=Date.parse(when+"+05:00");if(!Number.isFinite(acceptedAt))throw Error();await confirm({adminToken,teamId:r.teamId,acceptedAt});setNote("Финиш подтверждён по журналу.");}
  catch{setNote("Время не принято. Проверьте запись журнала и окно финиша.");}
  finally{setBusy(false);}
 }
 const f=r.capitalFlow,o=r.operations;
 return <details>
  <summary>{r.team} · {unified?gpsLabel(r):enLabel(r)}</summary>
  <p>Капитал на 02:00: {show(r.capitalAtCutoff)} · штраф за сбор: {show(r.penalty)} · зачётный капитал: {show(r.capital)}.</p>
  <p>Полевой зачёт: общих <b>{show(r.claims.words)}</b> · головоломок <b>{show(r.claims.puzzles)}</b> · сюжет <b>{story(r)}</b>. Досье: {dossierLabel(r)}. Влияние за первое взятие: {show(r.firstInfluence)}.</p>
  {r.items&&<p>Предметы: получили {show(r.items.collected??r.items.received)} · сдали по одному {show(r.itemSales.filter(sale=>!sale.key.startsWith("set:")).length)} · сдали комплектов {show(r.items.setsSold)} · осталось {show(r.items.carried)}.</p>}
  {r.itemSales.length>0&&<ul>{r.itemSales.map((sale,i)=><li key={`${sale.key}:${sale.at}:${i}`}>{sale.title} · +{show(sale.capital)} капитала · {local(sale.at)}</li>)}</ul>}
  {o&&<p>Покупок в магазине: {show(o.storePurchases)} · обменов в банке: {show(o.bankExchanges)} · прямых сделок: {show(o.settledTrades)} · выиграно лотов: {show(o.auctionsWon)} · продано лотов: {show(o.auctionsSold)}.</p>}
  {f&&<><h4>Движение капитала</h4><p>Доходы {show(f.income)} · расходы {show(f.expense)} · резервировали {show(f.reserved)} · вернули из резерва {show(f.released)}. Резерв и его возврат не считаются повторно доходом или расходом.</p><ul>{f.categories.map((row,i)=><li key={`${row.name}:${i}`}><b>{row.name}</b>: +{show(row.income)} / −{show(row.expense)} · резерв {show(row.reserved)} / возврат {show(row.released)}</li>)}</ul></>}
  <p>Заявлено участников: {show(r.gps.expected)}. GPS: {gpsLabel(r)}{r.gps.issuedAt!==null?" · "+local(r.gps.issuedAt):""}. Encounter: {enLabel(r)}{r.gps.acceptedAt!==null?" · "+local(r.gps.acceptedAt):""}.</p>
  {!unified&&r.gps.issuedAt!==null&&r.gps.acceptedAt===null&&<div><label>Время принятого ответа финиша по Миассу<input type="datetime-local" step="1" value={when} onChange={e=>setWhen(e.target.value)}/></label><button type="button" disabled={!when||busy} onClick={()=>void save()}>Подтвердить по журналу</button>{note&&<p role="status">{note}</p>}</div>}
 </details>;
}
export default function FinishProtocol({adminToken,fallback}:{adminToken:string,fallback?:ReactNode}){
 const [tick,setTick]=useState(Date.now),[order,setOrder]=useState<{key:ProtocolKey,dir:"asc"|"desc"}>({key:"rank",dir:"asc"});
 const data=useQuery(anyApi.finishProtocol.get,adminToken?{adminToken,clockTick:tick}:"skip") as Protocol|null|undefined;
 const [last,setLast]=useState<Protocol|null>();
 useEffect(()=>{if(data!==undefined)setLast(data);},[data]);
 const protocol=data===undefined?last:data;
 useEffect(()=>{
  if(!adminToken||protocol?.official)return;
  const refresh=()=>{if(!document.hidden)setTick(Date.now());};
  const timer=window.setInterval(refresh,15_000);
  document.addEventListener("visibilitychange",refresh);
  return()=>{window.clearInterval(timer);document.removeEventListener("visibilitychange",refresh);};
 },[adminToken,protocol?.official]);
 if(!adminToken)return null;
 if(protocol===undefined)return <p role="status">Загружаем финишный протокол…</p>;
 if(protocol===null)return <section aria-label="Финишный протокол"><h3>Финишный протокол</h3><p>Протокол пока недоступен. Когда геофиниш настроен и сделан снимок на 02:00, здесь появятся результаты.</p>{fallback}</section>;
 const rows=sortFinishRows(protocol.rows,order.key,order.dir),hasSnapshot=rows.some(r=>r.capitalAtCutoff!==null);
 function exportCsv(){const url=URL.createObjectURL(new Blob([makeProtocolCsv(rows)],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="encounter-343-finish-protocol.csv";document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <section aria-label="Финишный протокол"><h3>Финишный протокол</h3>
  <p>{!hasSnapshot?"Капитал будет зафиксирован в 02:00. До снимка мест и итоговых остатков нет.":protocol.gpsWaived?"Финишный штраф отменён для всех. Места по капиталу на 02:00.":protocol.official?"Места по капиталу за вычетом штрафа; только подтверждённые финиши.":"Предварительный зачёт: штраф меняется до подтверждения сбора."}</p>
  {!protocol.unifiedFinish&&hasSnapshot&&rows.some(r=>r.gps.issuedAt!==null&&r.gps.acceptedAt===null)&&<p>У отдельных команд код выдан, но ответ ещё не сверен. Откройте детали команды и подтвердите время по журналу финиша.</p>}
  {hasSnapshot&&<button type="button" onClick={exportCsv}>Скачать сводку CSV</button>}
  <div style={{overflowX:"auto"}}><table style={{width:"100%"}}><caption>Сводка по командам</caption><thead><tr>{headers.map(([key,label])=><th key={key} scope="col" aria-sort={order.key===key?(order.dir==="asc"?"ascending":"descending"):undefined}><button type="button" title={"Сортировать: "+label} onClick={()=>setOrder({key,dir:order.key===key?(order.dir==="asc"?"desc":"asc"):["team","rank"].includes(key)?"asc":"desc"})}>{label}{order.key===key?(order.dir==="asc"?" ↑":" ↓"):""}</button></th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.teamId}>{cells(r).map((cell,i)=><td key={headers[i][0]} style={{padding:".35rem .5rem"}}>{typeof cell==="number"?show(cell):cell??"—"}</td>)}</tr>)}</tbody></table></div>
  <h4>По командам</h4>{rows.map(r=><TeamDetails key={r.teamId} r={r} adminToken={adminToken} unified={Boolean(protocol.unifiedFinish)}/>)}
 </section>;
}
