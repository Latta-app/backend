// A aba Plataforma da Mensageria B2B: as conversas dos estabelecimentos com o
// Lattinha dentro da plataforma, SÓ LEITURA, atrás do gate de admin.
//
// ── O ALCANCE ──────────────────────────────────────────────────────────────
// PEGA:
//   · o gate saindo das rotas novas: sem token → 401; clínica e tutor → 403,
//     sem tocar no banco; admin e superAdmin chegam no handler;
//   · uma rota de escrita nascendo sob /b2b/plataforma (só GET);
//   · um SQL de escrita (INSERT, UPDATE, DELETE) no service;
//   · a mensagem que veio do celular (`origem = 'whatsapp'`) entrando na aba
//     (ela já mora na aba Latta Pro) ou a fatia de CLIENTE entrando no lugar
//     da Geral;
//   · id torto chegando ao banco (vira 400 antes do SQL);
//   · o filtro por estabelecimento e a conversa antiga (conversa_id nulo)
//     chegando trocados nos parâmetros do SQL;
//   · as mensagens saindo fora da ordem de leitura, e o lado de quem falou
//     trocado (Lattinha x pessoa).
// NÃO PEGA:
//   · se o SQL roda no Postgres de verdade (a suíte não tem banco). O modelo
//     do SQL é o espelho da painel-api (lib/banco/acompanhamento.ts), que roda
//     em produção sobre as mesmas tabelas.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import { httpRequest, adminToken, superAdminToken, clinicToken, petOwnerToken } from './helpers.js';

const pgQuery = vi.fn(async () => ({ rows: [] }));
vi.mock('../../config/postgres.js', () => ({ pgQuery: (...a) => pgQuery(...a) }));

const { default: router } = await import('../routes/private/admin-b2b.routes.js');
const { listarConversas, mensagensDaConversa } = await import(
  '../services/admin-b2b-plataforma.service.js'
);

const CLINICA = '11111111-2222-4333-8444-555555555555';
const FATIA = '22222222-3333-4444-8555-666666666666';
const CONVERSA = '33333333-4444-4555-8666-777777777777';

const rotas = router.stack
  .filter((c) => c.route)
  .map((c) => ({
    caminho: c.route.path,
    metodos: Object.keys(c.route.methods).map((m) => m.toUpperCase()),
  }));

const app = () => {
  const a = express();
  a.use(express.json());
  a.use('/api/admin', router);
  return a;
};

beforeEach(() => {
  pgQuery.mockReset();
  pgQuery.mockImplementation(async () => ({ rows: [] }));
});

describe('as rotas da aba Plataforma', () => {
  it('existem e são só GET', () => {
    const daPlataforma = rotas.filter((r) => r.caminho.startsWith('/b2b/plataforma'));
    expect(daPlataforma.flatMap((r) => r.metodos.map((m) => `${m} ${r.caminho}`)).sort()).toEqual([
      'GET /b2b/plataforma/conversas',
      'GET /b2b/plataforma/conversas/:clinicId/:fatiaId/mensagens',
    ]);
  });
});

describe('🚨 o gate: verifyToken + checkRole(admin, superAdmin)', () => {
  const caminhos = [
    '/api/admin/b2b/plataforma/conversas',
    `/api/admin/b2b/plataforma/conversas/${CLINICA}/${FATIA}/mensagens`,
  ];

  it.each(caminhos)('%s sem token → 401, sem banco', async (path) => {
    const res = await httpRequest(app(), { path });
    expect(res.status).toBe(401);
    expect(pgQuery).not.toHaveBeenCalled();
  });

  it.each(caminhos)('%s com token de CLÍNICA → 403, sem banco', async (path) => {
    const res = await httpRequest(app(), { path, token: clinicToken() });
    expect(res.status).toBe(403);
    expect(pgQuery).not.toHaveBeenCalled();
  });

  it.each(caminhos)('%s com token de TUTOR → 403, sem banco', async (path) => {
    const res = await httpRequest(app(), { path, token: petOwnerToken() });
    expect(res.status).toBe(403);
    expect(pgQuery).not.toHaveBeenCalled();
  });

  it.each(caminhos)('%s com admin e superAdmin chega no handler', async (path) => {
    const respostas = await Promise.all(
      [adminToken(), superAdminToken()].map((token) => httpRequest(app(), { path, token })),
    );
    respostas.forEach((res) => {
      expect(res.status).toBe(200);
      expect(res.body?.code).toMatch(/^B2B_PLATAFORMA_/);
    });
  });
});

