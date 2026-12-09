// A aba B2B devolve, em cada contato, o estabelecimento: clinic_id e clinic_name
// (mensageria B2B, etapa 1b).
//
// ── O ALCANCE ──────────────────────────────────────────────────────────────
// PEGA:
//   · o contato cujo telefone casa com uma clínica (phone_normalized, phone ou
//     alt_phone_normalized) saindo sem clinic_id/clinic_name;
//   · o contato que não casa saindo com uma clínica qualquer, em vez de null;
//   · o telefone que casa com DUAS clínicas escolhendo a mais antiga, ou uma
//     escolha que depende da ordem das linhas (sem ORDER BY / sem LIMIT 1);
//   · o recuo para contacts.clinic_id sumindo (o painel do contato perderia os
//     agendamentos) ou passando na frente do casamento pelo telefone;
//   · a resposta da aba B2B perdendo os campos no caminho (service + separação
//     por número, com e sem o número do estabelecimento);
//   · as outras abas e a contagem ganhando a subconsulta.
// NÃO PEGA:
//   · se o SQL roda no Postgres de verdade (a suíte não tem banco). O banco
//     dublê abaixo INTERPRETA o SQL que o repositório gera para essas colunas
//     (WHERE, ORDER BY, LIMIT) sobre tabelas em memória; se o formato do SQL
//     mudar, o dublê falha alto em vez de passar calado.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const TUTOR = '587778224419344';
const ESTABELECIMENTO = '714853578383901';

// ── O banco dublê ───────────────────────────────────────────────────────────
const banco = { contacts: [], clinics: [] };

const normal = (sql) => sql.replace(/\s+/g, ' ').trim();

/** Avalia `cl.<col> = "Contact".<col>` numa clínica e num contato, com o NULL do SQL. */
const avaliarIgualdade = (pred, cl, contato) => {
  const m = pred.trim().match(/^cl\.(\w+) = "Contact"\.(\w+)$/);
  if (!m) throw new Error(`banco dublê não entende o predicado: ${pred}`);
  const a = cl[m[1]];
  const b = contato[m[2]];
  if (a == null || b == null) return null;
  return a === b;
};
const avaliarOu = (expr, cl, contato) => {
  const valores = expr.split(' OR ').map((p) => avaliarIgualdade(p, cl, contato));
  if (valores.includes(true)) return true;
  return valores.includes(null) ? null : false;
};

const comparar = (a, b) => {
  if (a === b) return 0;
  return a < b ? -1 : 1;
};

/** Executa a subconsulta escalar de clinicaDoContatoSql para um contato. */
const executarSubconsulta = (sqlBruto, contato) => {
  const sql = normal(sqlBruto);
  const m = sql.match(/^\( SELECT cl\.(\w+) FROM clinics cl WHERE (.+) ORDER BY (.+) LIMIT 1 \)$/);
  if (!m) throw new Error(`banco dublê não entende a subconsulta: ${sql}`);
  const [, coluna, where, orderBy] = m;

  const primeira = orderBy.match(/^\((.+?)\) IS TRUE DESC, (.+)$/);
  if (!primeira) throw new Error(`banco dublê não entende o ORDER BY: ${orderBy}`);
  const chaves = [
    (cl) => [avaliarOu(primeira[1], cl, contato) === true ? 1 : 0, 'DESC', false],
    ...primeira[2].split(', ').map((item) => {
      const o = item.match(/^cl\.(\w+) (ASC|DESC)( NULLS LAST)?$/);
      if (!o) throw new Error(`banco dublê não entende o item do ORDER BY: ${item}`);
      return (cl) => [cl[o[1]] ?? null, o[2], !!o[3]];
    }),
  ];

  /** Compara duas linhas por uma chave; 0 = empate, passa para a próxima. */
  const porChave = (chave, x, y) => {
    const [a, dir, nullsLast] = chave(x);
    const [b] = chave(y);
    if (a === b) return 0;
    // Postgres: NULL é o maior valor; DESC põe NULL primeiro, salvo NULLS LAST.
    if (a == null || b == null) {
      const nullPrimeiro = dir === 'DESC' && !nullsLast;
      return (a == null) === nullPrimeiro ? -1 : 1;
    }
    const c = comparar(a, b);
    return dir === 'DESC' ? -c : c;
  };
  const linhas = banco.clinics.filter((cl) => avaliarOu(where, cl, contato) === true);
  linhas.sort((x, y) => chaves.reduce((r, chave) => r || porChave(chave, x, y), 0));
  return linhas.length ? linhas[0][coluna] : null;
};

