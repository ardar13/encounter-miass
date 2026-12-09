# Encounter read-only poller (multi-account prototype)

This worker authenticates each dedicated account and calls only `GetGameModel(gameID)` (read-only). It does not submit answers, enter games, request hints, modify game settings, or call Convex.

## Environment

- `ENCOUNTER_DOMAIN` — `miass.en.cx`
- `ENCOUNTER_GAME_ID` — numeric game ID (test target: `83309`)
- `ENCOUNTER_ACCOUNTS_JSON` — preferred secret containing a JSON array:
  ```json
  [
    {"alias":"pozorishcha","login":"ACCOUNT_LOGIN","password":"ACCOUNT_PASSWORD","expectedTeamId":12345},
    {"alias":"team-2","login":"SECOND_LOGIN","password":"SECOND_PASSWORD","expectedTeamId":23456}
  ]
  ```
  `expectedTeamId` is optional during initial discovery; set it after the actual Encounter TeamId is confirmed. Never commit this JSON or print it in logs.
- Legacy single-account fallback: `ENCOUNTER_LOGIN` and `ENCOUNTER_PASSWORD`.
- `POLL_INTERVAL` — optional duration, minimum 15s; default 30s.
- `POLL_ONCE=true` — perform one read per configured account and exit; used by the manual GitHub workflow.
- `STATE_DIR` / `OUTBOX_DIR` — optional local directories.

## Safety and semantics

- Accounts are isolated by alias: each gets its own authenticated client, state snapshot and JSONL outbox.
- Aliases are restricted to letters, digits, underscore and hyphen; duplicate aliases are rejected.
- If Encounter returns no levels before the game is available, the worker waits and retries without creating a baseline.
- Temporary read errors are retried; authentication and identity/configuration errors stop the worker.
- First successful read with levels stores a baseline and emits no historical events.
- Later polls record only `IsPassed=false → true` transitions.
- Game/team identity changes or a changed level set stop the worker (fail closed).
- Deterministic idempotency keys and outbox deduplication prevent duplicate local rows after a retry.
- Events remain local staging data. No points are awarded and no Convex write is made.

## Build and tests

```sh
go test ./...
go run .
```

This prototype is not yet a live service or scheduled GitHub Action. A real Miass read-only test is required before any downstream scoring integration.
