import { applyOps, initialState, validOp } from '../../public/sync-core.js';
import { cleanState } from '../../public/backup-core.js';
import { register } from '../../server/register.js';

const COOKIE = 'rv_sessao';
const SESSION_MS = 7 * 24 * 3600 * 1000;
const WINDOW_MS = 15 * 60 * 1000, MAX_TRIES = 10;
const REG_WINDOW_MS = 3600 * 1000, MAX_REGS = 100; // por conexão: o Wi-Fi da arena é compartilhado
const MAX_BODY = 500_000, MAX_RESTORE = 2_500_000, MAX_STATE = 1_800_000; // o D1 aceita até 2 MB por linha
const MIN_PASSWORD = 8;

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
});
const sha256 = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .map(b => b.toString(16).padStart(2, '0')).join('');

const configured = env => typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD.length >= MIN_PASSWORD;
// A senha entra no identificador: trocar a senha derruba as sessões antigas
const sessionId = (env, token) => sha256(token + '.' + env.ADMIN_PASSWORD);
const cookieToken = req => (req.headers.get('Cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`))?.[1];
const cookie = (req, value, maxAge) =>
  `${COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`;

async function isAdmin(req, env) {
  const token = cookieToken(req);
  if (!token || !configured(env)) return false;
  return !!await env.DB.prepare('SELECT 1 FROM sessions WHERE id = ? AND expires_at > ?')
    .bind(await sessionId(env, token), Date.now()).first();
}

async function load(env) {
  let row = await env.DB.prepare('SELECT version, data FROM state WHERE id = 1').first();
  if (!row) {
    await env.DB.prepare('INSERT OR IGNORE INTO state (id, version, data, updated_at) VALUES (1, 1, ?, ?)')
      .bind(JSON.stringify(initialState()), Date.now()).run();
    row = await env.DB.prepare('SELECT version, data FROM state WHERE id = 1').first();
  }
  return { version: row.version, state: JSON.parse(row.data) };
}

// Quem não é organizador nunca recebe telefone nem data de nascimento
const view = ({ version, state }, admin) => ({
  version, admin,
  state: admin ? state : { ...state, athletes: state.athletes.map(({ id, name, gender, deleted }) => ({ id, name, gender, deleted })) },
});

async function getState(req, env) {
  const q = new URL(req.url).searchParams;
  const admin = await isAdmin(req, env);
  if (q.get('v') && (q.get('a') === '1') === admin) {
    const row = await env.DB.prepare('SELECT version FROM state WHERE id = 1').first();
    if (row && String(row.version) === q.get('v')) return json({ version: row.version, admin, unchanged: true });
  }
  return json(view(await load(env), admin));
}

async function patchState(req, env, body) {
  if (!await isAdmin(req, env)) return json({ error: 'Entre como organizador para alterar.' }, 401);
  const ops = body?.ops;
  if (!Array.isArray(ops) || !ops.length || ops.length > 5000 || !ops.every(validOp)) return json({ error: 'Alteração inválida.' }, 400);
  return save(env, true, state => { applyOps(state, ops); });
}

async function publicRegister(req, env, body) {
  const ip = 'inscricao:' + await sha256(req.headers.get('CF-Connecting-IP') || 'local');
  if (await countAttempt(env, ip, REG_WINDOW_MS) > MAX_REGS) return json({ error: 'Muitas inscrições desta conexão. Tente mais tarde ou fale com o organizador.' }, 429);
  return save(env, await isAdmin(req, env), state => {
    const r = register(state, body);
    return r.error ? json({ error: r.error }, r.status) : undefined;
  });
}

// Troca tudo pelos dados da cópia, só se nada mudou desde a cópia de segurança feita antes
async function restore(req, env, body) {
  if (!await isAdmin(req, env)) return json({ error: 'Entre como organizador para restaurar.' }, 401);
  let clean;
  try { clean = cleanState(body?.dados); } catch (e) { return json({ error: 'Cópia inválida: ' + e.message + '.' }, 400); }
  return save(env, true, (state, version) => {
    if (version !== body.versao) return json({ error: 'Os dados mudaram neste instante. Nada foi substituído; tente de novo.' }, 409);
    Object.keys(state).forEach(k => delete state[k]);
    Object.assign(state, clean);
  });
}

// Aplica `change` sobre o estado atual. Se ela devolver uma resposta, nada é gravado.
async function save(env, admin, change) {
  for (let i = 0; i < 12; i++) {
    const cur = await load(env);
    const refused = change(cur.state, cur.version);
    if (refused) return refused;
    const data = JSON.stringify(cur.state);
    if (new TextEncoder().encode(data).length > MAX_STATE) return json({ error: 'Limite de dados do torneio atingido.' }, 413);
    // Só grava se ninguém gravou no meio; senão, refaz sobre a versão nova
    const r = await env.DB.prepare('UPDATE state SET version = version + 1, data = ?, updated_at = ? WHERE id = 1 AND version = ?')
      .bind(data, Date.now(), cur.version).run();
    if (r.meta.changes === 1) return json(view({ version: cur.version + 1, state: cur.state }, admin));
    await new Promise(ok => setTimeout(ok, 20 + Math.random() * 60 * (i + 1)));
  }
  return json({ error: 'Muitas alterações ao mesmo tempo.' }, 503);
}

async function countAttempt(env, key, windowMs) {
  const now = Date.now();
  const row = await env.DB.prepare(`INSERT INTO login_attempts (ip, count, reset_at) VALUES (?1, 1, ?2)
    ON CONFLICT(ip) DO UPDATE SET count = CASE WHEN reset_at < ?3 THEN 1 ELSE count + 1 END,
      reset_at = CASE WHEN reset_at < ?3 THEN ?2 ELSE reset_at END RETURNING count`).bind(key, now + windowMs, now).first();
  return row.count;
}

async function login(req, env, body) {
  if (!configured(env)) return json({ error: 'A senha de organizador ainda não foi configurada.' }, 503);
  const now = Date.now(), ip = await sha256(req.headers.get('CF-Connecting-IP') || 'local');
  if (await countAttempt(env, ip, WINDOW_MS) > MAX_TRIES) return json({ error: 'Muitas tentativas. Aguarde 15 minutos.' }, 429);

  const sent = typeof body?.password === 'string' ? body.password : '';
  const [a, b] = await Promise.all([sha256(sent), sha256(env.ADMIN_PASSWORD)]);
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  if (d) return json({ error: 'Senha incorreta.' }, 401);

  const token = crypto.randomUUID() + crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions (id, expires_at) VALUES (?, ?)').bind(await sessionId(env, token), now + SESSION_MS),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('DELETE FROM login_attempts WHERE ip = ? OR reset_at < ?').bind(ip, now),
  ]);
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(req, token, SESSION_MS / 1000) });
}

async function logout(req, env) {
  const token = cookieToken(req);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sessionId(env, token)).run();
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(req, '', 0) });
}

export async function onRequest({ request: req, env, params }) {
  const route = req.method + ' ' + (params.path || []).join('/');
  try {
    if (route === 'GET state') return await getState(req, env);
    const origin = req.headers.get('Origin');
    if (origin && origin !== new URL(req.url).origin) return json({ error: 'Origem não permitida.' }, 403);
    const text = await req.text();
    if (text.length > (route === 'POST restore' ? MAX_RESTORE : MAX_BODY)) return json({ error: 'Alteração grande demais.' }, 413);
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { return json({ error: 'JSON inválido.' }, 400); }
    if (route === 'PATCH state') return await patchState(req, env, body);
    if (route === 'POST restore') return await restore(req, env, body);
    if (route === 'POST register') return await publicRegister(req, env, body);
    if (route === 'POST login') return await login(req, env, body);
    if (route === 'POST logout') return await logout(req, env);
    return json({ error: 'Não encontrado.' }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: 'Erro no servidor.' }, 500);
  }
}
