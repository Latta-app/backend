// A rota da página Conversão, só de leitura.
// Modelo: dashboard-retrospectiva-2026.test.js (mesma EF, mesma família de rota).
//
// ── O ALCANCE ──────────────────────────────────────────────────────────────
// PEGA:
//   · o gate saindo da rota: sem token → 401; clínica e tutor → 403, sem
//     chamar a EF; admin, superAdmin e attendant chegam no handler;
//   · a rota nascendo com outro método além de GET;
//   · a action errada (ou parâmetros a mais) chegando na EF;
//   · uma janela fora de 7d/30d/90d chegando na EF, ou virando erro;
//   · o JSON da EF sendo transformado no caminho até o navegador;
//   · a falha da EF virando 500, ou vazando o texto cru da EF na resposta.
// NÃO PEGA:
//   · o que a EF calcula (o fetch é dublê). A action conversao mora
//     na EF dashboard-metrics, no monorepo.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import {
  httpRequest,
  adminToken,
  superAdminToken,
  clinicToken,
  petOwnerToken,
  signToken,
} from './helpers.js';

// A rota importa o middleware de auth; o banco fica de fora.
vi.mock('../../config/database.js', () => ({ sequelize: { query: vi.fn(async () => []) } }));
vi.mock('../../config/postgres.js', () => ({ pgQuery: vi.fn(async () => []) }));

process.env.SUPABASE_URL = 'https://exemplo.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'chave-de-teste';

const { default: router } = await import('../routes/private/dashboard.routes.js');

// O fetch da EF é dublê; o do httpRequest (127.0.0.1) passa pelo original.
const fetchOriginal = globalThis.fetch;
const efMock = vi.fn();
globalThis.fetch = (url, init) =>
  String(url).startsWith('http://127.0.0.1') ? fetchOriginal(url, init) : efMock(url, init);

const PATH = '/api/admin/dashboard/conversao';

const RESPOSTA_DA_EF = {
  periodo: { dias: 30, de: '2026-11-29', ate: '2026-12-28', dias_fechados: 30 },
  consertar: [
    { titulo: 'Erro ao conectar a conta', porque: '5 pessoas pararam nisso', pessoas: 5 },
  ],
  conta: [{ chave: 'chegaram', nome: 'Mandaram a primeira mensagem', pessoas: 19, antes: 25 }],
  jornadas: [],
  queixas: [
    {
      tema: 'travou',
      nome: 'Travou ou deu erro',
      pessoas: 4,
      antes: 1,
      exemplos: ['o código não chegou'],
      sugestao: null,
    },
  ],
  motivos: [],
  avisos: [],
};

const app = () => {
  const a = express();
  a.use(express.json());
  a.use('/api/admin/dashboard', router);
  return a;
};

const attendantToken = () =>
  signToken({ id: 'at-1', email: 'atendente@latta.com', role: { role: 'attendant' } });

beforeEach(() => {
  efMock.mockReset();
  efMock.mockResolvedValue({ ok: true, json: async () => RESPOSTA_DA_EF });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('a rota', () => {
  it('existe só como GET', () => {
    const r = router.stack.find((l) => l.route?.path === '/conversao')?.route;
    expect(r).toBeTruthy();
    expect(Object.keys(r.methods)).toEqual(['get']);
  });
});

describe('🚨 o gate: verifyToken + checkRole(admin, superAdmin, attendant)', () => {
  it('sem token → 401, sem chamar a EF', async () => {
    const res = await httpRequest(app(), { path: PATH });
    expect(res.status).toBe(401);
    expect(efMock).not.toHaveBeenCalled();
  });

  it.each([
    ['clínica', clinicToken],
    ['tutor', petOwnerToken],
  ])('token de %s → 403, sem chamar a EF', async (_, token) => {
    const res = await httpRequest(app(), { path: PATH, token: token() });
    expect(res.status).toBe(403);
    expect(efMock).not.toHaveBeenCalled();
  });

  it.each([
    ['admin', adminToken],
    ['superAdmin', superAdminToken],
    ['attendant', attendantToken],
  ])('token de %s chega no handler', async (_, token) => {
    const res = await httpRequest(app(), { path: PATH, token: token() });
    expect(res.status).toBe(200);
    expect(efMock).toHaveBeenCalledTimes(1);
  });
});

describe('o repasse para a EF', () => {
  const paramsDaChamada = () => {
    const u = new URL(efMock.mock.calls[0][0]);
    expect(u.origin).toBe('https://exemplo.supabase.co');
    expect(u.pathname).toBe('/functions/v1/dashboard-metrics');
    return Object.fromEntries(u.searchParams.entries());
  };

  it.each(['7d', '30d', '90d'])('window=%s chega na EF, sem outros parâmetros', async (janela) => {
    await httpRequest(app(), {
      path: `${PATH}?window=${janela}&include_test=true&phone=5531999999999`,
      token: adminToken(),
    });
    expect(paramsDaChamada()).toEqual({ action: 'conversao', window: janela });
    expect(efMock.mock.calls[0][1].headers.Authorization).toBe('Bearer chave-de-teste');
  });

  it.each([
    ['sem window', ''],
    ['24h (vale nas vizinhas, aqui não)', '?window=24h'],
    ['valor inventado', '?window=1000d'],
    ['window repetida', '?window=7d&window=90d'],
  ])('%s vira 30d', async (_, query) => {
    const res = await httpRequest(app(), { path: `${PATH}${query}`, token: adminToken() });
    expect(res.status).toBe(200);
    expect(paramsDaChamada()).toEqual({ action: 'conversao', window: '30d' });
  });

  it('refresh=1 chega na EF', async () => {
    await httpRequest(app(), { path: `${PATH}?window=7d&refresh=1`, token: adminToken() });
    expect(paramsDaChamada()).toEqual({ action: 'conversao', window: '7d', refresh: '1' });
  });

  it('devolve o JSON da EF sem transformar', async () => {
    const res = await httpRequest(app(), { path: PATH, token: adminToken() });
    expect(res.status).toBe(200);
    expect(res.body.code).toBe('DASHBOARD_CONVERSAO_RETRIEVED');
    expect(res.body.data).toEqual(RESPOSTA_DA_EF);
  });
});

describe('a falha da EF', () => {
  it('vira 502 com mensagem genérica, sem o texto cru da EF', async () => {
    efMock.mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'relation "conversao_segredo_interno" does not exist',
    });
    const res = await httpRequest(app(), { path: PATH, token: adminToken() });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('DASHBOARD_CONVERSAO_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/conversao_segredo_interno|dashboard-metrics|500/);
  });

  it('a EF fora do ar (fetch rejeita) também vira 502', async () => {
    efMock.mockRejectedValue(new Error('ECONNRESET'));
    const res = await httpRequest(app(), { path: PATH, token: adminToken() });
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toMatch(/ECONNRESET/);
  });
});
