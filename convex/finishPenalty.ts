/** Score-only adjustment, charged for completed minutes up to code issuance or close. */
export function finishPenalty(cutoff:number,closes:number,now:number,issuedAt:number|null):number {
  const validIssue=issuedAt!==null&&issuedAt>=cutoff&&issuedAt<closes;
  const effectiveEnd=Math.min(closes,now,validIssue?issuedAt:closes);
  return Math.floor(Math.max(0,effectiveEnd-cutoff)/60_000);
}
