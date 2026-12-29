// Rotas dos e-mails da semana e de momento. O fetch da EF é dublê: o que a email-service faz
// com cada op mora no monorepo.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import {
  httpRequest,
  adminToken,
  superAdminToken,
  clinicToken,
  petOwnerToken,
  signToken,
} from './helpers.js';

vi.mock('../../config/database.js', () => ({ sequelize: { query: vi.fn(async () => []) } }));
vi.mock('../../config/postgres.js', () => ({ pgQuery: vi.fn(async () => []) }));

process.env.SUPABASE_URL = 'https://exemplo.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'chave-de-teste';

const { default: router } = await import('../routes/private/admin-emails.routes.js');

const fetchOriginal = globalThis.fetch;
const efMock = vi.fn();
globalThis.fetch = (url, init) =>
  String(url).startsWith('http://127.0.0.1') ? fetchOriginal(url, init) : efMock(url, init);

const SEGUNDA = '2027-01-04';
const SEMANA = `/api/admin/emails/semana`;
const MOMENTOS = '/api/admin/emails/momentos';
const DO_MOMENTO = { momento: 'boas_vindas', versao: 'v-1', decisao: 'recusada' };
const DECISAO = { semana: SEGUNDA, tipo: 'novidades', versao: 'v-1', decisao: 'aprovada' };

const app = () => {
  const a = express();
  a.use(express.json());
  a.use('/api/admin', router);
  return a;
};
const ef = (status, corpo) =>
  efMock.mockResolvedValue({ ok: status < 400, status, json: async () => corpo });
const enviado = () => JSON.parse(efMock.mock.calls[0][1].body);
const ler = (query = `?semana=${SEGUNDA}`, token = adminToken()) =>
  httpRequest(app(), { path: `${SEMANA}${query}`, token });
const post = (acao, body, token = adminToken()) =>
  httpRequest(app(), { method: 'POST', path: `${SEMANA}/${acao}`, token, body });

const lerMomentos = (token = adminToken()) => httpRequest(app(), { path: MOMENTOS, token });
const postMomento = (acao, body, token = adminToken()) =>
  httpRequest(app(), { method: 'POST', path: `${MOMENTOS}/${acao}`, token, body });

const ROTAS = [
  ['ler', (token) => ler(undefined, token)],
  ['decidir', (token) => post('decidir', DECISAO, token)],
  ['teste', (token) => post('teste', { semana: SEGUNDA }, token)],
  ['ler momentos', (token) => lerMomentos(token)],
  ['decidir momento', (token) => postMomento('decidir', DO_MOMENTO, token)],
  ['teste do momento', (token) => postMomento('teste', { momento: 'comunidade' }, token)],
];

