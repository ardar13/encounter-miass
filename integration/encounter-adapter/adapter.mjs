import { readFile } from "node:fs/promises";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function levelMap(snapshot, label) {
  const levels = snapshot.Levels ?? [];
  assert(Array.isArray(levels), `${label}.Levels must be an array`);
  const map = new Map();
  for (const level of levels) {
    assert(Number.isInteger(level.LevelId) && level.LevelId > 0, `${label} contains invalid LevelId`);
    assert(Number.isInteger(level.LevelNumber) && level.LevelNumber > 0, `invalid LevelNumber for ${level.LevelId}`);
    assert(typeof level.IsPassed === "boolean", `invalid IsPassed for ${level.LevelId}`);
    assert(typeof level.Dismissed === "boolean" || level.Dismissed === undefined, `invalid Dismissed for ${level.LevelId}`);
    const id = String(level.LevelId);
    assert(!map.has(id), `duplicate LevelId in ${label} snapshot`);
    map.set(id, level);
  }
  return map;
}

/**
 * Converts two read-only Encounter GameModel snapshots into idempotent
 * LevelPassed events. The input follows encx.GameModel / LevelSummary:
 * GameId, TeamId, Levels[{LevelId, LevelNumber, IsPassed, Dismissed}].
 * No credentials, network calls, Convex writes, or live-game integration.
 */
export function diffSnapshots(before, after) {
  for (const field of ["GameId", "TeamId"]) {
    assert(Number.isInteger(before[field]) && before[field] > 0, `before.${field} missing`);
    assert(Number.isInteger(after[field]) && after[field] > 0, `after.${field} missing`);
    assert(before[field] === after[field], `${field} changed between snapshots`);
  }

  const oldLevels = levelMap(before, "before");
  const newLevels = levelMap(after, "after");
  const events = [];

  for (const levelId of oldLevels.keys()) {
    assert(newLevels.has(levelId), `level ${levelId} disappeared; full resync required`);
  }
  for (const levelId of newLevels.keys()) {
    assert(oldLevels.has(levelId), `new level ${levelId} appeared; full resync required`);
  }

  for (const [levelId, current] of newLevels) {
    const prior = oldLevels.get(levelId);
    if (prior.IsPassed === true || current.IsPassed !== true) continue;

    events.push({
      eventType: "EncounterLevelPassed",
      source: "encounter-readonly-adapter",
      gameId: after.GameId,
      teamId: after.TeamId,
      levelId: Number(levelId),
      levelNumber: current.LevelNumber,
      idempotencyKey: `encounter:${after.GameId}:${after.TeamId}:level:${levelId}:passed`,
      observedAt: new Date().toISOString()
    });
  }

  return events;
}

async function main() {
  const [beforePath, afterPath] = process.argv.slice(2);
  assert(beforePath && afterPath, "usage: node adapter.mjs <before.json> <after.json>");
  const before = JSON.parse(await readFile(beforePath, "utf8"));
  const after = JSON.parse(await readFile(afterPath, "utf8"));
  process.stdout.write(JSON.stringify(diffSnapshots(before, after), null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((error) => {
    console.error(`adapter error: ${error.message}`);
    process.exitCode = 1;
  });
}
