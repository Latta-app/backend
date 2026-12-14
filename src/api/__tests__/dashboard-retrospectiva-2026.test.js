// A seção de acompanhamento da Retrospectiva 2026, só de leitura.
// Modelo: dashboard-contador-mensagens.test.js (mesma EF, mesma família de rota).
//
// ── O ALCANCE ──────────────────────────────────────────────────────────────
// PEGA:
//   · o gate saindo da rota: sem token → 401; clínica e tutor → 403, sem
//     chamar a EF; admin, superAdmin e attendant chegam no handler;
//   · a rota nascendo com outro método além de GET;
//   · a action errada (ou parâmetros a mais) chegando na EF;
//   · o JSON da EF sendo transformado no caminho até o navegador;
//   · a falha da EF virando 500, ou vazando o texto cru da EF na resposta.
// NÃO PEGA:
//   · o que a EF calcula (o fetch é dublê). A action retrospectiva_2026 mora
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

const PATH = '/api/admin/dashboard/retrospectiva-2026';

const RESPOSTA_DA_EF = {
  gerado_em: '2026-12-14T12:00:00Z',
  funil: {
    paginas: 10,
    enviados: 9,
    abriram: 7,
    comecaram: 6,
    terminaram_desafio: 4,
    responderam_pesquisa: 3,
    viram_recado: 2,
    chegaram_ao_fim: 2,
  },
  compartilhamentos: {
    tutores_que_compartilharam: 2,
    story: 1,
    desafio: 1,
    indicacao: 1,
    amigo_abriu: 1,
    amigo_terminou: 0,
    amigo_cadastro: 0,
    indicado_abriu: 1,
    indicado_cadastro: 0,
  },
  cadastros_por_convite: { mensagens: 3, numeros: 2, viraram_tutor: 1 },
  pesquisa: {
    dia_a_dia: [{ opcao: 'passeio', n: 2 }],
    preocupacao: [{ opcao: 'saude', n: 1 }],
    falta_na_latta: [],
  },
  tutores: [
    {
      slug: 'abc123',
      tutor_nome: 'Ana',
      pets: ['Batman'],
      enviado_em: '2026-12-10T10:00:00Z',
      aberto_em: null,
      visto_em: null,
      aberturas: 0,
      tela_max: 0,
      ultima_tela: null,
      telas_total: 8,
      terminou_desafio_em: null,
      respondido_em: null,
      viu_recado: false,
      contagens: {},
      cadastros_por_convite: 0,
    },
  ],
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
    const r = router.stack.find((l) => l.route?.path === '/retrospectiva-2026')?.route;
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
  it('manda só a action retrospectiva_2026, sem outros parâmetros', async () => {
    await httpRequest(app(), {
      path: `${PATH}?window=7d&include_test=true&refresh=1`,
      token: adminToken(),
    });
    const u = new URL(efMock.mock.calls[0][0]);
    expect(u.origin).toBe('https://exemplo.supabase.co');
    expect(u.pathname).toBe('/functions/v1/dashboard-metrics');
    expect([...u.searchParams.entries()]).toEqual([['action', 'retrospectiva_2026']]);
    expect(efMock.mock.calls[0][1].headers.Authorization).toBe('Bearer chave-de-teste');
  });

  it('devolve o JSON da EF sem transformar', async () => {
    const res = await httpRequest(app(), { path: PATH, token: adminToken() });
    expect(res.status).toBe(200);
    expect(res.body.code).toBe('DASHBOARD_RETROSPECTIVA_2026_RETRIEVED');
    expect(res.body.data).toEqual(RESPOSTA_DA_EF);
  });
});

describe('a falha da EF', () => {
  it('vira 502 com mensagem genérica, sem o texto cru da EF', async () => {
    efMock.mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'relation "retro_segredo_interno" does not exist',
    });
    const res = await httpRequest(app(), { path: PATH, token: adminToken() });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('DASHBOARD_RETROSPECTIVA_2026_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/retro_segredo_interno|dashboard-metrics|500/);
  });

  it('a EF fora do ar (fetch rejeita) também vira 502', async () => {
    efMock.mockRejectedValue(new Error('ECONNRESET'));
    const res = await httpRequest(app(), { path: PATH, token: adminToken() });
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toMatch(/ECONNRESET/);
  });
});
