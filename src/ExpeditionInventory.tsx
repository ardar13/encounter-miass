import {useState} from "react";
import {useMutation} from "convex/react";
import {anyApi} from "convex/server";

type Item={key:string,title:string,setKey:string,setTitle:string,number:number};
type SetInfo={setKey:string,setTitle:string,itemKeys:string[],itemTitles?:string[],complete:boolean};
export type ExpeditionInventoryData={
 capacity:number;used:number;open:boolean;eligible:Item[];carried:Item[];sets:SetInfo[];
 sales:{key:string,title:string,capital:number,at:number}[];
};

export default function ExpeditionInventory({teamToken,data,point}:{teamToken:string,data:ExpeditionInventoryData,point?:number}){
 const take=useMutation(anyApi.expedition.takeItem),sell=useMutation(anyApi.expedition.sellItem),sellSet=useMutation(anyApi.expedition.sellSet);
 const [busy,lock]=useState(false),[message,notify]=useState("");
 const full=data.used>=data.capacity,carried=new Map(data.carried.map(item=>[item.key,item.title])),eligible=new Map(data.eligible.map(item=>[item.key,item.title]));
 async function act(run:()=>Promise<unknown>,done:string){
  if(busy||!data.open)return;
  lock(true);notify("");
  try{await run();notify(done);}
  catch(e){const raw=e instanceof Error?e.message:"";const clean=/Мест нет|Инвентарь заполнен|Недостаточно места/i.test(raw)?"Нет свободных мест. Сдайте предмет или комплект.":/02:00|закрыт|время игры|период/i.test(raw)?"Выдача и сдача предметов уже закрыты.":"Операция не выполнена. Проверьте текущее состояние предмета и GPS.";notify(clean);}
  finally{lock(false);}
 }
 const takeButton=(item:Item)=><button type="button" className="primary" disabled={busy||full||!data.open} onClick={()=>void act(()=>take({teamToken,key:item.key}),"Предмет добавлен.")}>Забрать</button>;
 const space=<p>Занято <b>{data.used} из {data.capacity}</b> мест. {full?"Нет свободных мест. Зачёт точек и основная награда сохраняются.":""}</p>;
 if(point!==undefined){
  const items=data.eligible.filter(item=>item.number===point);
  if(!items.length)return null;
  return <div className="notice" aria-label="Предмет на зачтённой точке">{space}{items.map(item=><p key={item.key}><strong>{item.title}</strong> · {item.setTitle} {takeButton(item)}</p>)}<p>Если вам положено +1 влияние за первый зачёт, оно начислится только при получении предмета.</p>{!data.open&&<p>Забрать предмет можно до 02:00.</p>}{message&&<p role="status">{message}</p>}</div>;
 }
 return <section className="panel content" aria-label="Предметы экспедиции">
  <div className="eyebrow">ИНВЕНТАРЬ</div><h2>Предметы экспедиции</h2>{space}
  <p>Зачёт точки и обычная награда не зависят от того, забрали ли вы предмет. Если ваша команда была первой на словесной точке с предметом, +1 влияние начислится при получении предмета. Забрать или сдать предмет можно до 02:00.</p>
  {!data.open&&<p>Приём и выдача предметов закрыты.</p>}
  {message&&<p role="status">{message}</p>}
  <h3>Ожидают выдачи</h3>
  {data.eligible.length?data.eligible.map(item=><div className="rank" key={item.key}><span><b>{item.title}</b><br/><small>{item.setTitle} · точка №{item.number}</small></span>{takeButton(item)}</div>):<p>Нет ожидающих предметов.</p>}
  <h3>Сдача в банк</h3>
  <p>Один предмет: +3 капитала. Полный набор из трёх нужных предметов: +15 капитала вместо их отдельной продажи.</p>
  {data.carried.length?data.carried.map(item=><div className="rank" key={item.key}><span><b>{item.title}</b><br/><small>{item.setTitle}</small></span><button type="button" disabled={busy||!data.open} onClick={()=>void act(()=>sell({teamToken,key:item.key}),"Предмет сдан: +3 капитала.")}>Сдать за 3</button></div>):<p>В сумке пока пусто.</p>}
  <h3>Комплекты</h3>
  {data.sets.map(group=><div className="rank" key={group.setKey}><span><b>{group.setTitle}</b><br/><small>{group.itemKeys.filter(id=>carried.has(id)).length} из {group.itemKeys.length} в сумке</small><ul>{group.itemKeys.map((id,i)=><li key={id}>{group.itemTitles?.[i]??carried.get(id)??eligible.get(id)??"Предмет "+(i+1)} · {carried.has(id)?"в сумке":eligible.has(id)?"ожидает выдачи":"нет в сумке"}</li>)}</ul></span><button type="button" disabled={busy||!data.open||!group.complete} onClick={()=>void act(()=>sellSet({teamToken,setKey:group.setKey}),"Комплект сдан: +15 капитала.")}>Сдать комплект за 15</button></div>)}
  {data.sales.length>0&&<><h3>Сдано</h3><ul>{data.sales.map((sale,i)=><li key={sale.key+":"+sale.at+":"+i}>{sale.title} · +{sale.capital} капитала</li>)}</ul></>}
 </section>;
}
