import {useState} from "react";
import {useMutation,useQuery} from "convex/react";
import {anyApi} from "convex/server";

function splitRows(value:string){
 const src=value.replace(/^\uFEFF/,"").trim(),head=src.split(/\r?\n/)[0];
 const sep=head.includes("\t")?"\t":head.includes(";")?";":",";
 const result:string[][]=[];let row:string[]=[],part="",quoted=false;
 for(let i=0;i<=src.length;i++){
  const c=src[i]??"\n";
  if(c==='"'){
   if(quoted && src[i+1]==='"'){part+='"';i++;}else quoted=!quoted;
  }else if(!quoted && (c===sep||c==="\n")){
   row.push(part.trim());part="";
   if(c==="\n"){if(row.some(Boolean))result.push(row);row=[];}
  }else part+=c;
 }
 if(quoted||result[0]?.[0]!=="ID"||result.length!==61)throw Error("Загрузите весь лист Маршрут, включая заголовки");
 return result.slice(1);
}
async function sha(text:string){
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
 return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
}
export default function MoscowPanel({token}:{token:string}){
 const catalog=useQuery(anyApi.admin.moscowList,{adminToken:token}) as any[]|undefined;
 const save=useMutation(anyApi.admin.importMoscow);
 const [raw,setRaw]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const [batch,setBatch]=useState<any[]>([]);
 function change(s:string){setRaw(s);setBatch([]);setMessage("");}
 async function prepare(){
  setBusy(true);setBatch([]);
  try{
   const rows=splitRows(raw);
   const data=await Promise.all(rows.map(async r=>{
    const [code,title,lat,lon,hint,min,amount,zone,task,answer,document,checked]=r;
    const template=catalog?.find(x=>x.code===code);
    const latitude=Number(lat?.replace(",",".")),longitude=Number(lon?.replace(",","."));
    if(r.length!==12||!template||template.title!==title||template.minutes!==Number(min)||template.amount!==Number(amount)||task!==template.task||!zone||!hint||!(latitude>=54&&latitude<=56&&longitude>=59&&longitude<=61)||checked.toLowerCase()!=="да"||!/^M[A-Z0-9]{6}$/.test(answer)||!!document!==code.endsWith("-4"))throw Error("Проверьте код, поля, осмотр и координаты у "+code);
    return {code,latitude,longitude,hint,zone,hash:await sha(answer),document,checked:true};
   }));
   if(new Set(data.map(r=>r.code)).size!==60||new Set(data.map(r=>r.hash)).size!==60)throw Error("Повтор кода или номера");
   setBatch(data);setRaw("");setMessage("60 строк готовы. Проверьте ориентиры ниже перед записью.");
  }catch(e){setMessage(String(e));}finally{setBusy(false);}
 }
 return <details className="panel content"><summary>В Москве · 60 точек · 19 декабря, 22:00–02:00</summary>
 <p>План • 36 квитанций, 12 документов и 12 задач. До 900 капитала. Время указано без дороги. Список ниже — шаблон для новой базы.</p>
 <p>Загрузите лист «Маршрут» в CSV UTF-8 или вставьте A1:L61. Проверка выполняется в браузере. Запись создаст или дополнит подготовку игры №343, добавит два ресурса и точки. Автостарта нет.</p>
 <input type="file" accept=".csv,.tsv,.txt" disabled={busy} onChange={async e=>{const f=e.target.files?.[0];change("");if(f)change(await f.text());}}/>
 <textarea aria-label="Маршрут" autoComplete="off" disabled={busy} value={raw} onChange={e=>change(e.target.value)}/>
 <button disabled={!raw||busy||!catalog} onClick={prepare}>Проверить список</button>
 <p role="status">{message}</p>
 {batch.length===60&&<button disabled={busy} onClick={async()=>{setBusy(true);try{const count=await save({adminToken:token,rows:batch});setMessage("Записано точек — "+count+". Игра в подготовке.");setBatch([]);}catch(e){setMessage(String(e));}finally{setBusy(false);}}}>Записать в пустую базу</button>}
 {catalog?.map(p=>{const r=batch.find(x=>x.code===p.code);return <div key={p.code}><b>{p.code} · {p.title}</b> · {p.minutes} мин · +{p.amount}<p>{r?r.zone+" · "+r.latitude+", "+r.longitude+" · "+r.hint:p.zone+" · "+p.task}</p></div>})}
 </details>;
}
