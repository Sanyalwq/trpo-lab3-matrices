# PokéArena API — лабораторные работы №4–№5 по ТРПО

REST API сервиса **PokéArena** (каталог покемонов и их тренеров) на Node.js + Express + PostgreSQL.
Реализован в том же репозитории, что и лабораторная работа №3; сервис матриц из ЛР3 (вариант 6)
сохранён и доступен по адресам `/api/v1/matrices/operations`.

> Предметная область: каталог покемонов и их тренеров (ТЗ: Соболевский Роман, вариант 21–19).
> Документация API: Swagger UI — `/docs`, спецификация — `openapi.yaml` (также `/openapi.yaml`, `/openapi.json`).

## Стек

| Компонент | Назначение |
|---|---|
| Node.js 20.12+ (проверено 24.19.0) | серверная платформа, ES-модули |
| Express 5 | HTTP-сервер, маршрутизация, middleware |
| PostgreSQL 13+ (проверено 19.0) | база данных PokéArena |
| `pg` | драйвер PostgreSQL, пул соединений, транзакции |
| `bcryptjs` | хэширование паролей |
| `swagger-ui-express` + `yaml` | Swagger UI по `openapi.yaml` |
| `node:test` | встроенный тест-раннер |

## Структура проекта

```
trpo-lab3-matrices/
├── db/
│   ├── create_database.sql   # CREATE DATABASE pokearena (один раз)
│   ├── schema.sql            # таблицы, ограничения, индексы, триггеры updated_at
│   └── seed.sql              # 18 стихий, 324 пары эффективности, виды, статусы, пресеты, демо-данные
├── scripts/
│   ├── db-create.js          # npm run db:create: пересоздаёт пустую базу данных (DROP + CREATE)
│   ├── db-deploy.js          # npm run db:deploy: применяет schema.sql + seed.sql
│   └── db-inspect.js         # npm run db:inspect: показывает таблицы, учётные записи, покемонов, тренировки
├── src/
│   ├── app.js                # сборка Express: PokéArena + ЛР3 + Swagger + обработчик ошибок
│   ├── db.js                 # пул pg, транзакции tx(), журнал операций ЛР3
│   ├── errors.js             # ApiError и единый формат ошибок
│   ├── matrix.js             # ЛР3, вариант 6: сумма и произведение матриц
│   ├── server.js             # точка входа
│   └── pokearena/
│       ├── logic.js          # боевой рейтинг, статусы, тренировки, покрытие стихий
│       ├── middleware.js     # authenticate/requireAuth, requireRole (403), rateLimit (429)
│       └── routes.js         # 31 endpoint PokéArena
├── test/                     # модульные и HTTP-тесты (node:test)
├── openapi.yaml              # OpenAPI 3.0.3: все endpoint-ы, схемы, коды ошибок
├── .env.example
└── package.json
```

## Быстрый запуск

```bash
git clone https://github.com/Sanyalwq/trpo-lab3-matrices.git
cd trpo-lab3-matrices
npm install
copy .env.example .env            # Windows; в Git Bash: cp .env.example .env

# 1. Пересоздать пустую базу данных pokearena (DROP + CREATE; или psql -U postgres -f db/create_database.sql)
npm run db:create

# 2. Создать таблицы и наполнить данными (скрипты идемпотентны)
npm run db:deploy

# 3. Запустить сервер
npm start
```

Сервер: <http://localhost:3000>, Swagger UI: <http://localhost:3000/docs>, `openapi.yaml`: <http://localhost:3000/openapi.yaml>.
Для подключения к внешней облачной БД задайте `DATABASE_SSL=true`.

### Локальный запуск для демонстрации (Windows)

Если PostgreSQL установлен (или используется локальный кластер), порядок команд в терминале такой:

```powershell
# 1. Запустить сервер PostgreSQL (пример для кластера в C:\Stud\video\pgdata_demo)
pg_ctl -D C:\Stud\video\pgdata_demo -l C:\Stud\video\pg.log start

# 2. Пересоздать пустую базу и применить SQL-скрипты
npm run db:create
npm run db:deploy

# 3. Запустить сервер (окно оставить открытым)
npm start

# 4. В другом окне: проверить тесты и содержимое БД
npm test
npm run db:inspect

# 5. Остановка: Ctrl+C в окне сервера, затем
pg_ctl -D C:\Stud\video\pgdata_demo stop
```

