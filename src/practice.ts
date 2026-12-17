import catalog from "./catalog.json";
import captainAnswers from "./organizer-key.json";
import {useSyncExternalStore} from "react";
import {getFunctionName} from "convex/server";

export const rehearsal=typeof window!=="undefined"&&window.location.pathname.replace(/\/$/,"")==="/rehearsal";
export const captains=typeof window!=="undefined"&&window.location.pathname.replace(/\/$/,"")==="/captains-343";
export const practice=captains||rehearsal||(typeof window!=="undefined"&&window.location.pathname.replace(/\/$/,"")==="/practice");
export const opening=Date.parse("2026-12-19T21:00:00+05:00"), finish=opening+3600000;
export function phase(now:number){return now<opening?"wait":now<finish?"train":"play";}
const vault=new Map<string,string>();
export const localOnly={
 readStoredValue:(k:string)=>vault.get(k)??null,
 writeStoredValue:(k:string,v:string)=>{vault.set(k,v);return true;},
 removeStoredValue:(k:string)=>vault.delete(k),
 isPersistentStorageAvailable:()=>true,
 getPendingOperation:async(_scope:string,_value:string)=>({key:crypto.randomUUID(),createdAt:Date.now(),fingerprintHash:""}),
 clearPendingOperation:(_scope:string,_key:string)=>{}
};
const names:Record<string,string>={CAPITAL:"Капитал",INFLUENCE:"Влияние",PASS:"Пропуск"};
export function training(isCaptains=false){
 let plans:any[]=[];
 const team="Учебный экипаж", rival="Контора «Рога»";
 const funds:Record<string,number>={CAPITAL:100,INFLUENCE:5,PASS:1};
 const journal:any[]=[],bag:any[]=[],claimed:string[]=[],history:any[]=[],orders:any[]=[],outgoing:any[]=[];
 const incoming:any[]=[{_id:"offer",expiresAt:Date.now()+3600000,offeredResources:[{resourceCode:"PASS",amount:1}],requestedResources:[{resourceCode:"CAPITAL",amount:5}]}];
 const lots:any[]=[{id:"sample",sellerName:rival,lotResourceCode:"PASS",lotAmount:2,bidResourceCode:"CAPITAL",startingBid:5,minIncrement:1,status:"open",highestBidAmount:null,recentBids:[],endsAt:Date.now()+300000}];
 const objects:any[]=isCaptains?catalog.map(p=>({...p,_id:p.code,claimEnabled:true,claimedByYou:false})):["КАССА","ОПИСЬ","КРЕСЛО","ПЕЧАТЬ"].map((code,i)=>({_id:String(i),code,kind:["cache","archive","rare","complex"][i],x:[19,45,73,55][i],y:[58,27,42,76][i],unique:i===2,points:5,status:"available",claimEnabled:true,claimedByYou:false}));
 let player="",seq=0;
 const opened=new Set<string>();
 const takenItems=new Set<string>();
 const itemsByPoint=new Map([1,2,3,4,5,6,7,9].map((n,i)=>["LAB343-"+String(n).padStart(2,"0"),{
  id:"TRAIN-ITEM-"+(i+1),title:["Квитанция","Печать","Бирка","Блокнот","Фотография","Карта","Жетон","Выписка"][i],weight:1,
  set:i<3,
 }]));
 const alreadyByRival=new Set([4,14,24,30].map(n=>"LAB343-"+n.toString().padStart(2,"0")));
 const firstBonuses=new Set<string>();
 const awaitsFirstBonus=new Set<string>();
 function creditFirst(id:string){
   if(firstBonuses.has(id))return;
   firstBonuses.add(id);awaitsFirstBonus.delete(id);
   pay("INFLUENCE",1,"Первая команда на общей точке "+id);
 }
 const kitSold={value:false};
 const critical=[2,11,19,27];
 const numberId=(n:number)=>"LAB343-"+String(n).padStart(2,"0");
 const summary=(id:string)=>{const o=objects.find(o=>o._id===id);const item=itemsByPoint.get(id);
   return o?{kind:o.kind,reward:o.reward,unique:o.unique,item: item?{...item,taken:takenItems.has(item.id)}:null}:{};};
 const clues=["АРХИВ","ХРАНИТ","СИНЮЮ","ПАПКУ"];
 let bonus=3, rewardPaid=false;
 const storeTitle=isCaptains?"Пропуск за капитал":"Входной билет";
 const shop=[
   {id:"ticket",title:storeTitle,description:isCaptains?"Потратьте 4 капитала и получите 1 пропуск.":"Один пропуск для торговли",
     priceCode:"CAPITAL",priceAmount:4,priceName:"капитала",rewardCode:"PASS",rewardAmount:1,rewardName:"пропуск",limit:3},
   ...(isCaptains?[
     {id:"influence-pass",title:"Рекомендация",description:"Даёт 1 пропуск за 2 влияния. До 3 покупок на команду.",
       priceCode:"INFLUENCE",priceAmount:2,priceName:"влияния",rewardCode:"PASS",rewardAmount:1,rewardName:"пропуск",limit:3},
     {id:"redeem-passes",title:"Сдать 3 пропуска за 10 капитала",description:"До 2 обменов на команду.",
       priceCode:"PASS",priceAmount:3,priceName:"пропуска",rewardCode:"CAPITAL",rewardAmount:10,rewardName:"капитала",limit:2},
   ]:[]),
 ];
 const storeReceipts=new Map<string,{catalogItemId:string;rewardAmount:number}>();
 const purchaseCount=(id:string)=>orders.filter(row=>row.catalogItemId===id).length;
 const words=()=>[...claimed].sort().map(id=>{
   const n=Number(id.slice(-2));
   return {id,n,...summary(id),firstBonus:firstBonuses.has(id),awaitsFirstBonus:awaitsFirstBonus.has(id),word:clues[critical.indexOf(n)]??["ОПИСЬ","КВИТАНЦИЯ","ПЕЧАТЬ","БИЛЕТ"][n%4],part:critical.includes(n)};
 });
 function check(c:string,n:number){if(!Object.hasOwn(names,c)||!Number.isSafeInteger(n)||n<=0)throw Error("Проверьте ресурс и количество");}
 function pay(c:string,n:number,reason:string){
   check(c,Math.abs(n));if(funds[c]+n<0)throw Error("Недостаточно средств");
   funds[c]+=n;journal.unshift({id:++seq,direction:n>0?"in":"out",reason,amount:Math.abs(n),resourceCode:c,createdAt:Date.now()});
 }
 function close(){
   for(const l of lots)if(l.status==="open"&&l.endsAt<=Date.now()){
     if(l.isSeller||l.myLeadingBid)pay(l.lotResourceCode,l.lotAmount,l.isSeller?"Возврат лота":"Выигрыш");
     l.status=l.myLeadingBid?"sold":"no_bids";
   }
 }
 function read(key:string):any{
   const resources=Object.entries(funds).map(([code,amount])=>({name:names[code],code,amount,unit:"ед."}));
   switch(key){
     case "teamPlans":return plans;
     case "listMapObjects":return !isCaptains?objects:objects.map(o=>({
       _id:o._id,code:o.code,title:"Точка "+o.code.slice(-2),x:o.x,y:o.y,
       field:{latitude:o.field.latitude,longitude:o.field.longitude},kind:"cache",status:o.status,
       claimEnabled:true,claimedByYou:o.claimedByYou,unique:false
     }));
     case "captainTraining":return {bonus,words:words(),rewardPaid,kitSold:kitSold.value,kitNames:[...itemsByPoint.values()].filter(item=>item.set).map(item=>item.title),opened:[...opened].map(id=>({id,...summary(id),task:objects.find(o=>o._id===id)?.field.task}))};
     case "mapDiagnostics":return {authorized:true,inventoryLimit:isCaptains?6:12,claimed,history,gameStatus:"live",endsAt:(rehearsal||isCaptains)?Date.now()+3600000:finish,serverNow:Date.now()};
     case "myInventory":return [...bag];
     case "captureStats":return [{name:team,_id:"team",capturePoints:claimed.reduce((sum,id)=>sum+(objects.find(o=>o._id===id)?.points??0),0)},{name:rival,_id:"rival",capturePoints:10}].sort((a,b)=>b.capturePoints-a.capturePoints);
     case "myEconomy":return {resources,tradeableResources:resources,ledger:journal,bonusKeys:claimed.includes("1")?[{title:"Архив",code:"ДЕМО",description:"Открывает учебную опись"}]:[]};
     case "bankOverview":return {rates:[{version:1,fromResource:"CAPITAL",toResource:"INFLUENCE",rateNumerator:1,rateDenominator:2}]};
     case "listTradeTargets":return [{teamId:"rival",name:rival}];
     case "listMyTradeOffers":return {incoming,outgoing};
     case "listStoreCatalog":return shop.map(item=>{
       const count=purchaseCount(item.id);
       return {id:item.id,title:item.title,description:item.description,price:{amount:item.priceAmount,name:item.priceName},
         reward:{amount:item.rewardAmount,name:item.rewardName},remaining:item.limit-count,purchasedByTeam:count,
         actionLabel:item.id==="redeem-passes"?"Обменять":undefined,
         available:count<item.limit&&(!isCaptains||funds[item.priceCode]>=item.priceAmount)};
     });
     case "listMyStorePurchases":return orders;
     case "listAuctions":return lots;
     case "myProfile":return player?{teamName:team,displayName:player}:null;
     case "myLocationStatus":return {sharing:false};
     default:throw Error("Неизвестный учебный экран "+key);
   }
 }
 function act(key:string,a:any):any{
   const now=Date.now();close();
   switch(key){
    case "setDestination":plans=a.objectId?[{objectId:a.objectId,mode:a.mode,name:player,until:Date.now()+900000}]:[];return;
    case "registerPlayer":player=a.displayName;return {...a,teamName:team};
    case "revokeMySession":player="";break;
    case "claimObject":{
      const o=objects.find(o=>o._id===a.objectId);
      if(!o||a.fieldCode.trim().toUpperCase()!==(isCaptains?captainAnswers.find(k=>k.point===o.code)?.answer:o.code))throw Error(isCaptains?"Код не подходит. Проверьте ввод":"Введите название выбранной метки, например КАССА");
      if(isCaptains){
        if(claimed.includes(o._id))return {duplicate:true,capturePoints:0,items:0};
        if(o.unique&&alreadyByRival.has(o._id))throw Error("Код верный, но одноразовая точка уже взята. Награда не начислена");
        claimed.push(o._id);o.claimedByYou=true;
        pay(o.reward.resourceCode,o.reward.amount,"Учебная точка "+o.code);
        if(!o.unique&&!alreadyByRival.has(o._id)){
          if(itemsByPoint.has(o._id))awaitsFirstBonus.add(o._id);else creditFirst(o._id);
        }
        return {items:0,capturePoints:0};
      }
      if(claimed.includes(o._id))return {duplicate:true,capturePoints:5,items:1};
      claimed.push(o._id);o.claimedByYou=true;
      bag.push({id:o._id,lootId:o._id,title:o.code,description:"Материал учебного дела",category:"document",weight:1,documentContent:["В кассе недостача 20 рублей.","В описи указан лот 18.","Кресло выдано по билету 81.","Кассир перепутал цифры на печати."][Number(o._id)]});
      pay("CAPITAL",10,"Точка "+o.code);return {items:1,capturePoints:5};
    }
    case "takeCaptainItem":{
      const item=itemsByPoint.get(a.objectId);
      if(!isCaptains||!item||!claimed.includes(a.objectId))throw Error("Сначала возьмите точку с предметом");
      if(takenItems.has(item.id))return {duplicate:true};
      if(bag.length>=6)throw Error("Инвентарь заполнен (6/6). Освободите место и вернитесь к карточке.");
      bag.push({...item,lootId:item.id,category:"evidence",description:item.set?"Входит в учебный комплект":"Обычный учебный предмет"});
      takenItems.add(item.id);const firstBonus=awaitsFirstBonus.has(a.objectId);if(firstBonus)creditFirst(a.objectId);return {ok:true,firstBonus};
    }
    case "sellCaptainItem":{
      const i=bag.findIndex(item=>item.id===a.id);
      if(!isCaptains||i<0)throw Error("Этого предмета нет в инвентаре");
      bag.splice(i,1);pay("CAPITAL",3,"Продажа учебного предмета");return {ok:true};
    }
    case "sellCaptainKit":{
      if(!isCaptains||kitSold.value)return {duplicate:true};
      const ids=[...itemsByPoint.values()].filter(item=>item.set).map(item=>item.id);
      if(!ids.every(id=>bag.some(item=>item.id===id)))throw Error("Нужны все три разных предмета учебного комплекта");
      for(const id of ids)bag.splice(bag.findIndex(item=>item.id===id),1);
      kitSold.value=true;pay("CAPITAL",15,"Продажа учебного комплекта");return {ok:true};
    }
    case "openCaptainPoint":{
      if(!isCaptains || !objects.some(o=>o._id===a.objectId))throw Error("Учебная точка недоступна");
      if(opened.has(a.objectId)||claimed.includes(a.objectId))return {duplicate:true};
      if(bonus<=0)throw Error("Учебные бонусы закончились");
      opened.add(a.objectId);bonus--;return {ok:true};
    }
    case "solveCaptainDossier":{
      if(!isCaptains)throw Error("Только в капитанской песочнице");
      if(rewardPaid)return {duplicate:true};
      if(!critical.every(n=>claimed.includes(numberId(n))))throw Error("Сначала найдите все четыре сюжетных слова");
      if(typeof a.answer!=="string"||a.answer.trim().toUpperCase()!=="СИНЯЯ")throw Error("Ответ не принят. Прочитайте четыре сюжетных слова по номерам.");
      pay("CAPITAL",30,"Учебное досье");rewardPaid=true;return {ok:true};
    }
    case "submitEvidence":history.unshift({id:++seq,claim:a.claim,at:now,count:a.evidenceLootIds.length});break;
    case "exchangeAtBank":if(a.amountIn%2)throw Error("Для курса 1/2 введите чётную сумму");pay("CAPITAL",-a.amountIn,"Банк");pay("INFLUENCE",a.amountIn/2,"Банк");return {amountOut:a.amountIn/2};
    case "purchaseStoreItem":{
      const item=shop.find(row=>row.id===(a.catalogItemId??(!isCaptains?"ticket":undefined)));
      if(!item)throw Error("Товар не найден");
      const key=typeof a.idempotencyKey==="string"&&a.idempotencyKey?a.idempotencyKey:null;
      const receipt=key?storeReceipts.get(key):undefined;
      if(receipt){
        if(receipt.catalogItemId!==item.id)throw Error("Этот запрос относится к другому товару");
        return {rewardAmount:receipt.rewardAmount,duplicate:true};
      }
      if(purchaseCount(item.id)>=item.limit)throw Error("Лимит этой операции исчерпан");
      pay(item.priceCode,-item.priceAmount,item.title);
      pay(item.rewardCode,item.rewardAmount,item.title);
      orders.unshift({id:++seq,catalogItemId:item.id,title:item.title,purchasedAt:now,priceAmount:item.priceAmount,
        priceResourceCode:item.priceCode,rewardAmount:item.rewardAmount,rewardResourceCode:item.rewardCode});
      if(key)storeReceipts.set(key,{catalogItemId:item.id,rewardAmount:item.rewardAmount});
      return {rewardAmount:item.rewardAmount};
    }
    case "respondToTradeOffer":if(!incoming.length)throw Error("Предложение уже обработано");if(a.decision==="accept"){pay("CAPITAL",-5,"Обмен");pay("PASS",1,"Обмен");}incoming.pop();break;
    case "createTradeOffer":{
      const give=a.offeredResources[0],want=a.requestedResources[0];check(give.resourceCode,give.amount);check(want.resourceCode,want.amount);
      pay(give.resourceCode,-give.amount,"Резерв сделки");outgoing.push({...a,_id:++seq,status:"pending"});break;
    }
    case "cancelTradeOffer":{
      const row=outgoing.find(r=>r._id===a.offerId);if(!row||row.status!=="pending")throw Error("Предложение закрыто");
      const give=row.offeredResources[0];pay(give.resourceCode,give.amount,"Снятие резерва");row.status="cancelled";break;
    }
    case "createAuction":check(a.lotResourceCode,a.lotAmount);pay(a.lotResourceCode,-a.lotAmount,"Выставление лота");lots.push({...a,id:++seq,isSeller:true,sellerName:team,status:"open",highestBidAmount:null,recentBids:[]});break;
    case "cancelAuction":case "placeAuctionBid":{
      const l=lots.find(l=>l.id===a.auctionId);if(!l||l.status!=="open")throw Error("Торги закрыты");
      if(key==="cancelAuction"){if(!l.isSeller)throw Error("Чужой лот");pay(l.lotResourceCode,l.lotAmount,"Возврат");l.status="cancelled";break;}
      if(l.isSeller||a.amount<(l.highestBidAmount===null?l.startingBid:l.highestBidAmount+l.minIncrement))throw Error("Увеличьте ставку");
      pay("CAPITAL",-a.amount+(l.highestBidAmount??0),"Ставка");l.highestBidAmount=a.amount;l.highestBidderName=team;l.myLeadingBid=true;
      l.recentBids.unshift({id:++seq,bidderName:team,amount:a.amount,createdAt:now,status:"leading"});l.myBidCount=l.recentBids.length;break;
    }
    default:throw Error("Действие недоступно в обучении");
   }
   return {ok:true};
 }
 return {read,act,close};
}
const demo=training(captains);
const listeners=new Set<()=>void>();let version=0;
function refresh(){version++;listeners.forEach(f=>f());}
function subscribe(f:()=>void){listeners.add(f);return ()=>{listeners.delete(f);};}
const name=(ref:any)=>getFunctionName(ref).split(":").pop()!;
export function usePracticeQuery(ref:any,args:any){useSyncExternalStore(subscribe,()=>version);return args==="skip"?undefined:demo.read(name(ref));}
export function usePracticeMutation(ref:any){return async(a:any)=>{const res=demo.act(name(ref),a);refresh();return res;};}
export function tickDemo(){demo.close();refresh();}
