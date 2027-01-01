import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState } from '../public/sync-core.js';
import { register } from '../server/register.js';

const ok = { stageId: 'etapa-1', name: 'João da Silva', gender: 'M', contact: '(11) 99999-0001' };
const now = new Date('2027-01-10T12:00:00Z');

test('inscreve atleta novo e recusa repetição, mesmo sem acento', () => {
  const s = initialState();
  assert.ok(register(s, ok, { now }).ok);
  assert.equal(register(s, { ...ok, name: ' joao  da silva' }, { now }).status, 409);
  assert.equal(s.athletes.length, 1);
  assert.deepEqual(s.stages[0].registrations.M, [s.athletes[0].id]);
});

test('reaproveita o cadastro sem trocar o contato existente', () => {
  const s = initialState();
  register(s, ok, { now });
  s.stages[1].status = 'open';
  assert.ok(register(s, { ...ok, stageId: 'etapa-2', contact: '(21) 98888-0000' }, { now }).ok);
  assert.equal(s.athletes.length, 1);
  assert.equal(s.athletes[0].contact, ok.contact);
});

test('respeita etapa fechada e datas no horário de Brasília', () => {
  const s = initialState();
  assert.equal(register(s, { ...ok, stageId: 'etapa-2' }, { now }).status, 409);
  s.stages[0].closeDate = '2027-01-09';
  assert.ok(register(s, ok, { now: new Date('2027-01-10T02:30:00Z') }).ok);
  assert.equal(register(s, { ...ok, name: 'Ana Lima' }, { now: new Date('2027-01-10T03:30:00Z') }).status, 409);
});

test('recusa dados inválidos sem alterar nada', () => {
  const s = initialState(), before = JSON.stringify(s);
  for (const bad of [{ name: 'João' }, { name: '<img src=x> a' }, { name: 5 }, { gender: 'X' }, { contact: '123' }, { birthdate: '2099-01-01' }, { birthdate: 'x' }, { stageId: '__proto__' }])
    assert.ok(register(s, { ...ok, ...bad }, { now }).error, JSON.stringify(bad));
  assert.ok(register(s, null, { now }).error);
  assert.equal(JSON.stringify(s), before);
});
