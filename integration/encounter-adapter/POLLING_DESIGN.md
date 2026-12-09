# Read-only Encounter polling worker — implementation plan

## Purpose

Observe each configured Encounter team and translate newly passed levels into idempotent internal events. Players continue to use Encounter for the entire game flow. This worker is an organizer/back-office integration only.

## Confirmed upstream API shape

```go
client := encx.New("miass.en.cx") // EngineAuto by default
login, err := client.Login(ctx, username, password)
model, err := client.GetGameModel(ctx, gameID)
```

The GameModel includes GameId, TeamId and Levels []LevelSummary; each summary includes LevelId, LevelNumber, IsPassed, Dismissed. The client supports both Encounter engines behind this interface.

## Worker lifecycle

1. Read domain, game ID, polling interval, and Encounter credentials from environment/secret storage. Never put credentials in source code, fixtures, GitHub logs, or browser code.
2. Create the client with automatic engine selection.
3. Authenticate once; if the session expires, re-authenticate with bounded retries.
4. Fetch GetGameModel(gameID). Verify that returned GameId matches the configured game and TeamId is positive.
5. On first successful poll, persist the complete level-summary snapshot as baseline. No historical rewards are emitted.
6. On each later poll, compare by LevelId. Emit an event only for IsPassed=false → true.
7. Send events to the private receiving service using an idempotency key. Acknowledge and persist the new snapshot only after the receiver confirms durable acceptance.
8. On any ambiguous condition, stop awarding events and raise an operational alert. Do not silently reset baseline.

## Polling cadence

No webhook/push event contract has been confirmed in the inspected public documentation. Polling is therefore the current candidate, not a confirmed Encounter-supported integration feature.

Start with a conservative 30-second interval for a controlled test, then verify platform rules and server responses before selecting a production interval. Add exponential backoff on network errors and HTTP 429/5xx. Do not parallelize requests for one team.

## Required persistence

Per Encounter team stream:

- Encounter domain
- GameId and TeamId
- Engine mode actually selected by the client (diagnostic only)
- Last successful poll timestamp
- Last complete GameModel level snapshot
- Event outbox with idempotency key, payload, delivery status and retry count
- Last acknowledged snapshot version

The outbox and snapshot update must be transactional or recoverable. A crash after sending but before recording acknowledgment must safely replay the same idempotency key.

## Convex integration boundary

The current Convex schema has team inventory/claims and a leaderboard, but no Encounter event inbox or mapping from Encounter TeamId to internal team ID. Do not award loot or score directly from the poller until these are designed.

Required next backend changes (not yet implemented):

- explicit mapping: Encounter TeamId ↔ internal team ID;
- private authenticated mutation/action to ingest Encounter events;
- unique index or durable dedupe record on idempotency key;
- atomic event acceptance + resource ledger update;
- admin visibility for connection status, last poll and rejected events.

The current claimObject field-code flow remains independent. Encounter progress must not automatically claim a physical object unless the game rules explicitly map that level to a reward.

## Safety and go-live gates

- No calls to SendCode, EnterGame, admin writes, hint/bonus actions or any endpoint that changes Encounter state.
- Real Miass domain and test account must be verified with read-only requests.
- Verify that the returned Levels array is stable and team-specific during a real test game.
- Confirm Encounter rate limits/terms before production polling.
- Run a failure/replay test: timeout, expired session, duplicate delivery, process restart, and new level appearing.
- Live scoring stays disabled until all gates pass.