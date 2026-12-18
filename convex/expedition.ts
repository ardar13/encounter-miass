import {query,mutation} from "./_generated/server";
import {v} from "convex/values";
import {requireAdmin} from "./admin";
import {requireTeam} from "./players";
import {enforceGps} from "./admission";
export const clean=(x:string)=>x.normalize("NFKC").trim().toUpperCase().replace(/Ё/g,"Е");
const hash=async(x:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(x))),b=>b.toString(16).padStart(2,"0")).join("");
const live=(g:any,now:number)=>g?.status==="live"&&now>=g.startsAt&&now<g.endsAt;
export async function expeditionRule(ctx:any,gameId:any){return ctx.db.query("expeditionRules").withIndex("by_game",(q:any)=>q.eq("gameId",gameId)).unique();}
const scouts=(ctx:any,gameId:any,teamId:any)=>ctx.db.query("expeditionScouts").withIndex("by_team",(q:any)=>q.eq("gameId",gameId).eq("teamId",teamId)).collect();
const claims=(ctx:any,teamId:any)=>ctx.db.query("teamClaims").withIndex("by_team_object",(q:any)=>q.eq("teamId",teamId)).collect();

// Convex orders equal server timestamps by creation order on this index. The index
// read participates in the same mutation as the first claim, preventing two winners.
export async function firstExpeditionClaim(ctx:any,game:any,objectId:any){
 return ctx.db.query("teamClaims").withIndex("by_object",(q:any)=>q.eq("objectId",objectId))
  .filter((q:any)=>q.and(q.gte(q.field("claimedAt"),game.startsAt),q.lt(q.field("claimedAt"),game.endsAt))).first();
}
export async function creditFirstWord(ctx:any,game:any,teamId:any,point:any,now:number){
 const key="first-word:"+game._id+":"+point.id;
 if(await ctx.db.query("economyLedger").withIndex("by_idempotency",(q:any)=>q.eq("idempotencyKey",key)).first())return;
 const res=await ctx.db.query("resourceTypes").withIndex("by_code",(q:any)=>q.eq("code","INFLUENCE")).unique();
 if(!res?.active)return; // Existing legacy practice configs may omit influence.
 const row=await ctx.db.query("teamBalances").withIndex("by_team_resource",(q:any)=>q.eq("teamId",teamId).eq("resourceCode","INFLUENCE")).unique();
 const before=row?.amount??0;
 if(!Number.isSafeInteger(before)||before<0||!Number.isSafeInteger(before+1))throw Error("Ошибка баланса");
 if(row)await ctx.db.patch(row._id,{amount:before+1,updatedAt:now});
 else await ctx.db.insert("teamBalances",{teamId,resourceCode:"INFLUENCE",amount:1,updatedAt:now});
 await ctx.db.insert("economyLedger",{kind:"reward",resourceCode:"INFLUENCE",amount:1,toTeamId:teamId,actor:"field",reason:"Первая отметка словесной точки №"+point.number,idempotencyKey:key,createdAt:now});
}

const itemValidator=v.object({key:v.string(),title:v.string(),setKey:v.string(),setTitle:v.string()});
type ItemInput={key:string,title:string,setKey:string,setTitle:string};
function validateItems(points:{type:string;isStory:boolean;item?:ItemInput}[]){
 const rows=points.filter(p=>p.item);
 if(!rows.length)return; // Existing technical fixtures may omit items.
 const entries=rows.map(r=>r.item!);
 const groups=new Map<string,ItemInput[]>();
 for(const e of entries){
  if(!/^[a-z][a-z0-9_-]{1,39}$/.test(e.key)||!/^[a-z][a-z0-9_-]{1,39}$/.test(e.setKey)||!e.title.trim()||e.title.length>80||!e.setTitle.trim()||e.setTitle.length>60)
   throw Error("Проверьте ключи и названия предметов");
  groups.set(e.setKey,[...(groups.get(e.setKey)??[]),e]);
 }
 if(rows.length!==12||new Set(entries.map(e=>e.key)).size!==12||rows.some(p=>p.isStory)||rows.filter(p=>p.type==="word").length!==8||groups.size!==4
   ||[...groups.values()].some(xs=>xs.length!==3||new Set(xs.map(x=>x.setTitle)).size!==1||rows.filter(r=>r.item!.setKey===xs[0].setKey&&r.type==="puzzle").length!==1))
  throw Error("Нужны 12 разных предметов: 8 обычных слов, 4 головоломки, четыре набора по 3 без сюжетных точек");
}

