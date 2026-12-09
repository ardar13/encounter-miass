# Encounter → Convex: изолированный тест адаптера

## Назначение

Адаптер сравнивает два read-only снимка Encounter `GameModel` и формирует события `EncounterLevelPassed` только для уровней, которые сменили `IsPassed: false` на `true`.

**Важно:** upstream-клиент `encx-cli` документирует единый клиент для старого ASP.NET и нового REST-движка. В его `GameModel` есть `GameId`, `TeamId` и полный массив `Levels`; элементы `LevelSummary` содержат `LevelId`, `LevelNumber`, `IsPassed`, `Dismissed`. Это подтверждает, что модель данных адаптера соответствует публичному контракту клиента.

Подробный источник, границы read-only доступа и нерешённые вопросы: [SOURCE_CONTRACT.md](./SOURCE_CONTRACT.md).

## Запуск тестов

Требуется Node.js 20 или новее. Из этой папки:

```sh
npm test
npm run diff
```

## Контракт события (предварительный)

```json
{
  "eventType": "EncounterLevelPassed",
  "source": "encounter-readonly-adapter",
  "gameId": 424242,
  "teamId": 5150,
  "levelId": 101,
  "levelNumber": 1,
  "idempotencyKey": "encounter:424242:5150:level:101:passed",
  "observedAt": "ISO-8601 timestamp"
}
```

Идемпотентный ключ строится из GameId + TeamId + LevelId + факта прохождения. Повторная доставка одного события должна приводить к одному зачислению находки на стороне Convex.

## Границы текущего этапа

- Адаптер не подключается к реальной игре или Convex.
- Нет учётных данных, сетевых вызовов и изменений Encounter.
- Входные fixtures синтетические, но структура полей соответствует публичным типам upstream-клиента.
- Первый снимок должен стать базовой точкой; нельзя автоматически начислять награды за старые прохождения.
- При изменении состава уровней, GameId или TeamId адаптер останавливается и требует полной синхронизации.
- Тест mock-сервера не является тестом live-интеграции с Миассом.

## Следующий этап

Реализовать отдельный read-only poller на Go с upstream-клиентом `encx`, режимом `EngineAuto` и вызовом только `Login` + `GetGameModel`. Перед включением начисления провести ручную проверку на реальной тестовой команде. Никаких `SendCode`, `EnterGame` или admin write-методов.
