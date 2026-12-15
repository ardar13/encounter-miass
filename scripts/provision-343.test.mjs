import {describe,it,expect} from "vitest";
import {checkTarget,clientEnv,readRoster,failureHints,releaseDeploymentArgs} from "./provision-343.mjs";
import {validateRelease343} from "./release-343-preflight.mjs";
const sha="a".repeat(40);
const env={VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"release/encounter-343-staged",
  VERCEL_GIT_REPO_OWNER:"ardar13",VERCEL_GIT_REPO_SLUG:"encounter-miass",
  VERCEL_GIT_COMMIT_SHA:sha,EN343_PROVISION_SHA:sha,EN343_DEPLOYMENT:"fake-target-123",
  EN343_DEPLOY_KEY:"prod:fake-target-123|unit",EN343_CLI_ORIGIN:"https://fake-target-123.eu-west-1.convex.cloud"};
describe("release 343 protections without production access",()=>{
  it("only accepts explicit deployment credentials for one reviewed branch revision",()=>{
    expect(()=>checkTarget(env)).not.toThrow();
    for(const override of [{VERCEL_ENV:"production"},{VERCEL_GIT_COMMIT_REF:"main"},{VERCEL_GIT_REPO_OWNER:"elsewhere"},
      {EN343_PROVISION_SHA:"b".repeat(40)},{EN343_DEPLOY_KEY:"dev:fake-target-123|unit"},
      {EN343_DEPLOY_KEY:"prod:other-target-123|unit"},{CONVEX_DEPLOY_KEY:"other"},
      {EN343_DEPLOYMENT:"trustworthy-oyster-725",EN343_DEPLOY_KEY:"prod:trustworthy-oyster-725|unit"}]){
      expect(()=>checkTarget({...env,...override})).toThrow();
    }
  });
  it("uses only the authenticated client origin without guessing the region",()=>{
    expect(clientEnv(env).VITE_CONVEX_URL).toBe(env.EN343_CLI_ORIGIN);
    for(const url of ["https://trustworthy-oyster-725.eu-west-1.convex.cloud","http://fake-target-123.convex.cloud",
      "https://fake-target-123.convex.cloud/other","https://fake-target-123.convex.cloud?auth=bad",
      "https://fake-target-123.convex.cloud.bad.example","https://other-target-123.convex.cloud"]){
      expect(()=>clientEnv({...env,EN343_CLI_ORIGIN:url})).toThrow();
    }
    expect(()=>validateRelease343({VERCEL_GIT_COMMIT_REF:env.VERCEL_GIT_COMMIT_REF})).toThrow();
  });
  it("stages exactly the requested format without forwarding extra fields",()=>{
    const source={gameId:"83309",revision:1,slots:Array.from({length:8},(_,i)=>({slot:i+1,name:i<6?"Crew "+i:"",tid:i<6?String(i+1):""}))};
    expect(readRoster(JSON.stringify({...source,ignored:true}))).toEqual(source);
    source.slots[2].tid="1";
    expect(()=>readRoster(JSON.stringify(source))).toThrow();
    source.slots[2].tid="3";source.slots[7]={name:"New",tid:"12",slot:8};
    expect(()=>readRoster(JSON.stringify(source))).toThrow();
  });
});

import {spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,readdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

it("compiles a release-only site in temporary storage without fallback or private build values",()=>{
  const output=mkdtempSync(join(tmpdir(),"343-client-"));
  try {
    const build=spawnSync("node_modules/.bin/vite",["build","--outDir",output,"--emptyOutDir"],{
      env:{...process.env,...env,...clientEnv(env),VERCEL:"1",EN343_ROSTER:"sample-private-roster-343"},
      encoding:"utf8",timeout:35000,
    });
    expect(build.status).toBe(0);
    const dir=join(output,"assets");
    const js=readdirSync(dir).filter(p=>p.endsWith(".js")).map(p=>readFileSync(join(dir,p),"utf8")).join("\n");
    expect(js.includes(env.EN343_CLI_ORIGIN)).toBe(true);
    for(const text of ["trustworthy-oyster-725","sample-private-roster-343",env.EN343_DEPLOY_KEY,"ТЕСТОВЫЙ СТЕНД"]) {
      expect(js.includes(text)).toBe(false);
    }
  } finally { rmSync(output,{recursive:true,force:true}); }
},45000);

it("checks the installed Convex CLI deployment, audit and configuration options without login",()=>{
  for (const [command,option] of [["deploy","--cmd-url-env-var-name"],["run","--inline-query"],
    ["env list","--names-only"],["env set","--from-file"]]){
    const result=spawnSync("node_modules/.bin/convex",[...command.split(" "),"--help"],{encoding:"utf8",timeout:9000});
    expect(result.status).toBe(0);
    expect(result.stdout+result.stderr).toContain(option);
  }
},40000);

it("reports only known diagnostic categories without child output",()=>{
  expect(failureHints("403 forbidden " +env.EN343_DEPLOY_KEY+" customer-record")).toBe("permission");
  expect(failureHints("customer-record")).toBe("unknown");
});

it("requires a deliberate operator job bound to the reviewed SHA before a production deployment",()=>{
  expect(()=>releaseDeploymentArgs(env)).toThrow();
  for (const change of [{VERCEL_GIT_COMMIT_REF:"main"},{VERCEL_ENV:"production"},
    {EN343_PROVISION_SHA:undefined},{EN343_DEPLOYMENT:"other-target-456"},{EN343_DEPLOY_KEY:undefined}]) {
    expect(()=>releaseDeploymentArgs({...env,...change},"--release-343")).toThrow();
  }
  const args=releaseDeploymentArgs(env,"--release-343");
  expect(args[0]).toBe("deploy");
  expect(args).toContain("node scripts/provision-343.mjs --build");
  expect(args.join(" ")).not.toContain(env.EN343_DEPLOY_KEY);
});
