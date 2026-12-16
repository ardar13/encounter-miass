import {useState} from "react";
import {useMutation,useQuery} from "convex/react";
import {anyApi} from "convex/server";

export default function FinalDossier({teamToken}:{teamToken:string}) {
 const s=useQuery(anyApi.dossier.status,{teamToken});
 const run=useMutation(anyApi.dossier.submit);
 const [answers,set]=useState(["","",""]);
 const [message,setMessage]=useState("");
 const [busy,setBusy]=useState(false);
 if(!s)return null;
 return <section className="panel content" aria-label="Финал расследования">
  <h2>Финал расследования</h2>
  <p>Архивных отметок: {s.found} из {s.minimum}. Полевое подтверждение: {s.finalFound?"есть":"ещё не найдено"}.</p>
  {s.solved?<p>Дело раскрыто: +{s.capital} капитала.</p>:!s.open?<p>Приём финальных ответов закрыт.</p>:<>
   <p>За полное правильное решение: +{s.capital} капитала. После неверной попытки подождите минуту.</p>
   <form onSubmit={async e=>{
    e.preventDefault();if(busy)return;
    setBusy(true);setMessage("");
    try{const r=await run({teamToken,answers});setMessage(r.solved?"Дело раскрыто: +"+r.capital+" капитала.":"Ответы не сошлись. Перепроверьте улики.");}
    catch(e){setMessage(e instanceof Error?(e.message.match(/Uncaught Error: ([^\n]+)/)?.[1]??"Не удалось отправить. Проверьте подключение и повторите."):"Не удалось отправить.");}
    finally{setBusy(false);}
   }}>
    {(s.prompts as string[]).map((prompt,i)=><label key={i}>{prompt}<input value={answers[i]} maxLength={120} required onChange={e=>set(answers.map((a,j)=>i===j?e.target.value:a))}/></label>)}
    <button className="primary" disabled={busy||s.found<s.minimum||!s.finalFound}>Проверить финальные ответы</button>
   </form>
  </>}
  {message&&<p role="status">{message}</p>}
 </section>;
}
