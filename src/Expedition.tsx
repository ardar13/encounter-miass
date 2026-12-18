import {useState} from "react";
import {useMutation,useQuery} from "convex/react";
import {anyApi} from "convex/server";
const api=anyApi.expedition;
const message=(e:unknown)=>e instanceof Error?(e.message.match(/Uncaught Error: ([^\n]+)/)?.[1]??"Операция недоступна. Проверьте подключение."):"Операция недоступна.";

export function FirstPart({teamToken}:{teamToken:string}){
 const s=useQuery(api.bonusStatus,{teamToken});
 const scout=useMutation(api.scout);
 const [chosen,setChosen]=useState(""),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 if(!s)return null;
 const chosenNumber=s.points.find((x:any)=>x.id===chosen)?.number;
 return <section className="panel content"><h2>Бонусы первой части</h2><p>Осталось: <strong>{s.remaining}</strong>. Один бонус раскрывает тип, награду и сюжетность любой закрытой точки. Это не заменяет полевой ответ.</p>
 {s.open&&s.remaining>0&&<><label>Номер точки<select value={chosen} onChange={e=>{setChosen(e.target.value);setConfirm(false);}}><option value="">Выберите точку</option>{s.points.map((x:any)=><option value={x.id} key={x.id}>Точка №{x.number}</option>)}</select></label>
 {!confirm?<button disabled={!chosenNumber} onClick={()=>setConfirm(true)}>Разведать точку</button>:<><p>Потратить 1 бонус на точку №{chosenNumber}?</p><button disabled={busy||!chosenNumber} onClick={async()=>{
 setBusy(true);try{const r=await scout({teamToken,objectId:chosen});setNotice(r.already?"Точка уже разведана, бонус не списан.":"Точка №"+chosenNumber+" разведана. Осталось бонусов: "+r.remaining+".");setChosen("");setConfirm(false);}catch(e){setNotice(message(e));}finally{setBusy(false);}
 }}>Подтвердить</button><button onClick={()=>setConfirm(false)}>Отмена</button></>}</>}
 {notice&&<p role="status">{notice}</p>}</section>;
}

export function WordDossier({teamToken}:{teamToken:string}){
 const s=useQuery(api.dossierStatus,{teamToken});
 const submit=useMutation(api.solve);
 const [answer,setAnswer]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 if(!s)return null;
 return <section className="panel content"><h2>Досье: сюжетные слова</h2><p>Найдено {s.fragments.length} из 20. Соберите фразу, читая слова по номеру точки.</p>
 <ol>{s.fragments.map((x:any)=><li key={x.number}>№{x.number}: <strong>{x.word}</strong></li>)}</ol>
 <p>{s.prompt}</p>
 {s.solved?<p>Досье раскрыто: +30 капитала.</p>:s.open?<form onSubmit={async e=>{
 e.preventDefault();if(busy)return;setBusy(true);
 try{const r=await submit({teamToken,answer});setNotice(r.solved?"Досье раскрыто: +30 капитала.":"Ответ не подошёл. Повторите через минуту.");}catch(e){setNotice(message(e));}finally{setBusy(false);}
 }}><label>Одно слово<input value={answer} maxLength={60} onChange={e=>setAnswer(e.target.value)}/></label><button disabled={busy||s.fragments.length<20||!answer.trim()}>Проверить ответ</button></form>:<p>Приём ответов закрыт.</p>}
 {notice&&<p role="status">{notice}</p>}</section>;
}

export function ExpeditionSetup({adminToken,gameStatus}:{adminToken:string,gameStatus:string|null}){
 const cfg=useMutation(api.configure),importPoints=useMutation(api.importPoints);
 const [json,setJson]=useState(""),[messageText,setMessage]=useState(""),[busy,setBusy]=useState(false);
 if(gameStatus!=="setup")return null;
 return <details><summary>Настройка 60 точек и нового досье</summary>
 <p>Вставьте закрытый файл конфигурации с проверенными координатами (60 строк) либо с ID уже загруженных точек. Не пересылайте его игрокам. Настройка не публикуется до запуска.</p>
 <textarea rows={7} aria-label="JSON конфигурации" value={json} onChange={e=>setJson(e.target.value)}/>
 <button disabled={busy||!json.trim()} onClick={async()=>{setBusy(true);try{
 const {prompt,answer,points,rows}=JSON.parse(json);if(rows)await importPoints({prompt,answer,rows,adminToken});else await cfg({prompt,answer,points,adminToken});setJson("");setMessage("Настройки сохранены.");
 }catch(e){setMessage(e instanceof SyntaxError?"Некорректный JSON.":message(e));}finally{setBusy(false);}}}>Проверить и сохранить</button>
 <p role="status">{messageText}</p></details>;
}
