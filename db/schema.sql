-- =============================================================================
-- PokéArena (ЛР4–ЛР5): схема базы данных PostgreSQL.
-- Скрипт идемпотентный: его можно применять повторно (npm run db:deploy).
-- Порядок применения: schema.sql → seed.sql.
-- =============================================================================

BEGIN;

-- Учётные записи: Пользователь (USER), Оператор (OPERATOR), Администратор (ADMIN).
CREATE TABLE IF NOT EXISTS accounts (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email           varchar(320) NOT NULL UNIQUE CHECK (email = lower(email)),
    password_hash   text NOT NULL,
    display_name    varchar(100) NOT NULL CHECK (length(btrim(display_name)) > 0),
    role            varchar(16) NOT NULL CHECK (role IN ('USER', 'OPERATOR', 'ADMIN')),
    email_confirmed boolean NOT NULL DEFAULT false,
    is_logged_in    boolean NOT NULL DEFAULT false,
    is_blocked      boolean NOT NULL DEFAULT false,
    region          varchar(100) NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Справочник стихий (18 строк).
CREATE TABLE IF NOT EXISTS types (
    code       varchar(16) PRIMARY KEY,
    title      varchar(50) NOT NULL UNIQUE,
    sort_order smallint NOT NULL UNIQUE
);

-- Матрица эффективности: 18 × 18 = 324 пары «атакующая — защищающаяся».
CREATE TABLE IF NOT EXISTS type_effectiveness (
    attacker_code varchar(16) NOT NULL REFERENCES types(code) ON DELETE CASCADE,
    defender_code varchar(16) NOT NULL REFERENCES types(code) ON DELETE CASCADE,
    multiplier    numeric(3, 2) NOT NULL CHECK (multiplier IN (0.00, 0.50, 1.00, 2.00)),
    PRIMARY KEY (attacker_code, defender_code)
);

-- Справочник видов покемонов и их стихий.
CREATE TABLE IF NOT EXISTS species (
    code       varchar(32) PRIMARY KEY,
    title      varchar(100) NOT NULL UNIQUE,
    type1_code varchar(16) NOT NULL REFERENCES types(code) ON DELETE RESTRICT,
    type2_code varchar(16) NULL REFERENCES types(code) ON DELETE RESTRICT,
    CHECK (type2_code IS NULL OR type2_code <> type1_code)
);

-- Справочник статусов покемона (выставляются правилами, вручную недоступны).
CREATE TABLE IF NOT EXISTS pokemon_statuses (
    code       varchar(32) PRIMARY KEY,
    title      varchar(100) NOT NULL UNIQUE,
    sort_order smallint NOT NULL UNIQUE
);

-- Пресеты тренировок: прибавка опыта и стресса, потеря здоровья.
CREATE TABLE IF NOT EXISTS training_intensities (
    code       varchar(32) PRIMARY KEY,
    title      varchar(100) NOT NULL UNIQUE,
    experience smallint NOT NULL CHECK (experience >= 0),
    stress     smallint NOT NULL CHECK (stress >= 0),
    health     smallint NOT NULL CHECK (health >= 0)
);

-- Карточка покемона (основная сущность, принадлежит тренеру-учётной записи).
CREATE TABLE IF NOT EXISTS pokemon (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    species_code varchar(32) NOT NULL REFERENCES species(code) ON DELETE RESTRICT,
    nickname     varchar(100) NULL,
    level        smallint NOT NULL CHECK (level BETWEEN 1 AND 100),
    experience   smallint NOT NULL DEFAULT 0 CHECK (experience BETWEEN 0 AND 99),
    health       smallint NOT NULL DEFAULT 100 CHECK (health BETWEEN 0 AND 100),
    stress       smallint NOT NULL DEFAULT 0 CHECK (stress BETWEEN 0 AND 100),
    status_code  varchar(32) NOT NULL DEFAULT 'OK' REFERENCES pokemon_statuses(code) ON DELETE RESTRICT,
    is_public    boolean NOT NULL DEFAULT true,
    last_rest_at timestamptz NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Журнал тренировок (вторая основная сущность, вложена в карточку).
CREATE TABLE IF NOT EXISTS trainings (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    pokemon_id        uuid NOT NULL REFERENCES pokemon(id) ON DELETE CASCADE,
    intensity_code    varchar(32) NOT NULL REFERENCES training_intensities(code) ON DELETE RESTRICT,
    experience_gained smallint NOT NULL CHECK (experience_gained >= 0),
    stress_gained     smallint NOT NULL CHECK (stress_gained >= 0),
    health_lost       smallint NOT NULL CHECK (health_lost >= 0),
    level_after       smallint NOT NULL CHECK (level_after BETWEEN 1 AND 100),
    created_at        timestamptz NOT NULL DEFAULT now()
);

-- Журнал действий Оператора и Администратора (исправления карточек, блокировки и т.п.).
CREATE TABLE IF NOT EXISTS audit_log (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id   uuid NULL,
    action     varchar(64) NOT NULL,
    entity     varchar(32) NOT NULL,
    entity_id  uuid NULL,
    details    jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Журнал операций сервиса ЛР3 (вариант 6, матрицы) — сохранён в том же проекте.
CREATE TABLE IF NOT EXISTS matrix_operations (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    matrix_a_rows    smallint NOT NULL CHECK (matrix_a_rows BETWEEN 1 AND 50),
    matrix_a_cols    smallint NOT NULL CHECK (matrix_a_cols BETWEEN 1 AND 50),
    matrix_b_rows    smallint NOT NULL CHECK (matrix_b_rows BETWEEN 1 AND 50),
    matrix_b_cols    smallint NOT NULL CHECK (matrix_b_cols BETWEEN 1 AND 50),
    sum_computed     boolean  NOT NULL,
    product_computed boolean  NOT NULL,
    duration_ms      real     NOT NULL CHECK (duration_ms >= 0),
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pokemon_account_idx ON pokemon (account_id);
CREATE INDEX IF NOT EXISTS pokemon_species_idx ON pokemon (species_code);
CREATE INDEX IF NOT EXISTS trainings_pokemon_idx ON trainings (pokemon_id);
CREATE INDEX IF NOT EXISTS trainings_created_idx ON trainings (created_at);
CREATE INDEX IF NOT EXISTS audit_log_created_idx ON audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS type_effectiveness_def_idx ON type_effectiveness (defender_code);
CREATE INDEX IF NOT EXISTS matrix_operations_created_at_idx ON matrix_operations (created_at DESC);

-- Автоматическое обновление updated_at.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_accounts_updated ON accounts;
CREATE TRIGGER trg_accounts_updated
    BEFORE UPDATE ON accounts
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_pokemon_updated ON pokemon;
CREATE TRIGGER trg_pokemon_updated
    BEFORE UPDATE ON pokemon
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