/** O Contact.findAll dublê: devolve os contatos com os atributos literais resolvidos. */
const findAllDoBancoDuble = async (opcoes) => {
  const include = opcoes.attributes?.include || [];
  const exclude = opcoes.attributes?.exclude || [];
  return banco.contacts.map((contato) => {
    const linha = { ...contato };
    exclude.forEach((k) => delete linha[k]);
    include.forEach(([literal, nome]) => {
      linha[nome] =
        nome === 'clinic_id' || nome === 'clinic_name'
          ? executarSubconsulta(literal.val, contato)
          : nome.startsWith('tem_conversa') || nome === 'eh_clinica';
    });
    const dataValues = { ...linha };
    return { ...linha, dataValues, get: () => ({ ...dataValues }) };
  });
};

const listaDeContatos = vi.fn(findAllDoBancoDuble);
const contagemDeContatos = vi.fn(async () => banco.contacts.length);
vi.mock('../models/index.js', () => {
  const vazio = {};
  return {
    ChatHistory: { count: vi.fn(async () => 0), findAll: vi.fn(async () => []) },
    ChatHistoryContacts: vazio,
    Contact: {
      count: (...a) => contagemDeContatos(...a),
      findOne: vi.fn(async () => null),
      findAll: (...a) => listaDeContatos(...a),
      sequelize: { query: vi.fn(async () => []) },
    },
    Order: { findAll: vi.fn(async () => []) },
    OrderItem: vazio,
    Pet: vazio,
    PetBreed: vazio,
    PetFurLength: vazio,
    PetGender: vazio,
    PetOwner: vazio,
    PetOwnerTag: vazio,
    PetSize: vazio,
    PetSubscription: vazio,
    PetType: vazio,
    Template: vazio,
    TemplateVariable: vazio,
    TemplateVariableType: vazio,
  };
});
vi.mock('../../utils/s3.js', () => ({ default: { getObjectSignedUrl: vi.fn() } }));
vi.mock('../../utils/staging-users.helper.js', () => ({ isStagingPhone: vi.fn(async () => true) }));

const { default: ChatRepository } = await import('../repositories/chat-history.repository.js');
const { default: ChatService } = await import('../services/chat-history.service.js');

const CASA = '11111111-1111-1111-1111-111111111111';
const NAO_CASA = '22222222-2222-2222-2222-222222222222';
const DUAS = '33333333-3333-3333-3333-333333333333';
const ALT = '44444444-4444-4444-4444-444444444444';
const SO_VINCULO = '55555555-5555-5555-5555-555555555555';

const K9 = 'aaaaaaaa-0000-0000-0000-000000000001';
const VELHA = 'aaaaaaaa-0000-0000-0000-000000000002';
const NOVA = 'aaaaaaaa-0000-0000-0000-000000000003';
const PELO_ALT = 'aaaaaaaa-0000-0000-0000-000000000004';
const VINCULADA = 'aaaaaaaa-0000-0000-0000-000000000005';

const contato = (id, cellphone, extra = {}) => ({
  id,
  cellphone,
  profile_name: `contato ${id.slice(0, 1)}`,
  clinic_id: null,
  is_being_attended: false,
  is_being_attended_b2b: false,
  chatHistory: [],
  ...extra,
});

beforeEach(() => {
  vi.restoreAllMocks();
  listaDeContatos.mockClear();
  contagemDeContatos.mockClear();
  process.env.WHATSAPP_PHONE_NUMBER_ID = TUTOR;
  process.env.WHATSAPP_B2B_PHONE_NUMBER_ID = ESTABELECIMENTO;
  process.env.WHATSAPP_B2B_ENVIO_LIGADO = 'on';
  banco.clinics = [
    {
      id: K9,
      name: 'K9 Adestramento',
      phone_normalized: '5531900000001',
      phone: null,
      alt_phone_normalized: null,
      created_at: '2026-10-01T00:00:00Z',
    },
    // Duas clínicas com o mesmo telefone: a NOVA é a mais recente. A velha vem
    // primeiro na tabela para a ordem das linhas não decidir por acaso.
    {
      id: VELHA,
      name: 'Petshop Velho',
      phone_normalized: null,
      phone: '5531900000003',
      alt_phone_normalized: null,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: NOVA,
      name: 'Petshop Novo',
      phone_normalized: '5531900000003',
      phone: null,
      alt_phone_normalized: null,
      created_at: '2026-11-01T00:00:00Z',
    },
    {
      id: PELO_ALT,
      name: 'Banho e Tosa Alternativo',
      phone_normalized: '5531900000099',
      phone: null,
      alt_phone_normalized: '5531900000004',
      created_at: '2026-09-01T00:00:00Z',
    },
    // A clínica do vínculo é a mais nova de todas: só aparece quando o telefone não casa.
    {
      id: VINCULADA,
      name: 'Clínica do Vínculo',
      phone_normalized: '5531900000077',
      phone: null,
      alt_phone_normalized: null,
      created_at: '2026-12-01T00:00:00Z',
    },
  ];
  banco.contacts = [
    contato(CASA, '5531900000001'),
    contato(NAO_CASA, '5531900000002'),
    contato(DUAS, '5531900000003', { clinic_id: VINCULADA }),
    contato(ALT, '5531900000004'),
    contato(SO_VINCULO, '5531900000005', { clinic_id: VINCULADA }),
  ];
});

