// Seção Experiências do painel interno (só leitura de experiencias_sessoes).
// Modelo: dashboard-retrospectiva-2026.test.js (httpRequest real, banco e
// fetch do Storage como dublês).
//
// PEGA: gate (401 sem token, 403 para clínica e tutor, sem tocar no banco);
// celular completo ou `dados` vazando na lista; máscara saindo do servidor;
// filtro de persona sintética saindo do SQL; days/experiencia/:sessao sem
// validação ou interpolados no SQL; rg_url ausente quando há imagem.
// NÃO PEGA: o SQL contra um Postgres de verdade (o banco é dublê).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import { httpRequest, adminToken, superAdminToken, clinicToken, petOwnerToken } from './helpers.js';

const pgQuery = vi.fn();
vi.mock('../../config/database.js', () => ({ sequelize: { query: vi.fn(async () => []) } }));
vi.mock('../../config/postgres.js', () => ({ pgQuery: (...a) => pgQuery(...a) }));

process.env.SUPABASE_URL = 'https://exemplo.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'chave-de-teste';

const { default: router } = await import('../routes/private/admin-experiencias.routes.js');
const { mascararCelular } = await import('../services/admin-experiencias.service.js');

const fetchOriginal = globalThis.fetch;
const storageMock = vi.fn();
globalThis.fetch = (url, init) =>
  String(url).startsWith('http://127.0.0.1') ? fetchOriginal(url, init) : storageMock(url, init);

const app = express();
app.use(express.json());
app.use('/api/admin', router);

const LINHA = {
  sessao: 'abc123XYZ',
  experiencia: 'D',
  origem: 'instagram',
  etapas: [{ etapa: 'inicio' }],
  terminou_em: null,
  consentimento_em: '2026-12-14T10:00:00Z',
  celular: '5531987654321',
  criado_em: '2026-12-14T09:00:00Z',
  atualizado_em: '2026-12-14T09:05:00Z',
};

beforeEach(() => {
  pgQuery.mockReset();
  storageMock.mockReset();
});

describe('GET /api/admin/experiencias/sessoes', () => {
  it('sem token dá 401; clínica e tutor dão 403 sem tocar no banco', async () => {
    expect((await httpRequest(app, { path: '/api/admin/experiencias/sessoes' })).status).toBe(401);
    const respostas = await Promise.all(
      [clinicToken(), petOwnerToken()].map((token) =>
        httpRequest(app, { path: '/api/admin/experiencias/sessoes', token }),
      ),
    );
    expect(respostas.map((r) => r.status)).toEqual([403, 403]);
    expect(pgQuery).not.toHaveBeenCalled();
  });

  it('devolve a lista com celular mascarado, sem celular completo e sem dados', async () => {
    pgQuery.mockResolvedValue({ rows: [{ ...LINHA }] });
    const r = await httpRequest(app, {
      path: '/api/admin/experiencias/sessoes?days=7&experiencia=D',
      token: adminToken(),
    });
    expect(r.status).toBe(200);
    const [s] = r.body.sessoes;
    expect(s.celular_mascarado).toBe('•••• 4321');
    expect(s).not.toHaveProperty('celular');
    expect(s).not.toHaveProperty('dados');
    expect(JSON.stringify(r.body)).not.toContain('987654321');
    const [sql, params] = pgQuery.mock.calls[0];
    expect(params).toEqual([7, 'D']);
    expect(sql).toContain("NOT LIKE '5500000%'");
    expect(sql).not.toMatch(/\bs\.dados\b/);
    expect(sql).not.toContain("'D'");
  });

  it('superAdmin entra; sem filtro manda só days (padrão 30)', async () => {
    pgQuery.mockResolvedValue({ rows: [] });
    const r = await httpRequest(app, {
      path: '/api/admin/experiencias/sessoes',
      token: superAdminToken(),
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ sessoes: [] });
    expect(pgQuery.mock.calls[0][1]).toEqual([30]);
  });

  it.each(['0', '366', 'abc', '7;drop', '-1'])('days=%s dá 400', async (d) => {
    const r = await httpRequest(app, {
      path: `/api/admin/experiencias/sessoes?days=${encodeURIComponent(d)}`,
      token: adminToken(),
    });
    expect(r.status).toBe(400);
    expect(pgQuery).not.toHaveBeenCalled();
  });

  it.each(['X', 'd', "D' OR 1=1"])('experiencia=%s dá 400', async (e) => {
    const r = await httpRequest(app, {
      path: `/api/admin/experiencias/sessoes?experiencia=${encodeURIComponent(e)}`,
      token: adminToken(),
    });
    expect(r.status).toBe(400);
    expect(pgQuery).not.toHaveBeenCalled();
  });

  it('falha do banco vira 500 sem a mensagem crua', async () => {
    pgQuery.mockRejectedValue(new Error('relation segredo does not exist'));
    const r = await httpRequest(app, {
      path: '/api/admin/experiencias/sessoes',
      token: adminToken(),
    });
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('segredo');
  });
});

