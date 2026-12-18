export const FINISH_RADIUS = 30;
export const FRESH_MS = 45_000;
export const MAX_ACCURACY = 15;

type Coordinate={latitude:number;longitude:number};
export function finishDistance(target:Coordinate,fix:Coordinate):number{
 const rad=Math.PI/180;
 const dLat=(fix.latitude-target.latitude)*rad,dLon=(fix.longitude-target.longitude)*rad;
 const a=Math.sin(dLat/2)**2+Math.cos(target.latitude*rad)*Math.cos(fix.latitude*rad)*Math.sin(dLon/2)**2;
 return 2*6_371_008.8*Math.asin(Math.sqrt(Math.min(1,Math.max(0,a))));
}

// Submicron floating-point slack only, not a GPS/network allowance.
export const withinFinish=(distance:number)=>distance<=FINISH_RADIUS+1e-8;