const opcoesDaLista = () => listaDeContatos.mock.calls.at(-1)[0];
const porId = (contatos) => Object.fromEntries(contatos.map((c) => [c.id, c]));

describe('🚨 a aba B2B devolve o estabelecimento de cada contato', () => {
  it('casa pelo telefone, não casa = null, duas clínicas = a mais recente', async () => {
    const { contacts } = await ChatRepository.getAllContactsWithMessages({
      role: 'admin',
      page: 1,
      limit: 15,
      testFilter: 'none',
      b2bFilter: 'only',
    });
    const c = porId(contacts);

    expect(c[CASA]).toMatchObject({ clinic_id: K9, clinic_name: 'K9 Adestramento' });
    expect(c[NAO_CASA]).toMatchObject({ clinic_id: null, clinic_name: null });
    // Casa com a VELHA (phone) e a NOVA (phone_normalized): vence a mais recente,
    // e também na frente do clinic_id que o contato guarda.
    expect(c[DUAS]).toMatchObject({ clinic_id: NOVA, clinic_name: 'Petshop Novo' });
    expect(c[ALT]).toMatchObject({ clinic_id: PELO_ALT, clinic_name: 'Banho e Tosa Alternativo' });
    // Sem clínica pelo telefone, fica a que o contato já guardava.
    expect(c[SO_VINCULO]).toMatchObject({
      clinic_id: VINCULADA,
      clinic_name: 'Clínica do Vínculo',
    });
  });

  const conferirAResposta = async () => {
    const { contacts, totalItems } = await ChatService.getAllB2bContacts({
      role: 'attendant',
      page: 1,
      limit: 15,
    });
    // Com o número, cada contato vira uma entrada por conversa; os campos vão junto.
    const c = porId(contacts);

    expect(totalItems).toBe(5);
    expect(c[CASA]).toMatchObject({ clinic_id: K9, clinic_name: 'K9 Adestramento' });
    expect(c[NAO_CASA]).toMatchObject({ clinic_id: null, clinic_name: null });
    expect(c[DUAS]).toMatchObject({ clinic_id: NOVA, clinic_name: 'Petshop Novo' });
  };

  it('chega na resposta da rota (service) com o número do estabelecimento', conferirAResposta);

  it('chega na resposta da rota (service) sem o número do estabelecimento', async () => {
    delete process.env.WHATSAPP_B2B_PHONE_NUMBER_ID;
    await conferirAResposta();
  });

  it('a subconsulta é escalar, parametrizada por coluna do banco e sem a coluna crua duplicada', async () => {
    await ChatRepository.getAllContactsWithMessages({
      role: 'admin',
      page: 1,
      limit: 15,
      b2bFilter: 'only',
    });
    const { attributes } = opcoesDaLista();

    expect(attributes.exclude).toEqual(['clinic_id']);
    const literais = Object.fromEntries(
      attributes.include.map(([lit, nome]) => [nome, normal(lit.val || '')]),
    );
    expect(literais.clinic_id).toContain('LIMIT 1');
    expect(literais.clinic_name).toContain('SELECT cl.name FROM clinics cl');
    // Só referências a colunas: nenhum valor vindo de fora no texto.
    expect(literais.clinic_id).not.toMatch(/'/);
    expect(literais.clinic_name).not.toMatch(/'/);
  });

  it('as outras abas e a contagem não ganham a subconsulta', async () => {
    await ChatRepository.getAllContactsWithMessages({ role: 'admin', page: 1, limit: 15 });
    const { attributes } = opcoesDaLista();
    const contagem = contagemDeContatos.mock.calls.at(-1)[0];

    expect(attributes.exclude).toBeUndefined();
    expect(attributes.include.map(([, nome]) => nome)).not.toContain('clinic_name');
    expect(contagem.attributes).toBeUndefined();
  });
});