beforeEach(() => {
  efMock.mockReset();
  ef(200, { success: true, estado: 'aprovada' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('o acesso', () => {
  it.each(ROTAS)('%s: sem token 401; clínica, tutor e atendente 403', async (_, chamar) => {
    expect((await chamar(null)).status).toBe(401);
    const atendente = signToken({ id: 'at', email: 'a@latta.com', role: { role: 'attendant' } });
    for (const token of [clinicToken(), petOwnerToken(), atendente]) {
      expect((await chamar(token)).status).toBe(403);
    }
    expect(efMock).not.toHaveBeenCalled();
  });

  it.each(ROTAS)('%s: admin e superAdmin passam', async (_, chamar) => {
    expect((await chamar(adminToken())).status).toBe(200);
    expect((await chamar(superAdminToken())).status).toBe(200);
  });

  it('as rotas estão montadas no app', () => {
    const fonte = fs.readFileSync(new URL('../routes/privateRoutes.js', import.meta.url), 'utf8');
    expect(fonte).toContain("router.use('/admin', AdminEmailsRoutes);");
  });
});

describe('o repasse para a EF', () => {
  it('ler: POST com a service role, e o JSON volta sem transformar', async () => {
    const resposta = {
      success: true,
      semana: SEGUNDA,
      itens: [{ tipo: 'valor', html: '<p>a</p>' }],
    };
    ef(200, resposta);
    const res = await ler();
    const [url, init] = efMock.mock.calls[0];
    expect(url).toBe('https://exemplo.supabase.co/functions/v1/email-service');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer chave-de-teste');
    expect(enviado()).toEqual({ operation: 'semana', semana: SEGUNDA });
    expect(res.body.data).toEqual(resposta);
  });

  it('decidir: `por` sai do token, e o do corpo é ignorado', async () => {
    const res = await post('decidir', { ...DECISAO, por: 'outra@pessoa.com', extra: 1 });
    expect(res.body.data.estado).toBe('aprovada');
    expect(enviado()).toEqual({ operation: 'semana_decidir', ...DECISAO, por: 'admin@latta.com' });
  });

  it('teste: com e sem tipo', async () => {
    ef(200, { success: true, enviados: 2, falharam: 0 });
    const res = await post('teste', { semana: SEGUNDA });
    expect(enviado()).toEqual({ operation: 'teste', semana: SEGUNDA });
    expect(res.body.data).toMatchObject({ enviados: 2, falharam: 0 });
    efMock.mockClear();
    await post('teste', { semana: SEGUNDA, tipo: 'saudade' });
    expect(enviado()).toEqual({ operation: 'teste', semana: SEGUNDA, tipo: 'saudade' });
  });

  it('momentos: sem parâmetro nenhum, e o JSON volta sem transformar', async () => {
    const resposta = { success: true, modo: 'lista', itens: [{ momento: 'comunidade' }] };
    ef(200, resposta);
    const res = await lerMomentos();
    expect(enviado()).toEqual({ operation: 'momentos' });
    expect(res.body.data).toEqual(resposta);
  });

  it('decidir o momento: `por` sai do token, e nada a mais passa', async () => {
    await postMomento('decidir', { ...DO_MOMENTO, por: 'outra@pessoa.com', semana: SEGUNDA });
    expect(enviado()).toEqual({
      operation: 'momento_decidir',
      ...DO_MOMENTO,
      por: 'admin@latta.com',
    });
  });

  it('teste do momento: só o momento vai, nunca um destinatário', async () => {
    ef(200, { success: true, enviados: 2, falharam: 0 });
    const res = await postMomento('teste', { momento: 'comunidade', para_final: '1234' });
    expect(enviado()).toEqual({ operation: 'teste', momento: 'comunidade' });
    expect(res.body.data).toMatchObject({ enviados: 2, falharam: 0 });
  });
});

describe('a validação', () => {
  it.each([
    '',
    '?semana=2027-01-05',
    '?semana=2027-02-30',
    '?semana=04/01/2027',
    `?semana=${SEGUNDA}&semana=${SEGUNDA}`,
  ])('ler com "%s" vira 400', async (query) => {
    expect((await ler(query)).status).toBe(400);
    expect(efMock).not.toHaveBeenCalled();
  });

  it.each([
    ['semana', '2027-01-05'],
    ['tipo', 'interno'],
    ['tipo', ['valor']],
    ['decisao', 'enviada'],
    ['decisao', undefined],
    ['versao', ''],
    ['versao', { a: 1 }],
    ['versao', undefined],
  ])('decidir com %s=%j vira 400', async (campo, valor) => {
    expect((await post('decidir', { ...DECISAO, [campo]: valor })).status).toBe(400);
    expect(efMock).not.toHaveBeenCalled();
  });

  it('teste com semana ou tipo errados vira 400', async () => {
    expect((await post('teste', {})).status).toBe(400);
    expect((await post('teste', { semana: SEGUNDA, tipo: null })).status).toBe(400);
    expect(efMock).not.toHaveBeenCalled();
  });

  it.each([
    ['momento', 'primeira_compra'],
    ['momento', ['comunidade']],
    ['momento', undefined],
    ['decisao', 'enviada'],
    ['versao', ''],
    ['versao', undefined],
  ])('decidir o momento com %s=%j vira 400', async (campo, valor) => {
    const res = await postMomento('decidir', { ...DO_MOMENTO, [campo]: valor });
    expect(res.status).toBe(400);
    expect(efMock).not.toHaveBeenCalled();
  });

  it('teste sem momento ou com um que não existe vira 400', async () => {
    expect((await postMomento('teste', {})).status).toBe(400);
    expect((await postMomento('teste', { momento: 'todos' })).status).toBe(400);
    expect(efMock).not.toHaveBeenCalled();
  });
});

describe('a falha da EF', () => {
  it.each([
    ['semana', () => post('decidir', DECISAO)],
    ['momento', () => postMomento('decidir', DO_MOMENTO)],
  ])('409 do decidir chega como 409: %s', async (_, chamar) => {
    ef(409, { success: false, error: 'o texto mudou, confira de novo' });
    const res = await chamar();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('EMAILS_TEXTO_MUDOU');
  });

  it.each(ROTAS)('%s: erro da EF, success false e queda viram 502 genérico', async (_, chamar) => {
    const respostas = [
      () => ef(500, { error: 'relation segredo' }),
      () => ef(200, { success: false, error: 'segredo' }),
      () => efMock.mockRejectedValue(new Error('segredo')),
    ];
    for (const preparar of respostas) {
      preparar();
      const res = await chamar(adminToken());
      expect(res.status).toBe(502);
      expect(JSON.stringify(res.body)).not.toContain('segredo');
    }
  });
});
