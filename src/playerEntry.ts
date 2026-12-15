// Canonical player entry for this isolated rehearsal deployment. Never send
// players to the standalone team-registration form.
export const rehearsalEntry="https://tech.en.cx/gameengines/encounter/play/83319";

export function deviceCallsign(name:string,randomSuffix:string){
  const suffix=" · "+randomSuffix;
  return (name.trim()||"Игрок").slice(0,32-suffix.length).trimEnd()+suffix;
}
export function nameTaken(error:string){
  return /игрок с таким именем уже зарегистрирован/i.test(error);
}