describe('GET /api/admin/experiencias/sessoes/:sessao', () => {
  it('clínica dá 403', async () => {
    const r = await httpRequest(app, {
      path: '/api/admin/experiencias/sessoes/abc123XYZ',
      token: clinicToken(),
    });
    expect(r.status).toBe(403);
    expect(pgQuery).not.toHaveBeenCalled();
  });

  it('devolve celular, dados, aparelho e rg_url assinada de vida curta', async () => {
    pgQuery.mockResolvedValue({
      rows: [
        {
          ...LINHA,
          dados: { nome: 'Ana' },
          aparelho: 'iPhone',
          rg_imagem_path: 'experiencias-rg/abc/rg.jpg',
        },
      ],
    });
    storageMock.mockResolvedValue({
      ok: true,
      json: async () => ({ signedURL: '/object/sign/experiencias-rg/abc/rg.jpg?token=t' }),
    });
    const r = await httpRequest(app, {
      path: '/api/admin/experiencias/sessoes/abc123XYZ',
      token: adminToken(),
    });
    expect(r.status).toBe(200);
    const s = r.body.sessao;
    expect(s.celular).toBe('5531987654321');
    expect(s.dados).toEqual({ nome: 'Ana' });
    expect(s.aparelho).toBe('iPhone');
    expect(s.rg_url).toBe(
      'https://exemplo.supabase.co/storage/v1/object/sign/experiencias-rg/abc/rg.jpg?token=t',
    );
    expect(s).not.toHaveProperty('rg_imagem_path');
    const [url, init] = storageMock.mock.calls[0];
    expect(url).toBe(
      'https://exemplo.supabase.co/storage/v1/object/sign/experiencias-rg/abc/rg.jpg',
    );
    expect(JSON.parse(init.body).expiresIn).toBeLessThanOrEqual(600);
    const [sql, params] = pgQuery.mock.calls[0];
    expect(params).toEqual(['abc123XYZ']);
    expect(sql).toContain("NOT LIKE '5500000%'");
  });

  it('sem imagem, rg_url null e Storage não é chamado', async () => {
    pgQuery.mockResolvedValue({
      rows: [{ ...LINHA, dados: {}, aparelho: null, rg_imagem_path: null }],
    });
    const r = await httpRequest(app, {
      path: '/api/admin/experiencias/sessoes/abc123XYZ',
      token: superAdminToken(),
    });
    expect(r.body.sessao.rg_url).toBeNull();
    expect(storageMock).not.toHaveBeenCalled();
  });

  it('sessão inexistente dá 404', async () => {
    pgQuery.mockResolvedValue({ rows: [] });
    const r = await httpRequest(app, {
      path: '/api/admin/experiencias/sessoes/naoexiste1',
      token: adminToken(),
    });
    expect(r.status).toBe(404);
  });

  it.each(['abc', "abc123'--", 'a'.repeat(65), 'abc 123x'])(':sessao=%s dá 400', async (id) => {
    const r = await httpRequest(app, {
      path: `/api/admin/experiencias/sessoes/${encodeURIComponent(id)}`,
      token: adminToken(),
    });
    expect(r.status).toBe(400);
    expect(pgQuery).not.toHaveBeenCalled();
  });
});

describe('mascararCelular', () => {
  it('guarda só os 4 últimos dígitos', () => {
    expect(mascararCelular('5531987654321')).toBe('•••• 4321');
    expect(mascararCelular('123')).toBe('••••');
    expect(mascararCelular(null)).toBeNull();
  });
});
