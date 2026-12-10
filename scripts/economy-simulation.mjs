#!/usr/bin/env node
/**
 * Synthetic economy stress test for Encounter #343.
 * All values are modelling assumptions, NOT approved game settings.
 * Run: node scripts/economy-simulation.mjs
 */
const RUNS = 10_000;
const POINTS = 60;
const TEAMS_MIN = 6;
const TEAMS_MAX = 10;
const START = 100;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => sum(xs) / Math.max(1, xs.length);
const quantile = (xs, q) => [...xs].sort((a,b)=>a-b)[Math.min(xs.length-1, Math.floor((xs.length-1)*q))];

function newTeam(id, strategy) {
  return { id, strategy, balance: START, earned: 0, spent: 0, received: 0, sent: 0, purchases: 0 };
}
function spend(team, amount) {
  if (team.balance < amount) return false;
  team.balance -= amount; team.spent += amount; team.purchases++;
  return true;
}
function transfer(from, to, amount) {
  if (from.balance < amount || amount <= 0) return false;
  from.balance -= amount; from.sent += amount;
  to.balance += amount; to.received += amount;
  return true;
}
function simulate(seed) {
  // Seeded PRNG: deterministic and reproducible across runs.
  let state = seed >>> 0;
  const rand = () => ((state = (1664525 * state + 1013904223) >>> 0) / 2**32);
  const int = (lo, hi) => lo + Math.floor(rand() * (hi-lo+1));
  const n = int(TEAMS_MIN, TEAMS_MAX);
  const roles = ["leader", "saver", "trader", "outsider"];
  const teams = Array.from({length:n}, (_,i)=>newTeam(i, roles[i % roles.length]));
  const poolBefore = sum(teams.map(t=>t.balance));
  const claims = Array.from({length:POINTS}, (_,i)=>({
    id:i, reward: rand() < 0.12 ? int(12,20) : int(5,10),
  }));
  // Random order and allocation model an assault game, not a linear level sequence.
  for (const point of claims) {
    const eligible = teams;
    const claimant = eligible[int(0, eligible.length-1)];
    claimant.balance += point.reward;
    claimant.earned += point.reward;
  }

  for (const t of teams) {
    if (t.strategy === "leader") {
      // High-spending strategy: purchase the most expensive available information twice.
      spend(t, 18); spend(t, 12);
    } else if (t.strategy === "trader") {
      // Trade strategy: no capital creation; a small voluntary transfer to a partner.
      const partner = teams[(t.id+1)%teams.length];
      if (partner.strategy !== "trader") transfer(t, partner, Math.min(5, Math.max(0,t.balance-20)));
    } else if (t.strategy === "outsider") {
      // Low-resource team spends on one low-cost check only when affordable.
      if (t.balance >= 8) spend(t, 8);
    }
    // saver deliberately makes no purchases.
  }

  // Coalition is a permitted strategy: three teams may pool capital into one member.
  if (teams.length >= 6) {
    const coalition = teams.slice(-3);
    const target = coalition[0];
    for (const donor of coalition.slice(1)) transfer(donor, target, Math.min(15, Math.max(0,donor.balance-10)));
  }

  const poolAfter = sum(teams.map(t=>t.balance));
  const earned = sum(teams.map(t=>t.earned));
  const spent = sum(teams.map(t=>t.spent));
  const sent = sum(teams.map(t=>t.sent));
  const received = sum(teams.map(t=>t.received));
  const invariant = poolAfter === poolBefore + earned - spent;
  const teamLedgerInvariant = teams.every(t =>
    t.balance === START + t.earned + t.received - t.sent - t.spent
  );
  const transferInvariant = sent === received;
  const nonNegativeBalances = teams.every(t => Number.isSafeInteger(t.balance) && t.balance >= 0);
  return { teams, poolBefore, poolAfter, earned, spent, invariant,
    teamLedgerInvariant, transferInvariant, nonNegativeBalances };
}

const all = Array.from({length:RUNS}, (_,i)=>simulate(0x343000+i));
const finalPools = all.map(x=>x.poolAfter);
const teamBalances = all.flatMap(x=>x.teams.map(t=>t.balance));
const strategyRows = ["leader","saver","trader","outsider"].map(strategy=>{
  const rows=all.flatMap(x=>x.teams.filter(t=>t.strategy===strategy));
  return {strategy, n:rows.length, avgFinal:mean(rows.map(t=>t.balance)), avgSpent:mean(rows.map(t=>t.spent)),
    avgEarned:mean(rows.map(t=>t.earned)), avgPurchases:mean(rows.map(t=>t.purchases))};
});
const failures=all.filter(x=>!x.invariant).length;
const teamLedgerFailures=all.filter(x=>!x.teamLedgerInvariant).length;
const transferFailures=all.filter(x=>!x.transferInvariant).length;
const invalidBalances=all.filter(x=>!x.nonNegativeBalances).length;
const report={
  status:"SYNTHETIC_MODEL_NOT_GAME_BALANCE_APPROVAL",
  assumptions:{runs:RUNS, pointsPerRun:POINTS, teams:"6–10", startingBalancePerTeam:START,
    rewardPerClaim:"5–10 units; 12% of point events use 12–20 units",
    purchaseBehavior:"leader buys 18+12; outsider buys 8 if affordable; saver buys none; trader transfers; final three teams pool assets"},
  aggregate:{invariantFailures:failures, teamLedgerFailures, transferConservationFailures:transferFailures,
    negativeOrUnsafeBalances:invalidBalances, averageTotalEarned:mean(all.map(x=>x.earned)),
    averageTotalSpent:mean(all.map(x=>x.spent)), averageFinalPool:mean(finalPools),
    minFinalPool:Math.min(...finalPools), maxFinalPool:Math.max(...finalPools),
    teamBalanceP10:quantile(teamBalances,.10), teamBalanceMedian:quantile(teamBalances,.50),
    teamBalanceP90:quantile(teamBalances,.90)},
  strategies:strategyRows,
  interpretation:[
    "Transfers and coalition pooling conserve total capital; they only redistribute it.",
    "Purchases destroy capital from the final balance by design; no purchase benefit is converted to score in this model.",
    "This model cannot establish whether a purchase is worthwhile: actual gameplay effects and reward distribution are not yet specified.",
    "The 12% rare-reward frequency and all purchase behavior are stress-test assumptions, not an allocation plan for the 60 points."
  ]
};
console.log(JSON.stringify(report,null,2));
if (failures || teamLedgerFailures || transferFailures || invalidBalances) process.exitCode=1;