Для демонстрации middleware 429 в `.env` можно задать небольшие значения, например
`RATE_LIMIT_WINDOW_MS=15000` и `RATE_LIMIT_MAX=15` (по умолчанию 60000 мс и 100 запросов на IP).

### SQL-скрипты развёртывания БД

* `db/create_database.sql` — создание базы данных `pokearena`;
* `db/schema.sql` — 8 таблиц предметной области PokéArena (`accounts`, `types`, `type_effectiveness`,
  `species`, `pokemon_statuses`, `training_intensities`, `pokemon`, `trainings`), служебная
  `audit_log` и сохранённая таблица ЛР3 `matrix_operations`, ограничения целостности, индексы,
  триггеры автоматического обновления `updated_at`;
* `db/seed.sql` — справочник из 18 стихий, полная матрица эффективности 18×18 (324 пары, VI поколение),
  виды покемонов, статусы, пресеты тренировок, демо-учётные записи, покемоны и журнал тренировок.

Проверить содержимое БД (сводку по таблицам, учётные записи, покемонов, тренировки и `audit_log`):
`npm run db:inspect` (читает `DATABASE_URL` из `.env`; для разовой проверки другой БД можно задать
`$env:DATABASE_URL="postgresql://..."`, для внешней БД с SSL — `$env:DATABASE_SSL="true"`).

## Учётные записи (демо-данные)

| Роль | Email | Пароль | Регион |
|---|---|---|---|
| Администратор | `admin@poke.example` | `Admin12345!` | Минск |
| Оператор | `curator@poke.example` | `Curator12345!` | Минск |
| Пользователь | `ivanov@poke.example` | `Trainer12345!` | Минск |
| Пользователь | `petrova@poke.example` | `Trainer12345!` | Гомель |

Пароли в БД не хранятся — только bcrypt-хэши. После входа сервер включает `is_logged_in = true`
и возвращает `id` учётной записи, который передаётся в заголовке `X-User-Id` защищённых методов.

## Аутентификация и middleware

* `X-User-Id` — UUID учётной записи с активным входом (`is_logged_in = true`, `is_blocked = false`).
* **`requireRole(...)`** — middleware **403 FORBIDDEN**: пропускает только роль из списка
  (например, `OPERATOR`, `ADMIN` для методов `/operator/*`, `ADMIN` для `/admin/*`), иначе возвращает
  `{"error":{"code":"FORBIDDEN",...}}` со статусом 403.
* **`rateLimit()`** — middleware **429 TOO MANY REQUESTS**: ручная реализация ограничения частоты
  запросов (скользящее окно в памяти по IP клиента; по умолчанию 100 запросов за 60 секунд,
  настраивается `RATE_LIMIT_MAX` и `RATE_LIMIT_WINDOW_MS`). При превышении возвращает 429
  `TOO_MANY_REQUESTS`, заголовки `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`.

## Реализованные endpoint-ы (31 операция ТЗ + сервис ЛР3)

