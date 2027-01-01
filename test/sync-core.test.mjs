import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, diff, initialState, validOp } from '../public/sync-core.js';

const copy = v => JSON.parse(JSON.stringify(v));
const edit = (state, key, fn) => { const after = copy(state[key]); fn(after); return diff(state[key], after, [key]); };
const match = id => ({ id, score: null, status: 'waiting' });
const base = () => {
  const s = initialState();
  s.stages[0].groups.M = [{ id: 'g1', matches: [match('m1'), match('m2')] }];
  return s;
};

test('resultados lançados ao mesmo tempo em jogos diferentes são mantidos', () => {
  const s = base();
  const set = (i, a) => edit(s, 'stages', st => Object.assign(st[0].groups.M[0].matches[i], { status: 'done', score: [{ a, b: 1 }] }));
  const x = set(0, 6), y = set(1, 7);
  applyOps(s, x); applyOps(s, y);
  assert.deepEqual(s.stages[0].groups.M[0].matches.map(m => m.score[0].a), [6, 7]);
});

test('inscrições e atletas simultâneos são somados, sem repetir no reenvio', () => {
  const s = base();
  const reg = id => [...edit(s, 'athletes', a => a.push({ id, name: id, gender: 'M' })), ...edit(s, 'stages', st => st[0].registrations.M.push(id))];
  const x = reg('a1'), y = reg('a2');
  [x, y, x].forEach(o => applyOps(s, o));
  assert.deepEqual(s.stages[0].registrations.M, ['a1', 'a2']);
  assert.equal(s.athletes.length, 2);
});

test('dois sorteios simultâneos não duplicam os grupos', () => {
  const s = initialState();
  const x = edit(s, 'stages', st => st[0].groups.M = [{ id: 'x', matches: [] }]);
  const y = edit(s, 'stages', st => st[0].groups.M = [{ id: 'y', matches: [] }]);
  applyOps(s, x); applyOps(s, y);
  assert.deepEqual(s.stages[0].groups.M.map(g => g.id), ['y']);
});

test('pontos calculados não geram gravação', () => {
  assert.equal(edit(base(), 'stages', st => st[0].results = { M: { a: { pos: 1, pts: 100 } } }).length, 0);
});

test('alterar algo já removido é ignorado', () => {
  const s = base();
  const x = edit(s, 'courts', c => c[0].status = 'busy');
  applyOps(s, edit(s, 'courts', c => c.shift()));
  applyOps(s, x);
  assert.equal(s.courts.length, 2);
});

test('diff seguido de applyOps reproduz o estado e gera operações válidas', () => {
  const s = base();
  const after = copy(s.stages);
  after[0].status = 'active'; after[0].registrations.M = ['a']; after[1].groups.F = [{ id: 'z', matches: [match('q')] }]; after.pop();
  const ops = diff(s.stages, after, ['stages']);
  assert.ok(ops.every(validOp));
  applyOps(s, ops);
  assert.deepEqual(s.stages, after);
});

test('operações perigosas são recusadas', () => {
  for (const op of [{ p: ['outra'], v: 1 }, { p: ['stages', '__proto__'], v: 1 }, { p: ['stages'], d: 1 }, { p: [], v: 1 },
    { p: ['athletes', "#a');x("], v: {} }, { p: ['athletes', '#a'], v: { id: 'b' } }, null]) assert.equal(validOp(op), false);
});
