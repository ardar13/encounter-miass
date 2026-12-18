import {expeditionRule} from "./expedition";
import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./admin";
import { enforceGps } from "./admission";
import { requireTeam } from "./players";

const clean=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/ё/g,"е").trim().replace(/\s+/gu," ");

export const configure=mutation({
 args:{adminToken:v.string(),prompts:v.array(v.string()),answers:v.array(v.array(v.string())),archives:v.array(v.id("mapObjects")),minimum:v.number(),hints:v.optional(v.array(v.string())),finalObject:v.id("mapObjects"),capital:v.number()},
 handler:async(ctx,{adminToken,...a})=>{
  await requireAdmin(ctx,adminToken);
  const game=await ctx.db.query("gameConfig").unique();
  if(!game||game.status!=="setup")throw Error("Досье настраивается до запуска игры");
  if(a.prompts.length!==3||a.prompts.some(x=>x.trim().length<3||x.length>180)||a.answers.length!==3||a.answers.some(row=>row.length<1||row.length>20||row.some(x=>!clean(x)||x.length>120)))throw Error("Укажите три вопроса и допустимые ответы");
  if(a.archives.length!==7||new Set(a.archives).size!==7||a.archives.includes(a.finalObject)||!Number.isInteger(a.minimum)||a.minimum<1||a.minimum>7||!Number.isSafeInteger(a.capital)||a.capital<1||a.capital>1000)throw Error("Проверьте архивы, финальную точку и награду");
  if(a.hints && (a.hints.length!==7 || a.hints.some(x=>x.trim().length<3||x.length>300)))throw Error("Укажите семь архивных подсказок");
  const objects=await Promise.all([...a.archives,a.finalObject].map(id=>ctx.db.get(id)));
  if(objects.some(x=>!x))throw Error("Точка для досье не найдена");
  const row=await ctx.db.query("dossierRules").withIndex("by_game",q=>q.eq("gameId",game._id)).unique();
  const value={...a,gameId:game._id,answers:a.answers.map(xs=>[...new Set(xs.map(clean))])};
  if(row)await ctx.db.patch(row._id,value);else await ctx.db.insert("dossierRules",value);
  return {ok:true};
 }
});

async function lookup(ctx:any,token:string) {
 const team=await requireTeam(ctx,token);
 const game=await ctx.db.query("gameConfig").unique();
 if(!game)return null;
 if(await expeditionRule(ctx,game._id))return null;
 const rule=await ctx.db.query("dossierRules").withIndex("by_game",(q:any)=>q.eq("gameId",game._id)).unique();
 if(!rule)return null;
 const attempt=await ctx.db.query("dossierAttempts").withIndex("by_game_team",(q:any)=>q.eq("gameId",game._id).eq("teamId",team._id)).unique();
 return {team,game,rule,attempt};
}

async function proof(ctx:any,s:any) {
 const matches=await Promise.all([...s.rule.archives,s.rule.finalObject].map((id:any)=>ctx.db.query("teamClaims").withIndex("by_team_object",(q:any)=>q.eq("teamId",s.team._id).eq("objectId",id)).first()));
 const eligible=(x:any)=>Boolean(x && x.claimedAt>=s.game.startsAt && x.claimedAt<s.game.endsAt);
 return {found:matches.slice(0,-1).filter(eligible).length,finalFound:eligible(matches.at(-1))};
}

export const status=query({
 args:{teamToken:v.string()},
 handler:async(ctx,a)=>{
  const s=await lookup(ctx,a.teamToken);
  if(!s)return null;
  const now=Date.now();
  return {prompts:s.rule.prompts as string[],minimum:s.rule.minimum as number,capital:s.rule.capital as number,open:s.game.status==="live"&&now>=s.game.startsAt&&now<s.game.endsAt,solved:Boolean(s.attempt?.solved),...await proof(ctx,s)};
 }
});

export const submit=mutation({
 args:{teamToken:v.string(),answers:v.array(v.string())},
 handler:async(ctx,a)=>{
  await enforceGps(ctx,a.teamToken);
  const s=await lookup(ctx,a.teamToken);
  if(!s)throw Error("Финальное досье пока не настроено");
  const now=Date.now();
  if(s.game.status!=="live"||now<s.game.startsAt||now>=s.game.endsAt)throw Error("Приём досье завершён");
  if(s.attempt?.solved)return {solved:true,already:true,capital:s.attempt.capital as number};
  const p=await proof(ctx,s);
  if(p.found<s.rule.minimum||!p.finalFound)throw Error("Соберите нужное число архивных отметок и полевое подтверждение");
  if(a.answers.length!==3||a.answers.some(x=>!clean(x)||x.length>120))throw Error("Заполните три ответа");
  if(s.attempt && now-s.attempt.attemptedAt<60_000)throw Error("До следующей попытки подождите минуту");
  const won=a.answers.every((x,i)=>s.rule.answers[i].includes(clean(x)));
  const capital:number=won?s.rule.capital:0;
  if(won){
   const resource=await ctx.db.query("resourceTypes").withIndex("by_code",q=>q.eq("code","CAPITAL")).unique();
   if(!resource?.active)throw Error("Начисление капитала недоступно");
   const row=await ctx.db.query("teamBalances").withIndex("by_team_resource",q=>q.eq("teamId",s.team._id).eq("resourceCode","CAPITAL")).unique();
   const before=row?.amount??0;
   if(before<0||!Number.isSafeInteger(before)||!Number.isSafeInteger(before+capital))throw Error("Проверьте баланс");
   if(row)await ctx.db.patch(row._id,{amount:before+capital,updatedAt:now});
   else await ctx.db.insert("teamBalances",{teamId:s.team._id,resourceCode:"CAPITAL",amount:capital,updatedAt:now});
   const key="dossier:"+s.game._id+":"+s.team._id;
   if(await ctx.db.query("economyLedger").withIndex("by_idempotency",q=>q.eq("idempotencyKey",key)).first())throw Error("Проверьте журнал начислений");
   await ctx.db.insert("economyLedger",{kind:"reward",resourceCode:"CAPITAL",amount:capital,toTeamId:s.team._id,actor:"dossier",reason:"Досье раскрыто",idempotencyKey:key,createdAt:now});
  }
  const value={gameId:s.game._id,teamId:s.team._id,attemptedAt:now,solved:won,capital};
  if(s.attempt)await ctx.db.patch(s.attempt._id,value);else await ctx.db.insert("dossierAttempts",value);
  return {solved:won,already:false,capital};
 }
});