| № | Метод и путь | Назначение | Роли |
|---|---|---|---|
| 1 | `POST /api/v1/auth/login` | Авторизация | Гость |
| 2 | `POST /api/v1/auth/register` | Регистрация | Гость |
| 3 | `POST /api/v1/auth/confirm-email` | Подтверждение email | Гость |
| 4 | `POST /api/v1/auth/password-reset` | Восстановление пароля | Гость |
| 5 | `GET /api/v1/account` | Своя учётная запись | USER, OPERATOR, ADMIN |
| 6 | `POST /api/v1/auth/logout` | Выход | USER, OPERATOR, ADMIN |
| 7 | `GET /api/v1/types` | Стихии и таблица эффективности | Все |
| 8 | `GET /api/v1/pokemon` | Каталог: поиск, фильтры, пагинация | Все |
| 9 | `GET /api/v1/pokemon/{id}` | Карточка покемона | Все |
| 10 | `GET /api/v1/pokemon/{id}/rating` | Боевой рейтинг | Все |
| 11 | `GET /api/v1/trainers/{id}` | Публичный профиль тренера | Все |
| 12 | `GET /api/v1/leaderboard` | Лидерборд | Все |
| 13 | `GET /api/v1/leaderboard/{trainerId}` | Позиция тренера | Все |
| 14 | `GET /api/v1/trainers/{id}/coverage` | Покрытие стихий команды | Все |
| 15 | `GET /api/v1/pokemon/my` | Свои покемоны | USER, OPERATOR, ADMIN |
| 16 | `POST /api/v1/pokemon` | Создание карточки | USER, OPERATOR, ADMIN |
| 17 | `PATCH /api/v1/pokemon/{id}` | Редактирование своей карточки | владелец |
| 18 | `DELETE /api/v1/pokemon/{id}` | Удаление своей карточки | владелец |
| 19 | `POST /api/v1/pokemon/{id}/train` | Тренировка (LIGHT/MEDIUM/HARD) | владелец |
| 20 | `POST /api/v1/pokemon/{id}/rest` | Отдых (−15 стресса, +10 здоровья, раз в 2 часа) | владелец |
| 21 | `GET /api/v1/pokemon/{id}/status` | Статус покемона и `canTrain` | USER, OPERATOR, ADMIN |
| 22 | `GET /api/v1/leaderboard/me` | Своя позиция в лидерборде | USER, OPERATOR, ADMIN |
| 23 | `GET /api/v1/account/stats` | Личная статистика тренера | USER, OPERATOR, ADMIN |
| 24 | `PATCH /api/v1/operator/pokemon/{id}` | Редактирование чужой карточки (журнал `audit_log`) | OPERATOR, ADMIN |
| 25 | `POST /api/v1/operator/pokemon/{id}/unpublish` | Снятие карточки с публикации | OPERATOR, ADMIN |
| 26 | `PATCH /api/v1/operator/trainers/{id}` | Ник/регион тренера | OPERATOR, ADMIN |
| 27 | `GET /api/v1/admin/trainers` | Все учётные записи с контактами | ADMIN |
| 28 | `POST /api/v1/admin/operators` | Создание Оператора | ADMIN |
| 29 | `PATCH /api/v1/admin/operators/{id}` | Редактирование Оператора (ник, роль, блокировка) | ADMIN |
| 30 | `POST /api/v1/admin/accounts/{id}/block` | Блокировка/разблокировка учётной записи | ADMIN |
| 31 | `DELETE /api/v1/admin/{entity}/{id}` | Удаление покемона/тренера (`entity` = `pokemon`/`trainer`) | ADMIN |
| ЛР3 | `POST/GET /api/v1/matrices/operations` | Сумма и произведение матриц (вариант 6), журнал операций | Все |

### Бизнес-логика

* **Боевой рейтинг покемона** = `round(уровень × 10 × (здоровье / 100) × (1 − стресс / 200))`.
  При стрессе ≥ 80 покемон «устал» (`tired = true`) и в рейтинг тренера не входит.
* **Статус** вычисляется правилами: `INJURED` при здоровье ≤ 20, `TIRED` при стрессе ≥ 80, иначе `OK`
  (`RESTING` — статус справочника); тренировка запрещена при здоровье ≤ 20 или стрессе ≥ 80.
* **Тренировка**: `LIGHT` +5 опыта/+3 стресса/−2 здоровья, `MEDIUM` +12/+8/−5, `HARD` +25/+18/−10;
  каждые 100 опыта повышают уровень на 1 (не выше 100), остаток сохраняется; запись пишется в `trainings`.
* **Отдых**: −15 стресса, +10 здоровья, не чаще одного раза в 2 часа (`last_rest_at`).
* **Покрытие стихий**: `covered` — стихии, которые команда бьёт на ×2; `vulnerable` — стихии, которые
  бьют команду на ×2; `bonus = 1 + 0,02·covered − 0,01·vulnerable`.
* **Рейтинг тренера** = `round(сумма боевых рейтингов активных покемонов × bonus)`; лидерборд
  пересчитывается при каждом запросе, сортировка по рейтингу, фильтры `region` и `type`.
