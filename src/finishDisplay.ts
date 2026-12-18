export function finishDisplay(now:number,cutoff:number,closes:number,arrived:number|null,initial:number|null,waived:boolean) {
 const stop=Math.min(closes,arrived??now);
 const seconds=Math.max(0,Math.ceil((closes-stop)/1000));
 const penalty=waived?0:Math.floor(Math.max(0,stop-cutoff)/60_000);
 return {remaining:`${String(Math.floor(seconds/60)).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`,penalty,capital:initial===null?null:initial-penalty};
}
