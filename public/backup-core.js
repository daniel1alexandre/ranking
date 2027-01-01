// Leitura de uma cópia do torneio, usada pelo navegador e pelo servidor.
// Só os campos conhecidos passam, com ids e tipos conferidos: o arquivo pode
// ter sido editado, e os ids vão parar dentro do HTML da página.

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = msg => { throw new Error(msg); };
const id = v => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : fail('identificador inválido'));
const list = (v, what) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : fail(what));
const objs = (v, what) => list(v, what).map(x => (isObj(x) ? x : fail(what)));
const text = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v, def) => (Number.isInteger(v) && v >= 0 && v <= 1e15 ? v : def);
const date = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const oneOf = (v, options, def) => (options.includes(v) ? v : def);
const gender = v => oneOf(v, ['M', 'F']) ?? fail('categoria inválida');
const ids = (v, what) => list(v, what).map(id);
const byGender = fn => ({ M: fn('M'), F: fn('F') });
const unique = (items, what) => (new Set(items.map(x => x.id)).size === items.length ? items : fail(what + ' repetidos'));

const match = m => ({
  id: id(m.id), groupId: id(m.groupId), round: int(m.round, 1),
  pairA: ids(m.pairA, 'dupla'), pairB: ids(m.pairB, 'dupla'),
  score: m.score === null || m.score === undefined ? null
    : objs(m.score, 'placar').map(s => ({ a: int(s.a) ?? fail('placar inválido'), b: int(s.b) ?? fail('placar inválido') })),
  status: oneOf(m.status, ['waiting', 'live', 'done'], 'waiting'),
  courtId: m.courtId ? id(m.courtId) : null, scheduledAt: int(m.scheduledAt, null),
  ...(m.byePlayer ? { byePlayer: id(m.byePlayer) } : {}),
});

const athlete = a => {
  const base = { id: id(a.id), name: text(a.name) || fail('atleta sem nome'), gender: gender(a.gender) };
  return a.deleted ? { ...base, deleted: true }
    : { ...base, contact: text(a.contact), birthdate: date(a.birthdate), createdAt: int(a.createdAt, 0) };
};

const stage = s => ({
  id: id(s.id), number: int(s.number) ?? fail('etapa sem número'), sponsor: text(s.sponsor),
  status: oneOf(s.status, ['upcoming', 'open', 'active', 'closed'], 'upcoming'),
  openDate: date(s.openDate), closeDate: date(s.closeDate), eventDate: date(s.eventDate),
  duration: int(s.duration, 30), interval: int(s.interval, 5),
  registrations: byGender(g => [...new Set(ids(s.registrations?.[g], 'inscritos'))]),
  groups: byGender(g => unique(objs(s.groups?.[g], 'grupos').map(x => ({
    id: id(x.id), number: int(x.number, 1), athleteIds: ids(x.athleteIds, 'grupo'),
    matches: unique(objs(x.matches, 'jogos').map(match), 'jogos'),
  })), 'grupos')),
  groupMethod: byGender(g => oneOf(s.groupMethod?.[g], ['A', 'B'], 'A')),
});

const court = c => ({
  id: id(c.id), name: text(c.name) || fail('quadra sem nome'), surface: text(c.surface), covered: c.covered === true || c.covered === 'true',
  capacity: int(c.capacity, 0), status: oneOf(c.status, ['free', 'busy', 'reserved', 'maint'], 'free'),
});

// Devolve os dados limpos ou lança um erro com o motivo
export function cleanState(d) {
  if (!isObj(d) || !['athletes', 'stages', 'courts'].every(k => Array.isArray(d[k]))) fail('dados incompletos');
  if (!d.stages.length) fail('nenhuma etapa na cópia');
  return {
    athletes: unique(objs(d.athletes, 'atletas').map(athlete), 'atletas'),
    courts: unique(objs(d.courts, 'quadras').map(court), 'quadras'),
    stages: unique(objs(d.stages, 'etapas').map(stage), 'etapas'),
    time_config: {
      duration: int(d.time_config?.duration, 30), interval: int(d.time_config?.interval, 5),
      startTime: /^\d{2}:\d{2}$/.test(d.time_config?.startTime) ? d.time_config.startTime : '08:00',
    },
    pt_config: Object.fromEntries([100, 80, 60, 40].map((pts, i) => [i + 1, int(d.pt_config?.[i + 1], pts)])),
  };
}

export function readCopy(content) {
  let file;
  try { file = JSON.parse(content); } catch { fail('O arquivo não é uma cópia do torneio.'); }
  if (!isObj(file) || file.app !== 'ranking-viva') fail('O arquivo não é uma cópia do Ranking Viva.');
  if (file.formato !== 1) fail('Esta cópia foi feita por uma versão diferente do sistema.');
  try { return { createdAt: new Date(file.geradoEm), state: cleanState(file.dados) }; } catch (e) { fail('Arquivo danificado: ' + e.message + '.'); }
}

export function summary(state) {
  const matches = state.stages.flatMap(s => ['M', 'F'].flatMap(g => s.groups?.[g] || [])).flatMap(g => g.matches);
  return {
    Atletas: state.athletes.filter(a => !a.deleted).length,
    Inscrições: state.stages.reduce((n, s) => n + (s.registrations?.M || []).length + (s.registrations?.F || []).length, 0),
    'Jogos com resultado': matches.filter(m => m.status === 'done').length,
    Etapas: state.stages.length,
    Quadras: state.courts.length,
  };
}