* Изменения Оператора/Администратора фиксируются в `audit_log`.

## Формат ошибок

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Переданные данные не прошли проверку",
    "details": [{ "field": "email", "message": "Некорректный формат email" }]
  }
}
```

Коды: `VALIDATION_ERROR` (400), `INVALID_CREDENTIALS` / `UNAUTHORIZED` (401), `ALREADY_AUTHENTICATED` /
`EMAIL_NOT_CONFIRMED` / `ACCOUNT_BLOCKED` / `FORBIDDEN` (403), `ACCOUNT_NOT_FOUND` / `POKEMON_NOT_FOUND` /
`SPECIES_NOT_FOUND` (404), `EMAIL_ALREADY_EXISTS` / `EMAIL_ALREADY_CONFIRMED` / `POKEMON_EXHAUSTED` /
`POKEMON_HAS_TRAINING_TODAY` / `REST_COOLDOWN` (409), `TOO_MANY_REQUESTS` (429), `INTERNAL_ERROR` (500).
Полное описание — в `openapi.yaml` и в Swagger UI.

## Развёртывание (ЛР5)

### Вариант 1 — Render (тариф Free, рекомендуется)

В репозитории лежит `render.yaml` (Blueprint): он создаёт бесплатный PostgreSQL `pokearena-db`
и веб-сервис `pokearena-api` (Node.js), связывает `DATABASE_URL` и запускает команду
`npm run db:deploy && npm start` (при каждом деплое идемпотентно применяются `db/schema.sql`
и `db/seed.sql` с демо-данными и учётными записями).

1. Открыть <https://render.com/deploy?repo=https://github.com/Sanyalwq/trpo-lab3-matrices>
   (или в панели Render: **New + → Blueprint** и выбрать репозиторий `trpo-lab3-matrices`).
2. Подтвердить создание сервисов (тариф Free, регион Frankfurt).
3. Дождаться окончания деплоя. Публичные адреса:
   * API: `https://<имя-сервиса>.onrender.com` (например, `https://pokearena-api.onrender.com`);
   * Swagger UI: `https://<имя-сервиса>.onrender.com/docs`;
   * спецификация: `https://<имя-сервиса>.onrender.com/openapi.yaml`, `/openapi.json`;
   * проверка состояния: `https://<имя-сервиса>.onrender.com/api/v1/health`.
4. Учётные записи из `db/seed.sql` доступны сразу после первого деплоя (см. таблицу выше):
   Администратор — `admin@poke.example` / `Admin12345!`, Оператор — `curator@poke.example` / `Curator12345!`,
   Пользователи — `ivanov@poke.example` и `petrova@poke.example` / `Trainer12345!`.

Ограничения тарифа Free: веб-сервис «засыпает» через 15 минут без запросов и просыпается за ~30 секунд
при первом обращении; бесплатный PostgreSQL Render действует ограниченный период (по условиям Render).
Сервис доступен без VPN.

### Вариант 2 — Docker / Docker Compose (локально или на Koyeb и др.)

```bash
docker compose up --build -d
# API: http://localhost:3000, Swagger UI: http://localhost:3000/docs
```

`docker-compose.yml` поднимает PostgreSQL 16 (`db`) и API (`api`), автоматически применяет SQL-скрипты.
Для Koyeb используется `Dockerfile`: в настройках сервиса нужно задать `DATABASE_URL` на внешнюю
PostgreSQL (например, Neon/Supabase/Render) и `DATABASE_SSL=true`; сборка и запуск выполняются из репозитория.

### Переменные окружения

| Переменная | Назначение |
|---|---|
| `PORT` | порт HTTP-сервера (платформа задаёт сама) |
| `DATABASE_URL` | строка подключения PostgreSQL |
| `DATABASE_SSL` | `true` для внешней облачной БД с обязательным SSL |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX` | настройки ручного middleware 429 (по умолчанию 60000 мс и 100 запросов на IP) |

## Тесты

```bash
npm test
```

35 тестов: модульные тесты матриц (ЛР3) и HTTP-тесты сервиса матриц, а также модульные тесты
бизнес-логики PokéArena (боевой рейтинг, статусы, тренировка, отдых, покрытие стихий и бонус).
