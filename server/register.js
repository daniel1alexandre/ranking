// Inscrição feita pelo próprio atleta, sem senha. Só consegue incluir uma
// pessoa em uma etapa aberta; nunca altera nem remove o que já existe.
const MAX_PER_CATEGORY = 200;
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const str = v => (typeof v === 'string' ? v : '');

export function register(state, input, { now = new Date(), id = crypto.randomUUID() } = {}) {
  const fail = (error, status = 400) => ({ error, status });
  const name = str(input?.name).replace(/\s+/g, ' ').trim();
  const gender = input?.gender, contact = str(input?.contact).trim(), birthdate = str(input?.birthdate);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);

  if (name.length < 5 || name.length > 80 || !/^\p{L}[\p{L}\p{M}'’.\- ]* [\p{L}\p{M}'’.\- ]+$/u.test(name)) return fail('Digite nome e sobrenome.');
  if (gender !== 'M' && gender !== 'F') return fail('Escolha a categoria.');
  const digits = contact.replace(/\D/g, '').length;
  if (digits < 10 || digits > 13 || contact.length > 25) return fail('Digite o WhatsApp com DDD.');
  if (birthdate && !(/^\d{4}-\d{2}-\d{2}$/.test(birthdate) && !isNaN(Date.parse(birthdate)) && birthdate >= '1900-01-01' && birthdate <= today)) return fail('Data de nascimento inválida.');

  const stage = state.stages.find(s => s.id === input.stageId);
  if (!stage || stage.status !== 'open') return fail('As inscrições desta etapa não estão abertas.', 409);
  if (stage.openDate && today < stage.openDate) return fail('As inscrições desta etapa ainda não começaram.', 409);
  if (stage.closeDate && today > stage.closeDate) return fail('O prazo de inscrição desta etapa terminou.', 409);

  stage.registrations ??= {};
  const list = (stage.registrations[gender] ??= []);
  if (list.length >= MAX_PER_CATEGORY) return fail('As vagas desta etapa acabaram.', 409);

  let athlete = state.athletes.find(a => !a.deleted && a.gender === gender && norm(a.name) === norm(name));
  if (athlete && list.includes(athlete.id)) return fail('Este nome já está inscrito nesta etapa.', 409);
  if (!athlete) {
    athlete = { id, name, gender, contact, birthdate, createdAt: now.getTime() };
    state.athletes.push(athlete);
  } else if (!athlete.contact) athlete.contact = contact;
  list.push(athlete.id);
  return { ok: true, name: athlete.name };
}
