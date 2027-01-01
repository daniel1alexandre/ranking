// Regras de sincronização usadas pelo navegador e pelo servidor.
// Cada gravação vira uma lista de operações pequenas, para que duas pessoas
// possam alterar coisas diferentes ao mesmo tempo sem uma apagar a da outra.
//   { p: caminho, v: valor }   grava
//   { p: caminho, d: 1 }       remove
//   { p: caminho, add: [...] } inclui em lista simples (ex.: inscritos)
//   { p: caminho, rem: [...] } retira de lista simples
// Um trecho de caminho "#id" aponta para o item com aquele id em uma lista.

export const KEYS = ['athletes', 'stages', 'courts', 'time_config', 'pt_config'];

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isIdList = v => Array.isArray(v) && v.length > 0 && v.every(x => isObj(x) && typeof x.id === 'string');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = v => JSON.parse(JSON.stringify(v));

export function diff(before, after, path, ops = []) {
  if (same(before, after)) return ops;

  if (Array.isArray(before) && Array.isArray(after)) {
    if (path[2] === 'registrations') {
      const add = after.filter(x => !before.includes(x)), rem = before.filter(x => !after.includes(x));
      if (add.length) ops.push({ p: path, add });
      if (rem.length) ops.push({ p: path, rem });
      return ops;
    }
    // Grupos recém-formados entram inteiros: dois sorteios simultâneos não se somam
    const wholeList = path[2] === 'groups' && path.length === 4 && !before.length;
    if (!wholeList && (isIdList(before) || !before.length) && (isIdList(after) || !after.length)) {
      const old = new Map(before.map(x => [x.id, x])), now = new Set(after.map(x => x.id));
      before.forEach(x => { if (!now.has(x.id)) ops.push({ p: [...path, '#' + x.id], d: 1 }); });
      after.forEach(x => {
        if (old.has(x.id)) diff(old.get(x.id), x, [...path, '#' + x.id], ops);
        else ops.push({ p: [...path, '#' + x.id], v: clone(x) });
      });
      return ops;
    }
  } else if (isObj(before) && isObj(after)) {
    // Os pontos são calculados a partir dos jogos em cada aparelho, não gravados
    const skip = k => k === 'results' && path[0] === 'stages' && path.length === 2;
    Object.keys(before).forEach(k => { if (!(k in after) && !skip(k)) ops.push({ p: [...path, k], d: 1 }); });
    Object.keys(after).forEach(k => {
      if (skip(k)) return;
      if (k in before) diff(before[k], after[k], [...path, k], ops);
      else if (after[k] !== undefined) ops.push({ p: [...path, k], v: clone(after[k]) });
    });
    return ops;
  }
  ops.push({ p: path, v: clone(after) });
  return ops;
}

export function validOp(op) {
  if (!isObj(op) || !Array.isArray(op.p) || op.p.length < 1 || op.p.length > 12) return false;
  if (!KEYS.includes(op.p[0])) return false;
  if (!op.p.every(s => typeof s === 'string' && /^#?[\w-]{1,64}$/.test(s) && !/^(__proto__|constructor|prototype)$/.test(s))) return false;
  if (op.p.length === 1 && !('v' in op)) return false;
  if ('add' in op) return Array.isArray(op.add) && op.add.every(x => typeof x === 'string' && /^[\w-]{1,64}$/.test(x));
  if ('rem' in op) return Array.isArray(op.rem);
  if ('v' in op) {
    const last = op.p[op.p.length - 1];
    return op.v !== undefined && (last[0] !== '#' || (isObj(op.v) && '#' + op.v.id === last));
  }
  return op.d === 1;
}

// Altera `state`. Operações sobre algo que já foi removido são ignoradas.
export function applyOps(state, ops) {
  for (const op of ops) {
    let node = state;
    const path = op.p, last = path[path.length - 1];
    for (const seg of path.slice(0, -1)) {
      node = seg[0] === '#' ? (Array.isArray(node) ? node.find(x => x.id === seg.slice(1)) : undefined)
        : (isObj(node) && Object.hasOwn(node, seg) ? node[seg] : undefined);
      if (node === undefined || node === null) break;
    }
    if (node === undefined || node === null || typeof node !== 'object') continue;

    if (last[0] === '#') {
      if (!Array.isArray(node)) continue;
      const i = node.findIndex(x => x.id === last.slice(1));
      if (op.d) { if (i >= 0) node.splice(i, 1); }
      else if (i >= 0) node[i] = clone(op.v);
      else node.push(clone(op.v));
    } else if (Array.isArray(node)) continue;
    else if (op.add || op.rem) {
      const list = Array.isArray(node[last]) ? node[last] : (node[last] = []);
      if (op.add) op.add.forEach(x => { if (!list.includes(x)) list.push(x); });
      else node[last] = list.filter(x => !op.rem.includes(x));
    } else if (op.d) delete node[last];
    else node[last] = clone(op.v);
  }
  return state;
}

export function initialState() {
  return {
    athletes: [],
    courts: [1, 2, 3].map(n => ({ id: 'c' + n, name: 'Quadra ' + n, surface: 'Areia', covered: false, capacity: 0, status: 'free' })),
    stages: Array.from({ length: 10 }, (_, i) => ({
      id: 'etapa-' + (i + 1), number: i + 1, sponsor: '', status: i === 0 ? 'open' : 'upcoming',
      openDate: '', closeDate: '', eventDate: '', duration: 30, interval: 5,
      registrations: { M: [], F: [] }, groups: { M: [], F: [] }, groupMethod: { M: 'A', F: 'A' },
    })),
    time_config: { duration: 30, interval: 5, startTime: '08:00' },
    pt_config: { 1: 100, 2: 80, 3: 60, 4: 40 },
  };
}
