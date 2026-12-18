import {useEffect,useState} from "react";
import {useQuery,useMutation} from "convex/react";
import {anyApi} from "convex/server";
type V={hint:string|null;hasKey:boolean;opensAt?:number;now:number}|null;
export default function ArchiveHint({teamToken, objectId}:{teamToken:string;objectId:string}){
 const [tick,setTick]=useState(Date.now);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const live=useQuery(anyApi.archiveHints.status,{teamToken,objectId,refresh:tick}) as V|undefined;
 const unlock=useMutation(anyApi.archiveHints.unlock);
 const [last,setLast]=useState<V>();
 useEffect(()=>{if(live!==undefined)setLast(live);},[live]);
 const view=live===undefined?last:live;
 useEffect(()=>{if(!view || view.hint || !view.opensAt)return;const id=setInterval(()=>setTick(Date.now()),5000);return()=>clearInterval(id);},[view]);
 if(!view)return null;
 const ask=async(pay:boolean)=>{
  if(busy)return;
  setBusy(true);setError("");
  try{const response=await unlock({teamToken,objectId,pay});setLast(response);setTick(Date.now());}
  catch(e){setError(String(e).includes("Недостаточно")?"Недостаточно влияния.":"Не удалось открыть подсказку.");}
  finally{setBusy(false);}
 };
 return <div className="notice"><b>Архивная точка</b>
 {view.hint?<p>{view.hasKey?"Подсказка за код первой части: ":"Подсказка: "}{view.hint}</p>:<>
 {view.opensAt?<p>Бесплатная подсказка через {Math.max(0,Math.ceil((view.opensAt-view.now)/1000))} с. Поле можно искать уже сейчас.</p>:<button type="button" disabled={busy} onClick={()=>void ask(false)}>Открыть подсказку через 3 минуты</button>}
 <button type="button" disabled={busy} onClick={()=>void ask(true)}>Подсказка сразу · 2 влияния</button></>}
 <p>Подсказка не заменяет код с места.</p>{error&&<p role="status">{error}</p>}</div>;
}
