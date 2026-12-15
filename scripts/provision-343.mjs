// Explicit one-time operator job only. Ordinary Vercel and GitHub builds
// never invoke this command. Do not pipe child output to the build logs.
import {spawnSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {validateRelease343} from "./release-343-preflight.mjs";

const branch="release/encounter-343-staged";
function check(ok,reason) { if (!ok) throw Error(reason); }

export function checkTarget(env) {
  check(env.VERCEL_ENV==="preview" && env.VERCEL_GIT_COMMIT_REF===branch &&
    env.VERCEL_GIT_REPO_OWNER==="ardar13" && env.VERCEL_GIT_REPO_SLUG==="encounter-miass" &&
    /^[0-9a-f]{40}$/.test(env.EN343_PROVISION_SHA||"") &&
    env.EN343_PROVISION_SHA===env.VERCEL_GIT_COMMIT_SHA, "wrong branch or unapproved revision");
  const name=env.EN343_DEPLOYMENT;
  check(/^[a-z]+-[a-z]+-[0-9]+$/.test(name||"") && name!=="trustworthy-oyster-725","invalid deployment");
  check(!env.CONVEX_DEPLOY_KEY && !env.CONVEX_DEPLOYMENT && !env.CONVEX_SELF_HOSTED_URL &&
    !env.CONVEX_SELF_HOSTED_ADMIN_KEY && !env.CONVEX_URL, "conflicting Convex settings");
  check(env.EN343_DEPLOY_KEY?.startsWith("prod:"+name+"|") &&
    /^prod:[^|\s]+\|[^|\s]+$/.test(env.EN343_DEPLOY_KEY), "production key does not match target");
}

export function readRoster(value) {
  let data;
  try { data=JSON.parse(value); } catch { throw Error("missing private roster"); }
  check(data?.gameId==="83309" && data.revision===1 &&
    Array.isArray(data.slots) && data.slots.length===8, "wrong roster");
  const names=new Set(),ids=new Set();
  const slots=data.slots.map((r,i)=>{
    check(r?.slot===i+1 && typeof r.name==="string" && typeof r.tid==="string","invalid slot");
    const {slot,name,tid}=r;
    if (i>=6) check(name==="" && tid==="","reserve must be empty");
    else {
      const key=name.normalize("NFKC").toLowerCase();
      check(name.length>=2 && name.length<=40 && name.trim().replace(/\s+/g," ")===name &&
        /^[1-9][0-9]{0,19}$/.test(tid) && !ids.has(tid) && !names.has(key),"invalid or duplicate team");
      names.add(key);ids.add(tid);
    }
    return {slot,name,tid};
  });
  return {gameId:data.gameId,revision:1,slots};
}

// Obtain the endpoint from the authenticated CLI. Do not infer the region.
// Deploy invokes this callback before it pushes any functions.
export function clientEnv(env) {
  const name=env.EN343_DEPLOYMENT;
  let origin;
  try { origin=new URL(env.EN343_CLI_ORIGIN); } catch { throw Error("invalid CLI origin"); }
  const host=origin.hostname;
  check(name && host.split(".")[0]===name && /^[a-z0-9-]+(?:\.[a-z0-9-]+)?\.convex\.cloud$/.test(host),
    "wrong Convex deployment hostname");
  check(!env.ENCOUNTER_343_BACKEND_HOST || env.ENCOUNTER_343_BACKEND_HOST===host,"conflicting host");
  check(!env.VITE_CONVEX_URL || env.VITE_CONVEX_URL===origin.origin,"conflicting client origin");
  const pair={ENCOUNTER_RELEASE:"343",VITE_CONVEX_URL:env.EN343_CLI_ORIGIN,ENCOUNTER_343_BACKEND_HOST:host};
  validateRelease343({...pair,EN343_DEPLOYMENT:name});
  return pair;
}
// Convert failures into a closed vocabulary. Never log child output, request
// bodies, CLI arguments, environment variables or unexpected error contents.
export function failureHints(output) {
  const hints = [];
  const rules = [
    ["permission",/permission|forbidden|403|not allowed|access denied/i],
    ["auth",/not authorized|unauthorized|authentication|invalid.*key|401\b/i],
    ["preview",/preview/i], ["production",/production/i], ["CI",/build environment|continuous integration|\bci\b/i],
    ["deploy-key",/deploy.key/i], ["confirmation",/--yes|[Cc]onfirm|non.interactive|input.*tty|prompt/i],
    ["project",/configure|project/i], ["network",/fetch failed|ECONN|ENOTFOUND|timeout/i],
    ["argument",/unexpected argument|unknown option|missing argument|invalid option/i],
    ["unrecognized-flag",/check-build-environment|unknown argument/i],
    ["frontend-build",/frontend build failed/i],
    ["cloud-host",/wrong Convex deployment hostname|invalid CLI origin|unexpected Convex origin|conflicting host/i],
    ["env-file",/env file|--from-file/i],["missing-variable",/environment variable/i],
    ["build-started",/running.*(command|--cmd)|scripts\/provision-343.mjs --build/i],
    ["bundle",/bundl|esbuild|analyzing/i],["typecheck",/typecheck|type check|error TS/i],
    ["schema",/schema|index.*conflict/i],["module",/import |missing module|not found|cannot find/i],
    ["function",/function/i],["limit",/limit exceeded|quota|billing/i],
    ["push",/push|upload/i],["components",/component/i],["version",/node version|outdated/i],
    ["uninitialized",/not initialized|not yet deployed|never deployed/i],
    ["override",/override|overrid|safety|disable.*check/i],
    ["url",/origin|\.convex\.cloud|deployment.?url/i],
    ["command",/command failed|failed to run/i],
  ];
  for (const [label,pattern] of rules) if (pattern.test(output)) hints.push(label);
  return hints.join(",") || "unknown";
}
function child(command,args,env,label) {
  const result=spawnSync(command,args,{env,stdio:["ignore","pipe","pipe"],encoding:"utf8",
    timeout:240000,maxBuffer:8*1024*1024});
  if(result.status!==0) {
    const hints=failureHints((result.stderr||"")+"\n"+(result.stdout||""));
    if(command==="npm" && env.ENCOUNTER_RELEASE==="343") {
      // Only a fixed classification can cross the child process boundary.
      throw Error("frontend build failed");
    }
    console.error("343: diagnostic", label, result.status, hints);
    throw Error(label);
  }
  return result.stdout.trim();
}
function clientBuild(env) {
  const pair=clientEnv(env);
  writeFileSync(join(env.EN343_TEMP_DIR,"origin"),pair.VITE_CONVEX_URL,{mode:0o600});
  const clean={...env,...pair};
  for (const k of Object.keys(clean)) if (/^(CONVEX_|EN343_|ADMIN_SECRET$)/.test(k)) delete clean[k];
  child("npm",["run","build"],clean,"frontend build failed");
  writeFileSync(join(env.EN343_TEMP_DIR,"built"),"ok",{mode:0o600});
}
// The organizer wants Production Convex under an isolated Vercel URL.
export function releaseDeploymentArgs(env, intent) {
  checkTarget(env);
  check(intent==="--release-343","explicit operator release required");
  // Only for this reviewed commit, branch, project and production key.
  // Never promote the existing Vercel website. The callback verifies the
  // authenticated endpoint again before the CLI pushes code or schema.
  return ["deploy","--check-build-environment","disable",
    "--cmd","node scripts/provision-343.mjs --build",
    "--cmd-url-env-var-name","EN343_CLI_ORIGIN"];
}
function provision(env,intent) {
  const args=releaseDeploymentArgs(env,intent);
  const payload=JSON.stringify(readRoster(env.EN343_ROSTER));
  const folder=mkdtempSync(join(tmpdir(),"en343-"));
  const cliEnv={...env,CONVEX_DEPLOY_KEY:env.EN343_DEPLOY_KEY,EN343_TEMP_DIR:folder};
  delete cliEnv.EN343_DEPLOY_KEY;
  delete cliEnv.EN343_ROSTER;
  const cli=(label,...args)=>child("node_modules/.bin/convex",args,cliEnv,label);
  try {
    const schema=readFileSync("convex/schema.ts","utf8");
    const tables=[...schema.matchAll(/^\s*(\w+):\s*defineTable\(/gm)].map(m=>m[1]);
    check(tables.length===33,"review schema before staging");
    const probe='for (const name of '+JSON.stringify(tables)+') { if (await ctx.db.query(name).first()) return false; } return true;';
    check(cli("empty database check failed","run","--inline-query",probe)==="true","target has existing data");
    console.log("343: empty target confirmed");
    try {
      cli("deployment or build failed",...args);
    } finally {
      if (existsSync(join(folder,"origin"))) {
        const pair=clientEnv({...env,EN343_CLI_ORIGIN:readFileSync(join(folder,"origin"),"utf8")});
        console.log("343: verified client origin",pair.VITE_CONVEX_URL);
        console.log("343: client compiled",existsSync(join(folder,"built")));
      } else console.log("343: no verified CLI origin yet");
    }
    const origin=readFileSync(join(folder,"origin"),"utf8");
    clientEnv({...env,EN343_CLI_ORIGIN:origin});
    console.log("343: schema deployed, verified client origin",origin);
    const run=(name)=>cli(name+" failed","run","admin:"+name,payload).replace(/^"|"$/g,"");
    check(run("stage343")==="STAGED_343","unexpected staging result");
    console.log("343: roster transaction complete");
    if (run("verifyStaged343")==="NO_ADMIN_343") {
      const names=cli("check admin environment","env","list","--names-only");
      check(!/\bADMIN_SECRET\b/.test(names),"existing admin configuration requires review");
      const file=join(folder,"admin.env");
      writeFileSync(file,"ADMIN_SECRET="+randomBytes(32).toString("base64url")+"\n",{mode:0o600});
      cli("admin configuration failed","env","set","--from-file",file);
    }
    check(run("verifyStaged343")==="SETUP_343_6_PLUS_2_NO_ACCESS","readback failed");
    console.log("343: verified setup, mandatory GPS, six roster entries, two reserves, zero accounts and tickets");
  } finally { rmSync(folder,{recursive:true,force:true}); }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  try {
    if (process.argv[2]==="--build") clientBuild(process.env);
    else provision(process.env,process.argv[2]);
  } catch (e) {
    // Only controlled errors. Never print child output, arbitrary paths or argument lists.
    console.error("343 stopped:",e instanceof Error && /^[a-z0-9 ,_-]{1,80}$/i.test(e.message) ? e.message:"check configuration");
    process.exitCode=1;
  }
}