export const configure=mutation({
 args:{adminToken:v.string(),prompt:v.string(),answer:v.string(),points:v.array(v.object({id:v.id("mapObjects"),number:v.number(),type:v.union(v.literal("word"),v.literal("puzzle")),fragment:v.optional(v.string()),item:v.optional(itemValidator)}))},
 handler:async(ctx,a)=>{
  await requireAdmin(ctx,a.adminToken);
  const g=await ctx.db.query("gameConfig").unique();
  if(!g||g.status!=="setup")throw Error("Настройте до запуска");
  const points=[...a.points].sort((a,b)=>a.number-b.number);
  if(points.length!==60||new Set(points.map(p=>p.id)).size!==60||points.some((p,i)=>p.number!==i+1)||points.filter(p=>p.type==="word").length!==48||points.filter(p=>p.fragment).length!==20||points.some(p=>p.fragment&&p.type!=="word"))throw Error("Нужны номера 1–60, 48 слов, 12 ребусов, 20 сюжетных слов");
  validateItems(points.map(p=>({type:p.type,isStory:Boolean(p.fragment),item:p.item})));
  const answer=clean(a.answer);
  if(!/^[А-Я]{2,60}$/u.test(answer)||a.prompt.trim().length<5||a.prompt.length>240)throw Error("Укажите вопрос и одно слово-ответ");
  for(const p of points){
   const o=await ctx.db.get(p.id);
   if(!o?.field||!o.fieldCodeHash||o.status!=="available")throw Error("Проверьте координаты, состояние и полевые ответы");
   if(p.fragment){const word=p.fragment.normalize("NFKC").trim();if(o.unique||!/^[А-Яа-яЁё]{1,60}$/u.test(word)||await hash(clean(word))!==o.fieldCodeHash)throw Error("Сюжетное слово должно совпадать с полевым ответом");p.fragment=word;}
  }
  const old=await expeditionRule(ctx,g._id);
  const value={gameId:g._id,prompt:a.prompt.trim(),answerHash:await hash(answer),points};
  if(old)await ctx.db.patch(old._id,value);else await ctx.db.insert("expeditionRules",value);
  return {ok:true};
 }
});
async function state(ctx:any,t:string){
 const team=await requireTeam(ctx,t),game=await ctx.db.query("gameConfig").unique(),rule=game?await expeditionRule(ctx,game._id):null;
 if(!rule)return null;
 const revealed=await scouts(ctx,game._id,team._id),own=(await claims(ctx,team._id)).filter((c:any)=>c.claimedAt>=game.startsAt&&c.claimedAt<game.endsAt);
 const owned=await ctx.db.query("teamBonusKeys").withIndex("by_team",(q:any)=>q.eq("teamId",team._id)).collect();
 const available=(await Promise.all(owned.filter((o:any)=>!revealed.some((r:any)=>r.bonusKeyId===o.bonusKeyId)).map((o:any)=>ctx.db.get(o.bonusKeyId)))).filter((k:any)=>k?.active&&/^KEY-0[1-7]$/.test(k.code));
 return {team,game,rule,revealed,own,available};
}
export const bonusStatus=query({args:{teamToken:v.string()},handler:async(ctx,a)=>{
 const s=await state(ctx,a.teamToken);if(!s)return null;
 return {remaining:s.available.length,open:live(s.game,Date.now()),points:s.rule.points.filter((p:any)=>!s.revealed.some((r:any)=>r.objectId===p.id)&&!s.own.some((r:any)=>r.objectId===p.id)).map((p:any)=>({id:p.id as string,number:p.number as number}))};
}});
export const scout=mutation({args:{teamToken:v.string(),objectId:v.id("mapObjects")},handler:async(ctx,a)=>{
 await enforceGps(ctx,a.teamToken);
 const s=await state(ctx,a.teamToken);
 if(!s||!live(s.game,Date.now()))throw Error("Разведка закрыта");
 if(!s.rule.points.some((p:any)=>p.id===a.objectId)||s.own.some((p:any)=>p.objectId===a.objectId))throw Error("Выберите невзятую точку");
 if(s.revealed.some((p:any)=>p.objectId===a.objectId))return {remaining:s.available.length,already:true};
 if(!s.available.length)throw Error("Не осталось бонусов первой части");
 await ctx.db.insert("expeditionScouts",{gameId:s.game._id,teamId:s.team._id,objectId:a.objectId,bonusKeyId:s.available[0]._id});
 return {remaining:s.available.length-1,already:false};
}});
export async function expeditionMap(ctx:any,team:any,game:any,rule:any,objects:any[],enabled:boolean){
 if(game.status==="setup"||Date.now()<game.startsAt)return [];
 const revealed=await scouts(ctx,game._id,team._id);
 const owned=(await claims(ctx,team._id)).filter((c:any)=>c.claimedAt>=game.startsAt&&c.claimedAt<game.endsAt);
 const map=new Map(objects.map(o=>[o._id,o]));
 return rule.points.flatMap((p:any)=>{
  const o=map.get(p.id);if(!o?.field)return [];
  const taken=owned.some((c:any)=>c.objectId===p.id),scouted=revealed.some((r:any)=>r.objectId===p.id);
  return [{_id:o._id,code:String(p.number).padStart(2,"0"),number:p.number,expedition:true,scouted,
   x:o.x,y:o.y,field:{latitude:o.field.latitude,longitude:o.field.longitude},claimEnabled:enabled&&!taken,
   claimedByYou:taken,status:taken?"taken":"available",...(taken||scouted?{type:p.type,reward:o.reward,story:Boolean(p.fragment),...(p.item?{item:{title:p.item.title,setTitle:p.item.setTitle}}:{})}:{})}];
 });
}
export const dossierStatus=query({args:{teamToken:v.string()},handler:async(ctx,a)=>{
 const s=await state(ctx,a.teamToken);if(!s)return null;
 const fragments=s.rule.points.filter((p:any)=>p.fragment&&s.own.some((r:any)=>r.objectId===p.id)).map((p:any)=>({number:p.number as number,word:p.fragment as string}));
 const attempt=await ctx.db.query("dossierAttempts").withIndex("by_game_team",q=>q.eq("gameId",s.game._id).eq("teamId",s.team._id)).unique();
 return {prompt:s.rule.prompt as string,fragments,solved:Boolean(attempt?.solved),open:live(s.game,Date.now())};
}});
export const solve=mutation({args:{teamToken:v.string(),answer:v.string()},handler:async(ctx,a)=>{
 await enforceGps(ctx,a.teamToken);
 const s=await state(ctx,a.teamToken),now=Date.now();
 if(!s||!live(s.game,now))throw Error("Приём досье завершён");
 const attempt=await ctx.db.query("dossierAttempts").withIndex("by_game_team",q=>q.eq("gameId",s.game._id).eq("teamId",s.team._id)).unique();
 if(attempt?.solved)return {solved:true,already:true};
 if(s.rule.points.some((p:any)=>p.fragment&&!s.own.some((r:any)=>r.objectId===p.id)))throw Error("Соберите все сюжетные слова");
 if(attempt&&now-attempt.attemptedAt<60_000)throw Error("Повторите через минуту");
 const answer=clean(a.answer);
 if(!/^[А-Я]{2,60}$/u.test(answer))throw Error("Введите одно слово");
 const solved=(await hash(answer))===s.rule.answerHash, capital=solved?30:0;
 if(solved){
  const res=await ctx.db.query("resourceTypes").withIndex("by_code",q=>q.eq("code","CAPITAL")).unique();
  if(!res?.active)throw Error("Капитал недоступен");
  const row=await ctx.db.query("teamBalances").withIndex("by_team_resource",q=>q.eq("teamId",s.team._id).eq("resourceCode","CAPITAL")).unique(),before=row?.amount??0;
  if(before<0||!Number.isSafeInteger(before)||!Number.isSafeInteger(before+30))throw Error("Проверьте баланс");
  if(row)await ctx.db.patch(row._id,{amount:before+30,updatedAt:now});
  else await ctx.db.insert("teamBalances",{teamId:s.team._id,resourceCode:"CAPITAL",amount:30,updatedAt:now});
  await ctx.db.insert("economyLedger",{kind:"reward",resourceCode:"CAPITAL",amount:30,toTeamId:s.team._id,actor:"dossier",reason:"Досье раскрыто",idempotencyKey:"expedition-dossier:"+s.game._id+":"+s.team._id,createdAt:now});
 }
 const value={gameId:s.game._id,teamId:s.team._id,attemptedAt:now,solved,capital};
 if(attempt)await ctx.db.patch(attempt._id,value);else await ctx.db.insert("dossierAttempts",value);
 return {solved,already:false};
}});

