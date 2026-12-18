export type GpsLease = {scope:string;run:string;until:number;shareTeam?:boolean};
const gpsKey="encounter_gps_resume_v1";
const launchKey="encounter_launch_reuse_v1";

export async function fingerprint(kind:string,...parts:string[]):Promise<string>{
  try{
    const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([kind,...parts])));
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  }catch{return "";}
}
function read(key:string):unknown{
  try{return JSON.parse(window.sessionStorage.getItem(key)??"null");}catch{return null;}
}
function save(key:string,value:unknown):boolean{
  try{window.sessionStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}
}
const hex=(s:unknown,n:number)=>typeof s==="string"&&s.length===n&&/^[0-9a-f]+$/.test(s);
export function parseLease(value:unknown,scope:string,now:number):GpsLease|null{
  const x=value as Partial<GpsLease>|null;
  if(!x||!hex(scope,64)||x.scope!==scope||!hex(x.run,32)||typeof x.until!=="number"||!Number.isFinite(x.until)||x.until<=now)return null;
  return {scope,run:x.run!,until:x.until,...(x.shareTeam===true?{shareTeam:true}:{})};
}
export function readLease(scope:string){return parseLease(read(gpsKey),scope,Date.now());}
export function saveLease(lease:GpsLease){return parseLease(lease,lease.scope,Date.now())!==null&&save(gpsKey,lease);}
export function clearLease(scope:string){
  try{const x=read(gpsKey) as Partial<GpsLease>|null;if(x&&x.scope===scope)window.sessionStorage.removeItem(gpsKey);}catch{}
}
export function matchesLaunch(value:unknown,ticketHash:string,tokenHash:string){
  const x=value as {ticketHash?:unknown;tokenHash?:unknown}|null;
  return Boolean(x&&hex(ticketHash,64)&&hex(tokenHash,64)&&x.ticketHash===ticketHash&&x.tokenHash===tokenHash);
}
export function readLaunch(ticketHash:string,tokenHash:string){return matchesLaunch(read(launchKey),ticketHash,tokenHash);}
export function saveLaunch(ticketHash:string,tokenHash:string){
  if(hex(ticketHash,64)&&hex(tokenHash,64))save(launchKey,{ticketHash,tokenHash});
}

const finishKey="encounter_finish_consent_v1";
export function readFinishConsent(scope:string,closes:number,now:number) {
  const x=read(finishKey) as {scope?:string,closes?:number}|null;
  return Boolean(hex(scope,64)&&x?.scope===scope&&x.closes===closes&&now<closes);
}
export function saveFinishConsent(scope:string,closes:number) {
  if(hex(scope,64)&&Number.isSafeInteger(closes))save(finishKey,{scope,closes});
}
export function clearFinishConsent(scope:string) {
  try{const x=read(finishKey) as {scope?:string}|null;if(x?.scope===scope)window.sessionStorage.removeItem(finishKey);}catch{}
}
