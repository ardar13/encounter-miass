import { readFile } from "node:fs/promises";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function levelMap(snapshot) {
  const levels = snapshot.Levels ?? [];
  return new Map(levels.map((level) => [String(level.LevelId), level]));
}

/**
 * Converts two read-only Encounter GameModel snapshots into idempotent
 * LevelPassed events. This phase deliberately has no credentials, network
 * calls, Convex writes, or live-game integration.
 */
export function diffSnapshots(before, after) {
  for (const field of ["GameId", "TeamId"]) {
    assert(Number.isInteger(before[field]) && before[field] > 0, `before.${field} missing`);
    assert(Number.isInteger(after[field]) && after[field] > 0, `after.${field} missing`);
    assert(before[field] === after[field], `${field} changed between snapshots`);
  }

  const oldLevels = levelMap(before);
  const newLevels = levelMap(after);
  const events = [];

  assert(oldLevels.size === (before.Levels ?? []).length, "duplicate LevelId in before snapshot");
  assert(newLevels.size === (after.Levels ?? []).length, "duplicate LevelId in after snapshot");
  for (const levelId of oldLevels.keys()) {
    assert(newLevels.has(levelId), `level ${levelId} disappeared; full resync required`);
  }

  for (const [levelId, current] of newLevels) {
    const prior = oldLevels.get(levelId);
    assert(prior, `new level ${levelId} appeared; full resync required`);
    if (prior.IsPassed === true || current.IsPassed !== true) continue;

    const levelNumber = Number(current.LevelNumber);
    assert(Number.isInteger(levelNumber) && levelNumber > 0, `invalid level number for ${levelId}`);

    events.push({
      eventType: "EncounterLevelPassed",
      source: "encounter-readonly-adapter",
      gameId: after.GameId,
      teamId: after.TeamId,
      levelId: Number(levelId),
      levelNumber,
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
