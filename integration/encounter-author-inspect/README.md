# Encounter author-side read-only inspector

This tool prepares integration before game start using the organiser/author account.

It performs read-only requests only:
- author login;
- `AdminGetLevels(gameID)` and `GetGameScenario(gameID)`;
- for every level: `AdminGetComment`, `AdminGetLevelSettings`;
- task IDs and task bodies via `AdminGetTaskIds` / `AdminGetTask`;
- hint IDs and hint bodies via `AdminGetHintIds` / `AdminGetHint`;
- bonus IDs and bonus details via `AdminGetBonusIds` / `AdminGetBonus`;
- sector names, IDs and accepted answers via `AdminGetSectorAnswers`;
- message IDs and message bodies via `AdminGetMessageIds` / `AdminGetMessage`;
- records per-method read errors instead of silently treating inaccessible data as empty;
- writes a private JSON report locally for a short-lived GitHub Actions artifact.

The current inspector is read-only. It does NOT create/edit/delete levels, tasks, hints, bonuses, sectors or messages; change settings; deliver/cancel the game; enter as a player; submit answers; request hints; change scores; or contact Convex.

Known limitation: current read methods do not enumerate all uploaded/embedded media assets or whole-game bonuses. The report marks asset enumeration as unsupported; zero discovered assets must not be interpreted as proof that no media exists in Encounter.

Required environment:
- `ENCOUNTER_DOMAIN=miass.en.cx`
- `ENCOUNTER_GAME_ID=83309`
- `ENCOUNTER_AUTHOR_LOGIN`
- `ENCOUNTER_AUTHOR_PASSWORD`
- optional `AUTHOR_REPORT_PATH`

Never commit the JSON snapshot, credentials, cookies, tokens, HAR files or raw session data. Keep the report as a restricted Actions artifact with short retention. This is a preparatory author-side read, not a player-progress integration test.


## Current source selected for the "12 chairs" test
- Domain: `miass.en.cx`
- Game ID: `83309`
- Game title supplied by the organizer: `Ардарство`

This is the Miass game ID `83309`, used only for explicitly triggered read-only inspection. The workflow verifies that the game appears in the organiser game list, then reads its levels and scenario data. It does not create, edit, delete, clone, deliver or launch a game. Never point this workflow at another game without explicit approval.
