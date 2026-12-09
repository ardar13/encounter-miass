# Encounter read-only source contract

**Status: source contract verified from the public `skrashevich/encx-cli` client source and documentation; not yet verified against `miass.en.cx`.**

## Confirmed data path

The client exposes:

- `encx.New("miass.en.cx", encx.WithEngine(encx.EngineAuto))` — selects legacy ASP.NET or the new REST backend for the domain.
- `Client.Login(ctx, username, password)` — authenticated session.
- `Client.GetGameModel(ctx, gameID)` — reads the current team's game model.

The upstream `encx.GameModel` contains:

- `GameId`
- `TeamId`
- `Levels []LevelSummary`

Each `LevelSummary` contains:

- `LevelId`
- `LevelNumber`
- `IsPassed`
- `Dismissed`

This is the critical confirmation: **the documented model includes a full level-summary array, not only the currently open level**. Therefore the adapter can detect a level's `IsPassed: false → true` transition by comparing successive team-specific snapshots.

Source references:
- https://github.com/skrashevich/encx-cli
- https://github.com/skrashevich/encx-cli/blob/main/encx/types.go
- https://github.com/skrashevich/encx-cli/blob/main/encx/client.go
- https://github.com/skrashevich/encx-cli/blob/main/docs/newengine/README.md

## Engine detection

The upstream client documents `auto` detection using:

`GET https://api.en.cx/sites/domain/{domain}`

- HTTP 200 with a site description means the domain is on the new backend.
- HTTP 404 with `domain_unregistered` means it remains on legacy ASP.NET.
- A network failure is inconclusive and must not be cached as a legacy result.

The adapter should use `EngineAuto`; it must not hard-code the engine.

## Read-only boundary

The integration worker may call only:

1. Login/session establishment.
2. `GetGameModel(gameID)` on a configured interval.

It must not call `SendCode`, `EnterGame`, admin mutation methods, bonus/hint methods, or any other write/action endpoint.

No webhook or push-event subscription has been confirmed in the inspected public client documentation. The safe initial design is polling, with a conservative interval and backoff.

## Event and recovery rules

1. On first successful poll, persist the full snapshot as a baseline. Do not award historical passed levels automatically.
2. On subsequent polls, compare stable `LevelId` values and emit only false-to-true transitions.
3. Keep the existing deterministic idempotency key:
   `encounter:{GameId}:{TeamId}:level:{LevelId}:passed`.
4. Persist the new snapshot only after all derived events have been durably accepted by the receiving system.
5. On timeout, authentication failure, changed GameId/TeamId, missing/added levels, or malformed model, stop event emission and require recovery/re-baselining. Never guess.
6. If a level is passed and then the team changes game or team, treat it as a different stream.
7. Keep the player interface and answer submission entirely inside Encounter. The external service is only a back-office resource ledger.

## Still unverified

- Whether `miass.en.cx` is legacy or new; the domain probe timed out from the available network.
- Whether the specific Encounter account used for the integration can read game #343 and its full team model.
- Whether polling is permitted and reliable at the intended interval under Encounter's terms/rate limits.
- The production Convex receiving contract and exactly-once transaction boundary.
- Whether a read-only polling worker can be hosted continuously without depending on a developer's personal computer.

## Go / no-go

The source contract is sufficient to continue building and testing a dual-engine polling adapter. It is **not** sufficient to enable live scoring. Live activation requires a read-only test against a real Miass account and explicit verification that no Encounter write methods are called.
