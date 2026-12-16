type P = { x: number; y: number };
export const FINISH_RADIUS = 30;
export const FINISH_TOLERANCE = 5;
export const FRESH_MS = 45_000;
export const MAX_ACCURACY = 15;

/** Smallest enclosing circle for at most five points. The centre is free, not the captain. */
export function minimumRadius(points: { latitude: number; longitude: number }[]): number {
  if (!points.length) return Infinity;
  const origin = points[0];
  const rad = Math.PI / 180;
  const m = 6_371_008.8 * rad;
  const delta = (n: number) => ((n + 540) % 360) - 180;
  const p = points.map(a => ({ x: delta(a.longitude - origin.longitude) * m * Math.cos(origin.latitude * rad), y: (a.latitude-origin.latitude)*m }));
  let best = Infinity;
  const test = (c: P) => { best = Math.min(best, Math.max(...p.map(a => Math.hypot(a.x - c.x, a.y - c.y)))); };
  for (const a of p) test(a);
  for (const [i,a] of p.entries()) for (let j=i+1;j<p.length;j++) {
    const b = p[j];
    test({ x: (a.x+b.x)/2, y: (a.y+b.y)/2 });
    for (let k=j+1;k<p.length;k++) {
      const c=p[k], u={x:b.x-a.x,y:b.y-a.y}, v={x:c.x-a.x,y:c.y-a.y};
      const d=2*(u.x*v.y-u.y*v.x);
      if(Math.abs(d)<1e-8)continue;
      const sq=(w:P)=>w.x*w.x+w.y*w.y;
      test({x:a.x+(v.y*sq(u)-u.y*sq(v))/d,y:a.y+(u.x*sq(v)-v.x*sq(u))/d});
    }
  }
  return best;
}