describe('os parâmetros', () => {
  it('clinic_id torto → 400 sem chamar o banco', async () => {
    const res = await httpRequest(app(), {
      path: '/api/admin/b2b/plataforma/conversas?clinic_id=1;drop',
      token: adminToken(),
    });
    expect(res.status).toBe(400);
    expect(pgQuery).not.toHaveBeenCalled();
  });

  it.each([
    `/api/admin/b2b/plataforma/conversas/nao-e-uuid/${FATIA}/mensagens`,
    `/api/admin/b2b/plataforma/conversas/${CLINICA}/nao-e-uuid/mensagens`,
    `/api/admin/b2b/plataforma/conversas/${CLINICA}/${FATIA}/mensagens?conversa_id=x`,
  ])('%s → 400 sem chamar o banco', async (path) => {
    const res = await httpRequest(app(), { path, token: adminToken() });
    expect(res.status).toBe(400);
    expect(pgQuery).not.toHaveBeenCalled();
  });

  it('sem clinic_id a lista é de todos (null), com ele é de um estabelecimento', async () => {
    await httpRequest(app(), { path: '/api/admin/b2b/plataforma/conversas', token: adminToken() });
    expect(pgQuery.mock.calls[0][1][0]).toBeNull();
    await httpRequest(app(), {
      path: `/api/admin/b2b/plataforma/conversas?clinic_id=${CLINICA}`,
      token: adminToken(),
    });
    expect(pgQuery.mock.calls[1][1][0]).toBe(CLINICA);
  });

  it('sem conversa_id é a conversa antiga (null); com ele, a conversa pedida', async () => {
    const base = `/api/admin/b2b/plataforma/conversas/${CLINICA}/${FATIA}/mensagens`;
    await httpRequest(app(), { path: base, token: adminToken() });
    expect(pgQuery.mock.calls[0][1].slice(0, 3)).toEqual([CLINICA, FATIA, null]);
    await httpRequest(app(), { path: `${base}?conversa_id=${CONVERSA}`, token: adminToken() });
    expect(pgQuery.mock.calls[1][1].slice(0, 3)).toEqual([CLINICA, FATIA, CONVERSA]);
  });

  it.each([
    '/api/admin/b2b/plataforma/conversas',
    `/api/admin/b2b/plataforma/conversas/${CLINICA}/${FATIA}/mensagens`,
  ])('%s: erro do banco vira 500 sem o texto do Postgres', async (path) => {
    pgQuery.mockImplementation(async () => {
      throw new Error('relation "public.painel_mensagem_fatia" does not exist');
    });
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await httpRequest(app(), { path, token: adminToken() });
    erro.mockRestore();
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/painel_mensagem_fatia|relation/);
  });

  it('o limite tem teto', async () => {
    await listarConversas({ limite: 99999 });
    await mensagensDaConversa({ clinicId: CLINICA, fatiaId: FATIA, limite: 99999 });
    expect(pgQuery.mock.calls[0][1][1]).toBe(200);
    expect(pgQuery.mock.calls[1][1][3]).toBe(300);
  });
});

describe('🚨 o SQL é só leitura e só da conversa com o Lattinha', () => {
  const sqlDe = async () => {
    await listarConversas();
    await mensagensDaConversa({ clinicId: CLINICA, fatiaId: FATIA });
    return pgQuery.mock.calls.map((c) => c[0].replace(/\s+/g, ' '));
  };

  it('nenhum comando de escrita', async () => {
    (await sqlDe()).forEach((sql) => {
      expect(sql).not.toMatch(/\b(insert|update|delete|truncate|alter|drop)\b/i);
    });
  });

  it('o que veio do celular fica de fora e só a Geral entra', async () => {
    (await sqlDe()).forEach((sql) => {
      expect(sql).toContain("m.origem <> 'whatsapp'");
      expect(sql).toContain("f.tipo = 'geral'");
    });
  });
});

describe('o formato da resposta', () => {
  it('a lista traz estabelecimento, pessoa e o lado da última fala', async () => {
    pgQuery.mockImplementationOnce(async () => ({
      rows: [
        {
          clinic_id: CLINICA,
          estabelecimento: 'Banho e Tosa do Bairro',
          fatia_id: FATIA,
          conversa_id: null,
          contato_id: 'c1',
          pessoa: 'Ana',
          da_latta: false,
          mensagens: '4',
          comecou: '2026-12-08T10:00:00Z',
          ultima: '2026-12-08T10:05:00Z',
          ultimo_texto: 'Certo, então seriam 8 aulas?',
          ultima_origem: 'latta',
          titulo: 'Quero cadastrar um pacote',
        },
      ],
    }));
    const [c] = await listarConversas();
    expect(c).toMatchObject({
      clinicId: CLINICA,
      estabelecimento: 'Banho e Tosa do Bairro',
      conversaId: null,
      pessoa: 'Ana',
      mensagens: 4,
      ultimoLado: 'lattinha',
      titulo: 'Quero cadastrar um pacote',
    });
  });

  it('as mensagens saem em ordem de leitura, com o lado certo', async () => {
    // O banco devolve da mais nova para a mais antiga (order by ordem desc).
    pgQuery.mockImplementationOnce(async () => ({
      rows: [
        { id: 'm2', origem: 'latta', texto: 'Oi, Ana!', created_at: '2026-12-08T10:01:00Z' },
        { id: 'm1', origem: 'painel', texto: 'Oi', created_at: '2026-12-08T10:00:00Z' },
      ],
    }));
    const ms = await mensagensDaConversa({ clinicId: CLINICA, fatiaId: FATIA });
    expect(ms.map((m) => [m.id, m.lado])).toEqual([
      ['m1', 'pessoa'],
      ['m2', 'lattinha'],
    ]);
  });
});
