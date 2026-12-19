import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyRest,
  applyTraining,
  battleRating,
  canTrain,
  coverageForTypes,
  deriveStatus,
  isTired,
  trainerSummary,
} from '../src/pokearena/logic.js';

const types = [
  { code: 'FIRE', title: 'Огненный', sortOrder: 1 },
  { code: 'GRASS', title: 'Травяной', sortOrder: 2 },
  { code: 'WATER', title: 'Водный', sortOrder: 3 },
];
const effectiveness = new Map([
  ['FIRE|GRASS', 2],
  ['WATER|FIRE', 2],
  ['GRASS|WATER', 2],
]);

test('battleRating считает рейтинг по формуле из ТЗ', () => {
  assert.equal(battleRating(40, 90, 20), 324);
  assert.equal(battleRating(25, 80, 10), 190);
  assert.equal(battleRating(30, 70, 20), 189);
});

test('isTired и deriveStatus работают по порогам', () => {
  assert.equal(isTired(79), false);
  assert.equal(isTired(80), true);
  assert.equal(deriveStatus(100, 0), 'OK');
  assert.equal(deriveStatus(21, 79), 'OK');
  assert.equal(deriveStatus(20, 0), 'INJURED');
  assert.equal(deriveStatus(50, 80), 'TIRED');
});

test('canTrain запрещает тренировку при здоровье <= 20 или стрессе >= 80', () => {
  assert.equal(canTrain(21, 79), true);
  assert.equal(canTrain(20, 79), false);
  assert.equal(canTrain(21, 80), false);
});

test('applyTraining начисляет пресет и повышает уровень при 100 опыта', () => {
  const result = applyTraining(
    { level: 10, experience: 95, health: 50, stress: 10 },
    { experience: 12, stress: 8, health: 5 },
  );
  assert.deepEqual(result, {
    level: 11,
    experience: 7,
    health: 45,
    stress: 18,
    status: 'OK',
  });
});

test('applyTraining не опускает здоровье ниже нуля и ограничивает стресс', () => {
  const result = applyTraining(
    { level: 5, experience: 0, health: 4, stress: 95 },
    { experience: 5, stress: 18, health: 10 },
  );
  assert.equal(result.health, 0);
  assert.equal(result.stress, 100);
  assert.equal(result.status, 'INJURED');
});

test('applyRest снимает 15 стресса и возвращает 10 здоровья', () => {
  assert.deepEqual(applyRest({ health: 85, stress: 28 }), {
    health: 95,
    stress: 13,
    status: 'OK',
  });
});

test('coverageForTypes считает покрытие, уязвимость и бонус', () => {
  const { covered, vulnerable, bonus } = coverageForTypes(['FIRE', 'GRASS'], types, effectiveness);
  assert.deepEqual(covered, ['GRASS', 'WATER']);
  assert.deepEqual(vulnerable, ['FIRE', 'WATER']);
  assert.equal(bonus, 1.02);
});

test('trainerSummary исключает усталых покемонов из рейтинга и покрытия', () => {
  const team = [
    { level: 40, health: 90, stress: 20, type1: 'FIRE', type2: null },
    { level: 30, health: 70, stress: 80, type1: 'GRASS', type2: null },
  ];
  const summary = trainerSummary(team, types, effectiveness);
  assert.equal(summary.pokemonCount, 2);
  assert.equal(summary.activeCount, 1);
  assert.equal(summary.totalRating, 324);
  assert.equal(summary.bonus, 1.01);
  assert.equal(summary.teamRating, 327);
});
