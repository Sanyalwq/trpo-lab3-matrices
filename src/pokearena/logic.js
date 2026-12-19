/**
 * Чистая бизнес-логика PokéArena: рейтинги, статусы, покрытие стихий.
 * Не зависит от Express и PostgreSQL — легко тестируется.
 */

/** Боевой рейтинг покемона: уровень × 10 × (здоровье / 100) × (1 − стресс / 200). */
export function battleRating(level, health, stress) {
  return Math.round(level * 10 * (health / 100) * (1 - stress / 200));
}

export function isTired(stress) {
  return stress >= 80;
}

/** Статус по правилам: травмирован при здоровье ≤ 20, устал при стрессе ≥ 80, иначе в форме. */
export function deriveStatus(health, stress) {
  if (health <= 20) return 'INJURED';
  if (stress >= 80) return 'TIRED';
  return 'OK';
}

/** Тренировка разрешена, пока здоровье выше 20 и стресс ниже 80. */
export function canTrain(health, stress) {
  return health > 20 && stress < 80;
}

/**
 * Применяет пресет тренировки к покемону.
 * Каждые 100 опыта повышают уровень на 1 (не выше 100), остаток опыта сохраняется.
 *
 * @param {{level:number, experience:number, health:number, stress:number}} pokemon
 * @param {{experience:number, stress:number, health:number}} preset
 */
export function applyTraining(pokemon, preset) {
  let level = pokemon.level;
  let experience = pokemon.experience + preset.experience;

  while (experience >= 100 && level < 100) {
    experience -= 100;
    level += 1;
  }
  if (level >= 100) {
    experience = Math.min(experience, 99);
  }

  const health = Math.max(0, pokemon.health - preset.health);
  const stress = Math.min(100, pokemon.stress + preset.stress);

  return {
    level,
    experience,
    health,
    stress,
    status: deriveStatus(health, stress),
  };
}

/** Применяет отдых: −15 стресса, +10 здоровья (в пределах 0…100). */
export function applyRest(pokemon) {
  const health = Math.min(100, pokemon.health + 10);
  const stress = Math.max(0, pokemon.stress - 15);
  return { health, stress, status: deriveStatus(health, stress) };
}

/**
 * Покрытие и уязвимость команды по таблице эффективности.
 *
 * @param {string[]} typeCodes объединение стихий покемонов команды
 * @param {{code:string, sortOrder:number}[]} types справочник стихий в порядке вывода
 * @param {Map<string, number>} effectiveness ключ "ATTACKER|DEFENDER" → множитель
 */
export function coverageForTypes(typeCodes, types, effectiveness) {
  const team = new Set(typeCodes);
  const ordered = [...types].sort((a, b) => a.sortOrder - b.sortOrder);
  const covered = [];
  const vulnerable = [];

  for (const defender of ordered) {
    // стихия покрыта, если хотя бы одна атакующая стихия команды бьёт её на ×2
    for (const attacker of team) {
      if ((effectiveness.get(`${attacker}|${defender.code}`) ?? 1) >= 2) {
        covered.push(defender.code);
        break;
      }
    }
  }

  for (const attacker of ordered) {
    // стихия уязвима, если хотя бы одну стихию команды она бьёт на ×2
    for (const defender of team) {
      if ((effectiveness.get(`${attacker.code}|${defender}`) ?? 1) >= 2) {
        vulnerable.push(attacker.code);
        break;
      }
    }
  }

  const bonus = Number((1 + 0.02 * covered.length - 0.01 * vulnerable.length).toFixed(2));
  return { covered, vulnerable, bonus };
}

/**
 * Сводка по тренеру: усталые покемоны (стресс ≥ 80) в рейтинг и покрытие не входят.
 *
 * @param {{level:number, health:number, stress:number, type1:string, type2:string|null}[]} pokemon
 */
export function trainerSummary(pokemon, types, effectiveness) {
  const active = pokemon.filter((p) => !isTired(p.stress));
  const totalRating = active.reduce((sum, p) => sum + battleRating(p.level, p.health, p.stress), 0);

  const typeCodes = new Set();
  for (const p of active) {
    if (p.type1) typeCodes.add(p.type1);
    if (p.type2) typeCodes.add(p.type2);
  }

  const { covered, vulnerable, bonus } = coverageForTypes([...typeCodes], types, effectiveness);
  const teamRating = Math.round(totalRating * bonus);

  return {
    pokemonCount: pokemon.length,
    activeCount: active.length,
    totalRating,
    covered,
    vulnerable,
    bonus,
    teamRating,
  };
}
