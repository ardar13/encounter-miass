// Explicit cutover operator job. Never called by npm build or normal CI.
import {spawnSync} from "node:child_process";
import {validateRelease343} from "./release-343-preflight.mjs";
const args=process.argv.slice(2);
const e=process.env;
const target="efficient-dove-936", host=target+".eu-west-1.convex.cloud";
const assert=(ok,message)=>{if(!ok)throw Error(message);};
try {
 if(args[0]==="--verify-origin"){
   assert(e.EN343_CLI_ORIGIN==="https://"+host,"Authenticated Convex origin differs from release origin");
   process.exit(0);
 }
 const [mode,sha]=args;
 assert(mode==="--inspect"||mode==="--deploy-schema","Explicit preparation mode required");
 assert(e.VERCEL_ENV==="preview"&&e.VERCEL_GIT_COMMIT_REF==="release/encounter-343-staged"&&e.VERCEL_GIT_REPO_OWNER==="ardar13"&&e.VERCEL_GIT_REPO_SLUG==="encounter-miass"&&
   /^[a-f0-9]{40}$/.test(sha??"")&&sha===e.VERCEL_GIT_COMMIT_SHA,"Unexpected build identity/revision");
 assert(e.EN343_DEPLOYMENT===target&&e.ENCOUNTER_343_BACKEND_HOST===host,"Unexpected release backend");
 validateRelease343(e);
 const key=(e.EN343_DEPLOY_KEY??"").trim().replace(/%7c/i,"|");
 assert(key,"Production deploy key is not available in this build");
 assert(/^prod:efficient-dove-936\|[^|\s]+$/.test(key),"Saved deploy key does not identify this production deployment");
 assert(!e.CONVEX_DEPLOY_KEY&&!e.CONVEX_DEPLOYMENT&&!e.CONVEX_SELF_HOSTED_URL&&!e.CONVEX_SELF_HOSTED_ADMIN_KEY&&!e.CONVEX_URL,"Conflicting Convex deployment configuration");
 const cliEnv={...e,CONVEX_DEPLOY_KEY:key};
 for(const k of Object.keys(cliEnv)) if(k.startsWith("EN343_")||k==="ADMIN_SECRET")delete cliEnv[k];
 function run(label,...command){
   const r=spawnSync("node_modules/.bin/convex",command,{env:cliEnv,encoding:"utf8",timeout:120_000});
   // Never echo raw CLI errors: they can contain credentials or private rows.
   assert(r.status===0,label);
   return r.stdout.trim();
 }
 const probe=`
  const g=await ctx.db.query("gameConfig").collect();
  const teams=await ctx.db.query("encounterTeamLinks").collect();
  const points=await ctx.db.query("mapObjects").collect();
  return {count:g.length,status:g[0]?.status??null,mandatory:g[0]?.mandatoryGps===true,
   start:g[0]?.startsAt??null,end:g[0]?.endsAt??null,objects:points.length,
   approved:teams.filter(t=>t.encounterGameId==="83309"&&t.status==="verified").length,
   foreign:teams.filter(t=>t.encounterGameId!=="83309").length};
 `;
 function read(){
   const value=JSON.parse(run("Production setup readback failed","run","--inline-query",probe));
   assert(value.count===1&&value.status==="setup"&&value.mandatory&&value.foreign===0&&
     value.start===Date.parse("2026-12-19T22:00:00+05:00")&&value.end===Date.parse("2026-12-20T02:00:00+05:00"),
     "Existing deployment is not the unchanged, scheduled 343 setup");
   return value;
 }
 const before=read();
 console.log("343 existing setup verified",JSON.stringify(before));
 if(mode==="--deploy-schema"){
   run("Convex rejected the guarded schema/function deployment","deploy","--check-build-environment","disable",
     "--cmd","node scripts/prepare-343-existing.mjs --verify-origin","--cmd-url-env-var-name","EN343_CLI_ORIGIN");
   assert(JSON.stringify(read())===JSON.stringify(before),"Game schedule/setup changed during rollout");
   console.log("343 schema/functions deployed; game remains in setup");
 }
}catch(error){
 console.error("343 preparation stopped:",error.message);
 process.exitCode=1;
}
