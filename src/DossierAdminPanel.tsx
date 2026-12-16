import {useState} from "react";
import {useMutation} from "convex/react";
import {anyApi} from "convex/server";

type Point={_id:string;code:string;title:string};
export default function DossierAdminPanel({adminToken,objects,gameStatus}:{adminToken:string;objects:Point[];gameStatus:string|null}) {
 const [archives,setArchives]=useState(Array<string>(7).fill(""));
 const [hints,setHints]=useState(Array<string>(7).fill(""));
 const [finalObject,setFinal]=useState("");
 const [prompts,setPrompts]=useState(["","",""]);
 const [answerText,setAnswers]=useState(["","",""]);
 const [capital,setCapital]=useState("40");
 const [minimum,setMinimum]=useState("4");
 const [message,setMessage]=useState("");
 const [busy,setBusy]=useState(false);
 const save=useMutation(anyApi.dossier.configure);
 const availability=gameStatus==="setup"&&!busy;
 const answers=answerText.map(x=>x.split(/\r?\n/).map(x=>x.trim()).filter(Boolean));
 const valid=hints.every(s=>s.trim().length>=3)&&archives.every(Boolean)&&new Set(archives).size===7&&Boolean(finalObject)&&!archives.includes(finalObject)
  &&prompts.every(x=>x.trim().length>=3)&&answers.every(row=>row.length>0&&row.length<=20&&row.every(x=>x.length<=120))
  &&Number.isInteger(Number(minimum))&&Number(minimum)>=1&&Number(minimum)<=7
  &&Number.isSafeInteger(Number(capital))&&Number(capital)>0&&Number(capital)<=1000;
 const options=<><option value="">Выберите точку</option>{objects.map(o=><option key={o._id} value={o._id}>{o.code} · {o.title}</option>)}</>;
 return <details>
  <summary>Настройка финального досье</summary>
  <p>Выберите реальные точки и введите утверждённые формулировки. До сохранения новая механика не включается. Повторное сохранение заменяет настройки.</p>
  {gameStatus!=="setup"&&<p>Редактирование доступно только до запуска игры.</p>}
  <form onSubmit={async e=>{
   e.preventDefault();if(!valid||!availability)return;
   setBusy(true);setMessage("");
   try{await save({adminToken,archives,hints:hints.map(x=>x.trim()),finalObject,prompts:prompts.map(x=>x.trim()),answers,minimum:Number(minimum),capital:Number(capital)});
    setMessage("Настройки сохранены.");setAnswers(["","",""]);}
   catch{setMessage("Не удалось сохранить. Убедитесь, что все точки доступны и игра ещё не запущена.");}
   finally{setBusy(false);}
  }}>
   <fieldset disabled={!availability}>
    <legend>Полевые отметки</legend>
    {archives.map((id,i)=><div key={i}><label>Архивная точка бонуса №{i+1}<select required value={id} onChange={e=>setArchives(archives.map((a,j)=>j===i?e.target.value:a))}>{options}</select></label><label>Подсказка к месту поиска<input required maxLength={300} value={hints[i]} onChange={e=>setHints(hints.map((s,j)=>j===i?e.target.value:s))}/></label></div>)}
    <label>Отдельная точка финального полевого подтверждения<select required value={finalObject} onChange={e=>setFinal(e.target.value)}>{options}</select></label>
    <label>Сколько архивных точек нужно посетить<input type="number" required min={1} max={7} step={1} value={minimum} onChange={e=>setMinimum(e.target.value)}/></label>
   </fieldset>
   <fieldset disabled={!availability}>
    <legend>Формулировки и ответы</legend>
    {prompts.map((p,i)=><div key={i}><label>Вопрос №{i+1}<input required maxLength={180} value={p} onChange={e=>setPrompts(prompts.map((v,j)=>j===i?e.target.value:v))}/></label>
     <label>Допустимые ответы к вопросу №{i+1} (по одному на строку)<textarea required maxLength={2450} rows={3} value={answerText[i]} onChange={e=>setAnswers(answerText.map((v,j)=>j===i?e.target.value:v))}/></label></div>)}
    <label>Премия за раскрытие дела (капитал)<input type="number" required min={1} max={1000} step={1} value={capital} onChange={e=>setCapital(e.target.value)}/></label>
   </fieldset>
   <button className="primary" disabled={!availability||!valid}>{busy?"Сохраняем…":"Сохранить финальное досье"}</button>
  </form>
  {message&&<p role="status">{message}</p>}
 </details>;
}
