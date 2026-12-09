# Encounter author-side read-only inspector

This tool prepares integration before game start using the organiser/author account.

It performs only:
- author login;
- `AdminGetLevels(gameID)` to read the pre-start level manager and stable level IDs;
- `GetGameScenario(gameID)` to read the author scenario export;
- identity/completeness checks between admin level list and scenario export;
- writes a private JSON report locally for a short-lived GitHub Actions artifact.

It does NOT create/edit/delete levels, change settings, deliver/cancel the game, enter as a player, submit answers, request hints, change scores, or contact Convex.

Required environment:
- `ENCOUNTER_DOMAIN=miass.en.cx`
- `ENCOUNTER_GAME_ID=83309`
- `ENCOUNTER_AUTHOR_LOGIN`
- `ENCOUNTER_AUTHOR_PASSWORD`
- optional `AUTHOR_REPORT_PATH`

The report contains scenario tasks, hints and accepted answers. It must not be committed to Git or printed to workflow logs. Keep it as a restricted Actions artifact and delete it when no longer needed. This is a preparatory author-side read, not a player-progress integration test.