/** One private, atomic import using approved field answers and actually verified coordinates. */
export const importPoints=mutation({
 args:{adminToken:v.string(),prompt:v.string(),answer:v.string(),rows:v.array(v.object({
  number:v.number(),latitude:v.number(),longitude:v.number(),type:v.union(v.literal("word"),v.literal("puzzle")),
  fieldAnswer:v.string(),story:v.boolean(),capital:v.number(),checked:v.boolean(),
  rewardResource:v.optional(v.string()),unique:v.optional(v.boolean()),item:v.optional(itemValidator),
 }))},
 handler:async(ctx,a)=>{
  await requireAdmin(ctx,a.adminToken);
  const g=await ctx.db.query("gameConfig").unique();
  if(!g||g.status!=="setup")throw Error("Импорт доступен только на подготовке");
  if(await ctx.db.query("mapObjects").first()||await expeditionRule(ctx,g._id))throw Error("Точки уже есть; импорт ничего не изменил");
  const rows=[...a.rows].sort((a,b)=>a.number-b.number),word=/^[А-Я]{1,60}$/u;
  const normalized=rows.map(r=>clean(r.fieldAnswer));
  if(rows.length!==60||new Set(normalized).size!==60||new Set(rows.map(r=>r.latitude+","+r.longitude)).size!==60||rows.some((r,i)=>r.number!==i+1||!r.checked||
    !(r.latitude>=54.7&&r.latitude<=55.3&&r.longitude>=59.8&&r.longitude<=60.5)||
    !Number.isSafeInteger(r.capital)||r.capital<1||r.capital>1000||!word.test(normalized[i])||(r.story&&(r.type!=="word"||r.unique)))||
    rows.filter(r=>r.type==="word").length!==48||rows.filter(r=>r.story).length!==20)
   throw Error("Нужны 60 проверенных точек Миасса: разные слова, 48 слов/12 головоломок, 20 сюжетных");
  validateItems(rows.map(r=>({type:r.type,isStory:r.story,item:r.item})));
  const answer=clean(a.answer);
  if(!/^[А-Я]{2,60}$/u.test(answer)||a.prompt.trim().length<5||a.prompt.length>240)throw Error("Укажите вопрос и одно слово-ответ");
  if(normalized.some(x=>clean(x)===answer))throw Error("Финальный ответ не должен совпадать с ответом на полевой точке");
  const capital=await ctx.db.query("resourceTypes").withIndex("by_code",q=>q.eq("code","CAPITAL")).unique();
  if(!capital?.active)throw Error("Сначала настройте стартовую экономику");
  const resources=await ctx.db.query("resourceTypes").collect();
  if(!resources.some(r=>r.active&&r.code==="INFLUENCE"))throw Error("Сначала настройте влияние");
  const rewards=rows.map(r=>r.rewardResource?.trim().toUpperCase()??"CAPITAL");
  if(rewards.some(code=>!resources.some(r=>r.active&&r.code===code)))throw Error("У награды должна быть активная валюта");
  const now=Date.now();
  const points=await Promise.all(rows.map(async(r,i)=>{
   const code="M343-"+String(r.number).padStart(2,"0");
   const id=await ctx.db.insert("mapObjects",{
    code,title:"Точка "+r.number,kind:r.type==="puzzle"?"complex":"cache",x:5+10*(i%10),y:8+16*Math.floor(i/10),
    status:"available",unique:false,points:0,createdAt:now,fieldCodeHash:await hash(normalized[i]),
    field:{latitude:r.latitude,longitude:r.longitude,hint:"",task:"",zone:"",minutes:0},
    reward:{resourceCode:rewards[i],amount:r.capital},
   });
   return {id,number:r.number,type:r.type,...(r.story?{fragment:r.fieldAnswer.normalize("NFKC").trim()}:{}),...(r.item?{item:r.item}:{})};
  }));
  await ctx.db.insert("expeditionRules",{gameId:g._id,prompt:a.prompt.trim(),answerHash:await hash(answer),points});
  return {imported:points.length};
 }
});

