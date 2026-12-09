import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { diffSnapshots } from "./adapter.mjs";

const before = JSON.parse(await readFile(new URL("./fixtures/state-before.json", import.meta.url)));
const after = JSON.parse(await readFile(new URL("./fixtures/state-after.json", import.meta.url)));

test("emits one event for a newly passed level using the upstream GameModel shape", () => {
  const events = diffSnapshots(before, after);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "EncounterLevelPassed");
  assert.equal(events[0].gameId, 424242);
  assert.equal(events[0].teamId, 5150);
  assert.equal(events[0].levelId, 101);
  assert.equal(events[0].levelNumber, 1);
  assert.equal(events[0].idempotencyKey, "encounter:424242:5150:level:101:passed");
});

test("replaying the same snapshots yields the same idempotency key", () => {
  const first = diffSnapshots(before, after);
  const replay = diffSnapshots(before, after);
  assert.equal(first[0].idempotencyKey, replay[0].idempotencyKey);
});

test("does not emit an event for an unchanged or already-passed level", () => {
  assert.equal(diffSnapshots(after, after).length, 0);
});

test("does not treat a dismissed but unpassed level as passed", () => {
  const prior = { ...before, Levels: before.Levels.map((x) => ({ ...x, Dismissed: false })) };
  const current = { ...prior, Levels: prior.Levels.map((x) => x.LevelId === 101 ? { ...x, Dismissed: true } : x) };
  assert.equal(diffSnapshots(prior, current).length, 0);
});

test("rejects snapshots from different teams", () => {
  assert.throws(() => diffSnapshots(before, { ...after, TeamId: 9999 }), /TeamId changed/);
});

test("rejects snapshots from different games", () => {
  assert.throws(() => diffSnapshots(before, { ...after, GameId: 999 }), /GameId changed/);
});

test("requires a prior snapshot for every level", () => {
  const changed = { ...after, Levels: [...after.Levels, { LevelId: 999, LevelNumber: 4, IsPassed: true }] };
  assert.throws(() => diffSnapshots(before, changed), /full resync required/);
});

test("rejects a snapshot that silently loses a level", () => {
  const changed = { ...after, Levels: after.Levels.slice(1) };
  assert.throws(() => diffSnapshots(before, changed), /disappeared; full resync required/);
});

test("rejects duplicate or malformed level identifiers", () => {
  const duplicate = { ...after, Levels: [...after.Levels, after.Levels[0]] };
  assert.throws(() => diffSnapshots(before, duplicate), /duplicate LevelId/);
  const malformed = { ...after, Levels: after.Levels.map((x) => ({ ...x, IsPassed: "true" })) };
  assert.throws(() => diffSnapshots(before, malformed), /invalid IsPassed/);
});
