import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState } from '../public/sync-core.js';
import { cleanState, readCopy, summary } from '../public/backup-core.js';

const full = () => {
  const s = initialState();
  s.athletes = [{ id: 'a1', name: 'Ana', gender: 'F', contact: '11', birthdate: '', createdAt: 5 }, { id: 'a2', name: 'Bia', gender: 'F', deleted: true }];
  Object.assign(s.stages[0], { status: 'closed', sponsor: 'X & "Y"', eventDate: '2027-02-01' });
  s.stages[0].registrations.F = ['a1', 'a2'];
  s.stages[0].groups.F = [{ id: 'g1', number: 1, athleteIds: ['a1', 'a2'], matches: [{ id: 'm1', groupId: 'g1', round: 1, pairA: ['a1'], pairB: ['a2'],
    score: [{ a: 6, b: 0 }], status: 'done', courtId: 'c1', scheduledAt: 480, byePlayer: 'a2' }] }];
  return s;
};
const copy = (dados, extra = {}) => JSON.stringify({ app: 'ranking-viva', formato: 1, geradoEm: '2027-01-01T00:00:00Z', dados, ...extra });

test('a cópia volta idêntica', () => {
  assert.deepEqual(readCopy(copy(full())).state, full());
  assert.deepEqual(cleanState(initialState()), initialState());
  assert.deepEqual(summary(full()), { Atletas: 1, Inscrições: 2, 'Jogos com resultado': 1, Etapas: 10, Quadras: 3 });
});

test('recusa arquivos que não servem', () => {
  for (const bad of ['', 'x', 'null', '[]', '{}', copy(full(), { app: 'outro' }), copy(full(), { formato: 2 }), copy(null), copy({ athletes: [], stages: [], courts: [] })])
    assert.throws(() => readCopy(bad), bad.slice(0, 40));
});

test('recusa identificadores maliciosos ou repetidos e placar inválido', () => {
  const edits = [s => s.athletes[0].id = "a');alert(1)//", s => s.stages[0].registrations.F.push('<img>'), s => s.athletes.push(s.athletes[0]),
    s => s.stages[0].groups.F[0].matches[0].score[0].a = '<img>', s => s.stages[0].groups.F[0].matches[0].courtId = '"x', s => s.athletes[0].gender = 'X', s => s.courts.push(null)];
  for (const e of edits) { const s = full(); e(s); assert.throws(() => cleanState(s), String(e)); }
});

test('descarta campos desconhecidos', () => {
  const s = full(); s.extra = 1; s.athletes[0].onclick = 'x'; s.stages[0].results = { F: {} };
  assert.deepEqual(cleanState(s), full());
});