const capacity=6;
async function itemState(ctx:any,teamToken:string){
 const s=await state(ctx,teamToken);
 if(!s)return null;
 const items=s.rule.points.filter((p:any)=>p.item).map((p:any)=>({...p.item,number:p.number,objectId:p.id})) as (ItemInput&{number:number,objectId:string})[];
 if(!items.length)return null;
 const rows=await ctx.db.query("expeditionItems").withIndex("by_team",(q:any)=>q.eq("gameId",s.game._id).eq("teamId",s.team._id)).collect();
 const has=(key:string)=>rows.some((r:any)=>r.key===key&&r.status==="carried");
 return {...s,items,rows,has};
}
export const inventory=query({args:{teamToken:v.string()},handler:async(ctx,{teamToken})=>{
 const s=await itemState(ctx,teamToken);if(!s)return null;
 const dto=({objectId:_objectId,...p}:typeof s.items[number])=>p;
 const carried=s.items.filter(p=>s.has(p.key));
 const sets=[...new Set(s.items.map(x=>x.setKey))].map(setKey=>{
   const xs=s.items.filter(x=>x.setKey===setKey);
   return {setKey,setTitle:xs[0].setTitle,itemKeys:xs.map(x=>x.key),itemTitles:xs.map(x=>x.title),complete:xs.every(x=>s.has(x.key))};
 });
 const sales=(await ctx.db.query("expeditionItemSales").withIndex("by_team",q=>q.eq("gameId",s.game._id).eq("teamId",s.team._id)).collect()).map(({key,title,capital,at})=>({key,title,capital,at}));
 return {capacity,used:carried.length,open:live(s.game,Date.now()),eligible:s.items.filter(p=>s.own.some((r:any)=>r.objectId===p.objectId)&&!s.rows.some((r:any)=>r.key===p.key)).map(dto),carried:carried.map(dto),sets,sales};
}});
export const takeItem=mutation({args:{teamToken:v.string(),key:v.string()},handler:async(ctx,a)=>{
 await enforceGps(ctx,a.teamToken);
 const s=await itemState(ctx,a.teamToken),now=Date.now();
 if(!s||!live(s.game,now))throw Error("Получение предметов закрыто");
 const item=s.items.find(x=>x.key===a.key&&s.own.some((c:any)=>c.objectId===x.objectId));
 if(!item)throw Error("Предмет пока не найден");
 if(s.rows.some((r:any)=>r.key===item.key))throw Error("Этот предмет уже получен");
 if(s.items.filter(x=>s.has(x.key)).length>=capacity)throw Error("В инвентаре нет места");
 await ctx.db.insert("expeditionItems",{gameId:s.game._id,teamId:s.team._id,key:item.key,status:"carried",takenAt:now});
 const point=s.rule.points.find((p:any)=>p.id===item.objectId);
 if(point?.type==="word"){
   const first=await firstExpeditionClaim(ctx,s.game,item.objectId);
   if(first?.teamId===s.team._id)await creditFirstWord(ctx,s.game,s.team._id,point,now);
 }
 return {ok:true};
}});
async function sell(ctx:any,a:{teamToken:string;key:string},set:boolean){
 await enforceGps(ctx,a.teamToken);
 const s=await itemState(ctx,a.teamToken),now=Date.now();
 if(!s||!live(s.game,now))throw Error("Сдача предметов закрыта");
 const items=s.items.filter(x=>set?x.setKey===a.key:x.key===a.key),capital=set?15:3;
 if(items.length!==(set?3:1)||!items.every(x=>s.has(x.key)))throw Error(set?"В инвентаре нет полного набора":"Предмета нет в инвентаре");
 const res=await ctx.db.query("resourceTypes").withIndex("by_code",(q:any)=>q.eq("code","CAPITAL")).unique();
 if(!res?.active)throw Error("Капитал недоступен");
 const row=await ctx.db.query("teamBalances").withIndex("by_team_resource",(q:any)=>q.eq("teamId",s.team._id).eq("resourceCode","CAPITAL")).unique(),before=row?.amount??0;
 if(before<0||!Number.isSafeInteger(before)||!Number.isSafeInteger(before+capital))throw Error("Проверьте баланс");
 for(const item of items)await ctx.db.patch(s.rows.find((r:any)=>r.key===item.key)._id,{status:"sold",soldAt:now});
 if(row)await ctx.db.patch(row._id,{amount:before+capital,updatedAt:now});
 else await ctx.db.insert("teamBalances",{teamId:s.team._id,resourceCode:"CAPITAL",amount:capital,updatedAt:now});
 const key=(set?"set:":"item:")+a.key,title=set?items[0].setTitle:items[0].title;
 await ctx.db.insert("economyLedger",{kind:"sale",resourceCode:"CAPITAL",amount:capital,toTeamId:s.team._id,actor:"expedition",reason:"Сдано: "+title,idempotencyKey:"expedition-sale:"+s.game._id+":"+s.team._id+":"+key,createdAt:now});
 await ctx.db.insert("expeditionItemSales",{gameId:s.game._id,teamId:s.team._id,key,title,capital,at:now});
 return {ok:true};
}
export const sellItem=mutation({args:{teamToken:v.string(),key:v.string()},handler:async(ctx,a)=>sell(ctx,a,false)});
export const sellSet=mutation({args:{teamToken:v.string(),setKey:v.string()},handler:async(ctx,a)=>sell(ctx,{teamToken:a.teamToken,key:a.setKey},true)});
