# Encounter read-only poller (prototype)

This worker logs in and calls only `GetGameModel(gameID)` (read-only). It does not submit answers, enter games, request hints, modify game settings, or call Convex.

## Environment

- `ENCOUNTER_DOMAIN` — for example `miass.en.cx`
- `ENCOUNTER_LOGIN` — dedicated Encounter account
- `ENCOUNTER_PASSWORD` — secret; never commit or print it
- `ENCOUNTER_GAME_ID` — numeric game ID
- `POLL_INTERVAL` — optional duration, minimum 15s; default 30s
- `STATE_FILE` — optional local snapshot path
- `OUTBOX_FILE` — optional local JSONL event outbox

## Semantics

- If Encounter returns no levels before the game is available, the worker waits and retries. It does not create an empty baseline or emit events.
- Temporary read errors are logged and retried. Authentication errors stop startup.
- First successful read with levels stores a baseline and emits no historical events.
- Later polls record only `IsPassed=false → true` transitions.
- Game/team identity changes or a changed level set stop the worker (fail closed).
- Events are persisted locally with deterministic idempotency keys before snapshot advancement.
- Existing outbox keys are checked before append, so a retry after an interrupted snapshot write does not create duplicate local rows.
- No automatic re-baseline after ambiguous data; operator must inspect state and re-baseline deliberately.

## Build and tests

```sh
go test ./...
go run .
```

Use a dedicated authorized test account only. The poller is not enabled as a GitHub Action or deployed service. A real Miass read-only test is still required.
