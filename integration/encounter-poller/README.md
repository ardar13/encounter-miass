# Encounter read-only poller (prototype)

This worker logs in and calls only `GetGameModel(gameID)` (GET/read). It does not submit answers, enter games, request hints, modify game settings, or call Convex.

## Environment

- `ENCOUNTER_DOMAIN` — for example `miass.en.cx`
- `ENCOUNTER_LOGIN` — dedicated Encounter account
- `ENCOUNTER_PASSWORD` — secret; never commit or print it
- `ENCOUNTER_GAME_ID` — numeric game ID
- `POLL_INTERVAL` — optional duration, minimum 15 seconds; default 30s
- `STATE_FILE` — optional local snapshot path
- `OUTBOX_FILE` — optional local JSONL event outbox

## Semantics

- First successful read stores a baseline and emits no historical events.
- Later polls record only `IsPassed=false → true` transitions.
- Game/team identity changes or a changed level set stop the worker (fail closed).
- Events are persisted locally with deterministic idempotency keys before snapshot advancement.
- No automatic retry after ambiguous data; operator must inspect state and re-baseline deliberately.

## Build and tests

```sh
go test ./...
go run .
```

Use a dedicated authorized test account only. The poller is not enabled as a GitHub Action or deployed service. A real Miass read-only test is still required. The JSONL outbox is a local staging artifact, not a live reward ledger or Convex integration.