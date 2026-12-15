import {describe,it,expect} from "vitest";
import {checkTarget,clientEnv,readRoster} from "./provision-343.mjs";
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
