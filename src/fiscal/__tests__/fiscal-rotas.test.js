// Rotas da porta fiscal de ponta a ponta: HTTP de verdade na porta, HMAC, regras de
// ambiente e certificado, e um "governo" local por mTLS no lugar da Sefin e do ADN.
//
// No fim, a varredura de log: nada do que a porta escreveu no console durante a
// bateria pode conter XML, senha, chave HMAC ou CNPJ (tomador, prestador e o da
// própria Latta).
import express from 'express';
import zlib from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { abrirPfx, criarFonteDeCertificado } from '../certificado.js';
import { cabecalhoAssinado } from '../hmac.js';
import { criarRotasFiscais } from '../rotas.js';
import { comprimir } from '../transporte.js';
import { verificarAssinatura } from '../xml.js';
import {
  CHAVE_DE_ACESSO,
  CNPJ_PRESTADOR,
  CNPJ_TOMADOR,
  dpsDeExemplo,
  eventoDeExemplo,
  gerarAc,
  gerarCertificadoCliente,
  idDaDps,
  subirGovernoFalso,
} from './ajudantes.js';

const CHAVE_SANDBOX = 'a1'.repeat(32);
const CHAVE_PRODUCAO = 'b2'.repeat(32);
const CHAVES = JSON.stringify([
  { nome: 'sandbox', chave: CHAVE_SANDBOX, ambientes: ['producao_restrita'] },
  { nome: 'producao', chave: CHAVE_PRODUCAO, ambientes: ['producao_restrita', 'producao'] },
]);
const PREFIXO = '/api/fiscal/v1';
const NFSE_AUTORIZADA =
  '<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS1"/></NFSe>';

const linhasDoConsole = [];
let ac;
let cliente;
let gov;
let servidor;
let base;
const envDoCertificado = {};
let respostaDoGoverno;

const envAntes = { ...process.env };

beforeAll(async () => {
  ['log', 'info', 'warn', 'error', 'debug'].forEach((metodo) => {
    vi.spyOn(console, metodo).mockImplementation((...args) => {
      linhasDoConsole.push(args.map(String).join(' '));
    });
  });
  ac = gerarAc();
  cliente = gerarCertificadoCliente({ ac });
  gov = await subirGovernoFalso({ ac, responder: (p) => respostaDoGoverno(p) });

  const app = express();
  app.use(
    PREFIXO,
    criarRotasFiscais({
      fonte: criarFonteDeCertificado({ env: envDoCertificado }),
      ambientes: {
        producao_restrita: { sefin: `${gov.url}/SefinNacional`, adn: `${gov.url}/adn` },
        producao: { sefin: `${gov.url}/SefinProducao`, adn: `${gov.url}/adnProducao` },
      },
      caExtra: [ac.certPem],
    }),
  );
  // Como em app.js: o parser JSON global vem DEPOIS da porta.
  app.use(express.json());
  await new Promise((r) => {
    servidor = app.listen(0, '127.0.0.1', r);
  });
  base = `http://127.0.0.1:${servidor.address().port}`;
});

afterAll(async () => {
  await gov.fechar();
  await new Promise((r) => {
    servidor.close(r);
  });
  process.env = { ...envAntes };
  vi.restoreAllMocks();
});

beforeEach(() => {
  process.env.FISCAL_PORTA_CHAVES = CHAVES;
  process.env.FISCAL_GOV_TIMEOUT_CONEXAO_MS = '2000';
  process.env.FISCAL_GOV_TIMEOUT_RESPOSTA_MS = '3000';
  envDoCertificado.FISCAL_CERT_PFX_BASE64 = cliente.pfxBase64;
  envDoCertificado.FISCAL_CERT_SENHA = cliente.senha;
  gov.pedidos.length = 0;
  respostaDoGoverno = () => ({ status: 200, json: { ok: true } });
});

// Chama a porta assinando como a painel-api assinaria.
const chamar = async (
  metodo,
  caminho,
  { corpo, chave = CHAVE_SANDBOX, agora = Date.now(), assinarComo, cabecalho } = {},
) => {
  let texto = '';
  if (typeof corpo === 'string') texto = corpo;
  else if (corpo !== undefined) texto = JSON.stringify(corpo);
  const assinado = assinarComo || { metodo, caminho: `${PREFIXO}${caminho}`, corpo: texto };
  const resposta = await fetch(`${base}${PREFIXO}${caminho}`, {
    method: metodo,
    headers: {
      ...(texto ? { 'content-type': 'application/json' } : {}),
      'x-latta-fiscal': cabecalho ?? cabecalhoAssinado(chave, { ...assinado, agora }),
    },
    body: texto || undefined,
  });
  return { status: resposta.status, json: await resposta.json() };
};

describe('quem pode chamar (HMAC)', () => {
  it('sem FISCAL_PORTA_CHAVES: 503 em tudo (falha fechada)', async () => {
    delete process.env.FISCAL_PORTA_CHAVES;
    const saude = await chamar('GET', '/saude');
    expect(saude.status).toBe(503);
    expect(saude.json.code).toBe('PORTA_SEM_CHAVES');
    const dps = await chamar('POST', '/dps', {
      corpo: { ambiente: 'producao_restrita', xml: dpsDeExemplo() },
    });
    expect(dps.status).toBe(503);
    expect(gov.pedidos).toHaveLength(0);
  });

  it('FISCAL_PORTA_CHAVES torta (chave curta, ambiente inventado): 503', async () => {
    process.env.FISCAL_PORTA_CHAVES = JSON.stringify([
      { nome: 'x', chave: 'abc', ambientes: ['producao'] },
    ]);
    expect((await chamar('GET', '/saude', { chave: 'abc' })).status).toBe(503);
    process.env.FISCAL_PORTA_CHAVES = JSON.stringify([
      { nome: 'x', chave: CHAVE_SANDBOX, ambientes: ['prod'] },
    ]);
    expect((await chamar('GET', '/saude')).status).toBe(503);
  });

  it('aceita a assinatura certa', async () => {
    const r = await chamar('GET', '/saude');
    expect(r.status).toBe(200);
    expect(r.json.ambientesDaChave).toEqual(['producao_restrita']);
  });

  it('recusa assinatura errada, sem cabeçalho e cabeçalho torto', async () => {
    const outraChave = 'c3'.repeat(32);
    const errada = await chamar('GET', '/saude', { chave: outraChave });
    expect(errada.status).toBe(401);
    expect(errada.json).toMatchObject({
      ok: false,
      code: 'ASSINATURA_HMAC',
      detalhe: 'assinatura',
    });
    expect((await chamar('GET', '/saude', { cabecalho: '' })).json.detalhe).toBe('cabecalho');
    expect((await chamar('GET', '/saude', { cabecalho: 't=abc,v1=xyz' })).status).toBe(401);
  });

  it('recusa tempo fora da janela de 300 s (para trás e para frente)', async () => {
    const velho = await chamar('GET', '/saude', { agora: Date.now() - 301_000 });
    expect(velho.status).toBe(401);
    expect(velho.json.detalhe).toBe('fora_da_janela');
    expect((await chamar('GET', '/saude', { agora: Date.now() + 301_000 })).status).toBe(401);
    expect((await chamar('GET', '/saude', { agora: Date.now() - 290_000 })).status).toBe(200);
  });

  it('recusa corpo alterado depois de assinado', async () => {
    const original = JSON.stringify({ ambiente: 'producao_restrita', xml: dpsDeExemplo() });
    const alterado = original.replace('100.00', '999.00');
    const r = await chamar('POST', '/dps', {
      corpo: alterado,
      assinarComo: { metodo: 'POST', caminho: `${PREFIXO}/dps`, corpo: original },
    });
    expect(r.status).toBe(401);
    expect(r.json.detalhe).toBe('assinatura');
    expect(gov.pedidos).toHaveLength(0);
  });

  it('recusa query trocada (o ambiente da URL também é assinado)', async () => {
    const r = await chamar('GET', `/nfse/${CHAVE_DE_ACESSO}?ambiente=producao`, {
      chave: CHAVE_PRODUCAO,
      assinarComo: {
        metodo: 'GET',
        caminho: `${PREFIXO}/nfse/${CHAVE_DE_ACESSO}?ambiente=producao_restrita`,
        corpo: '',
      },
    });
    expect(r.status).toBe(401);
  });

  it('recusa método trocado', async () => {
    const r = await chamar('GET', '/saude', {
      assinarComo: { metodo: 'POST', caminho: `${PREFIXO}/saude`, corpo: '' },
    });
    expect(r.status).toBe(401);
  });

  it('chave do sandbox pedindo produção: 403 AMBIENTE_PROIBIDO, e o governo nem é chamado', async () => {
    const dps = await chamar('POST', '/dps', {
      corpo: { ambiente: 'producao', xml: dpsDeExemplo({ tpAmb: '1' }) },
    });
    expect(dps.status).toBe(403);
    expect(dps.json.code).toBe('AMBIENTE_PROIBIDO');
    const consulta = await chamar('GET', `/nfse/${CHAVE_DE_ACESSO}?ambiente=producao`);
    expect(consulta.json.code).toBe('AMBIENTE_PROIBIDO');
    expect(gov.pedidos).toHaveLength(0);
  });

  it('chave de produção pode produção', async () => {
    const r = await chamar('GET', `/nfse/${CHAVE_DE_ACESSO}?ambiente=producao`, {
      chave: CHAVE_PRODUCAO,
    });
    expect(r.status).toBe(200);
    expect(gov.pedidos[0].url).toBe(`/SefinProducao/nfse/${CHAVE_DE_ACESSO}`);
  });

  it('ambiente desconhecido ou ausente: 400 PEDIDO_INVALIDO', async () => {
    expect((await chamar('GET', `/nfse/${CHAVE_DE_ACESSO}`)).json.code).toBe('PEDIDO_INVALIDO');
    expect((await chamar('GET', `/nfse/${CHAVE_DE_ACESSO}?ambiente=homologacao`)).json.code).toBe(
      'PEDIDO_INVALIDO',
    );
  });
});

describe('certificado', () => {
  it('sem certificado: /saude diz null e as rotas de governo dão 503 SEM_CERTIFICADO', async () => {
    delete envDoCertificado.FISCAL_CERT_PFX_BASE64;
    const saude = await chamar('GET', '/saude');
    expect(saude.json).toEqual({ certificado: null, ambientesDaChave: ['producao_restrita'] });
    const dps = await chamar('POST', '/dps', {
      corpo: { ambiente: 'producao_restrita', xml: dpsDeExemplo() },
    });
    expect(dps.status).toBe(503);
    expect(dps.json.code).toBe('SEM_CERTIFICADO');
    expect(gov.pedidos).toHaveLength(0);
  });

  it('senha errada: SEM_CERTIFICADO com o problema dito em /saude', async () => {
    envDoCertificado.FISCAL_CERT_SENHA = 'Kz7-nao-e-esta';
    const saude = await chamar('GET', '/saude');
    expect(saude.json.certificado).toBeNull();
    expect(saude.json.problemaDoCertificado).toMatch(/senha/);
    expect(
      (await chamar('GET', `/nfse/${CHAVE_DE_ACESSO}?ambiente=producao_restrita`)).json.code,
    ).toBe('SEM_CERTIFICADO');
  });

  it('vencido: CERTIFICADO_VENCIDO e /saude com dias negativos', async () => {
    const vencido = gerarCertificadoCliente({
      ac,
      validoDesde: new Date(Date.now() - 10 * 86400e3),
      validoAte: new Date(Date.now() - 2 * 86400e3),
    });
    envDoCertificado.FISCAL_CERT_PFX_BASE64 = vencido.pfxBase64;
    const r = await chamar('GET', `/dps/${idDaDps()}?ambiente=producao_restrita`);
    expect(r.status).toBe(503);
    expect(r.json.code).toBe('CERTIFICADO_VENCIDO');
    const saude = await chamar('GET', '/saude');
    expect(saude.json.certificado.diasParaVencer).toBeLessThan(0);
    expect(gov.pedidos).toHaveLength(0);
  });

  it('/saude com certificado: CNPJ e nome do titular, validade e dias para vencer', async () => {
    const r = await chamar('GET', '/saude', { chave: CHAVE_PRODUCAO });
    expect(r.json.certificado).toEqual({
      cnpj: '12345678000190',
      titular: 'LATTA TECNOLOGIA LTDA',
      validoAte: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      diasParaVencer: expect.any(Number),
    });
    expect(r.json.certificado.diasParaVencer).toBeGreaterThan(360);
    expect(r.json.ambientesDaChave).toEqual(['producao_restrita', 'producao']);
  });
});

describe('emissão e eventos', () => {
  it('POST /dps: assina, comprime e entrega à Sefin; devolve a nota descomprimida', async () => {
    respostaDoGoverno = () => ({
      status: 201,
      json: {
        chaveAcesso: CHAVE_DE_ACESSO,
        idDps: idDaDps(),
        nfseXmlGZipB64: comprimir(NFSE_AUTORIZADA),
      },
    });
    const r = await chamar('POST', '/dps', {
      corpo: { ambiente: 'producao_restrita', xml: dpsDeExemplo() },
    });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, http: 201, xmlNfse: NFSE_AUTORIZADA });
    expect(r.json.corpo.chaveAcesso).toBe(CHAVE_DE_ACESSO);

    const [pedido] = gov.pedidos;
    expect(pedido.metodo).toBe('POST');
    expect(pedido.url).toBe('/SefinNacional/nfse');
    expect(pedido.certificadoDoCliente).toBe('LATTA TECNOLOGIA LTDA:12345678000190');
    const xmlQueChegou = zlib
      .gunzipSync(Buffer.from(JSON.parse(pedido.corpo).dpsXmlGZipB64, 'base64'))
      .toString('utf8');
    const { certPem } = abrirPfx(cliente.pfx, cliente.senha);
    expect(verificarAssinatura(xmlQueChegou, certPem)).toBe(true);
  });

  it('POST /dps recusa pedRegEvento, tpAmb trocado e corpo que não é JSON', async () => {
    const evento = await chamar('POST', '/dps', {
      corpo: { ambiente: 'producao_restrita', xml: eventoDeExemplo() },
    });
    expect(evento.status).toBe(400);
    expect(evento.json.code).toBe('XML_INVALIDO');
    const tpAmb = await chamar('POST', '/dps', {
      corpo: { ambiente: 'producao_restrita', xml: dpsDeExemplo({ tpAmb: '1' }) },
    });
    expect(tpAmb.json.code).toBe('XML_INVALIDO');
    const naoJson = await chamar('POST', '/dps', { corpo: 'isto não é json' });
    expect(naoJson.json.code).toBe('PEDIDO_INVALIDO');
    expect(gov.pedidos).toHaveLength(0);
  });

  it('POST /nfse/:chave/eventos: assina o infPedReg e manda pedidoRegistroEventoXmlGZipB64', async () => {
    const eventoRegistrado = '<evento xmlns="http://www.sped.fazenda.gov.br/nfse"/>';
    respostaDoGoverno = () => ({
      status: 201,
      json: { eventoXmlGZipB64: comprimir(eventoRegistrado) },
    });
    const r = await chamar('POST', `/nfse/${CHAVE_DE_ACESSO}/eventos`, {
      corpo: { ambiente: 'producao_restrita', xml: eventoDeExemplo() },
    });
    expect(r.json).toMatchObject({ ok: true, http: 201, xmlEvento: eventoRegistrado });
    const [pedido] = gov.pedidos;
    expect(pedido.url).toBe(`/SefinNacional/nfse/${CHAVE_DE_ACESSO}/eventos`);
    const corpo = JSON.parse(pedido.corpo);
    expect(Object.keys(corpo)).toEqual(['pedidoRegistroEventoXmlGZipB64']);
    const xml = zlib
      .gunzipSync(Buffer.from(corpo.pedidoRegistroEventoXmlGZipB64, 'base64'))
      .toString('utf8');
    expect(verificarAssinatura(xml, abrirPfx(cliente.pfx, cliente.senha).certPem)).toBe(true);
  });

  it('POST /eventos recusa DPS e pedido de outra nota', async () => {
    const dps = await chamar('POST', `/nfse/${CHAVE_DE_ACESSO}/eventos`, {
      corpo: { ambiente: 'producao_restrita', xml: dpsDeExemplo() },
    });
    expect(dps.json.code).toBe('XML_INVALIDO');
    const outraNota = await chamar('POST', `/nfse/${'9'.repeat(50)}/eventos`, {
      corpo: { ambiente: 'producao_restrita', xml: eventoDeExemplo() },
    });
    expect(outraNota.json.code).toBe('XML_INVALIDO');
    expect(gov.pedidos).toHaveLength(0);
  });

  it('erro do governo (4xx/5xx) volta como ok:true com o http do governo', async () => {
    const erro = { erros: [{ Codigo: 'E0014', Descricao: 'DPS ja utilizada' }] };
    respostaDoGoverno = () => ({ status: 400, json: erro });
    const r = await chamar('POST', '/dps', {
      corpo: { ambiente: 'producao_restrita', xml: dpsDeExemplo() },
    });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, http: 400, corpo: erro });
    respostaDoGoverno = () => ({ status: 500, json: { erro: 'falha' } });
    expect(
      (await chamar('GET', `/nfse/${CHAVE_DE_ACESSO}?ambiente=producao_restrita`)).json,
    ).toMatchObject({
      ok: true,
      http: 500,
    });
  });

  it('governo mudo: 502 TRANSPORTE (nunca rejeição)', async () => {
    process.env.FISCAL_GOV_TIMEOUT_RESPOSTA_MS = '400';
    respostaDoGoverno = () => null;
    const r = await chamar('POST', '/dps', {
      corpo: { ambiente: 'producao_restrita', xml: dpsDeExemplo() },
    });
    expect(r.status).toBe(502);
    expect(r.json).toMatchObject({ ok: false, code: 'TRANSPORTE', detalhe: 'TEMPO_RESPOSTA' });
  });

  it('corpo grande demais: 413, antes de qualquer coisa', async () => {
    const enorme = JSON.stringify({ ambiente: 'producao_restrita', xml: 'x'.repeat(600 * 1024) });
    const r = await chamar('POST', '/dps', { corpo: enorme });
    expect(r.status).toBe(413);
    expect(r.json.code).toBe('XML_INVALIDO');
    expect(gov.pedidos).toHaveLength(0);
  });
});

describe('consultas e caminhos do governo', () => {
  const casos = [
    [`/dps/${idDaDps()}?ambiente=producao_restrita`, `/SefinNacional/dps/${idDaDps()}`],
    [
      `/nfse/${CHAVE_DE_ACESSO}?ambiente=producao_restrita`,
      `/SefinNacional/nfse/${CHAVE_DE_ACESSO}`,
    ],
    [
      `/nfse/${CHAVE_DE_ACESSO}/eventos/101101/1?ambiente=producao_restrita`,
      `/SefinNacional/nfse/${CHAVE_DE_ACESSO}/eventos/101101/1`,
    ],
    [`/danfse/${CHAVE_DE_ACESSO}?ambiente=producao_restrita`, `/adn/danfse/${CHAVE_DE_ACESSO}`],
    [
      '/parametros/3106200/convenio?ambiente=producao_restrita',
      '/adn/parametrizacao/3106200/convenio',
    ],
    [
      '/parametros/3106200/050801?ambiente=producao_restrita&competencia=2026-11-01',
      '/adn/parametrizacao/3106200/05.08.01.000/2026-11-01/aliquota',
    ],
    [
      '/parametros/3106200/05.08.01.002?ambiente=producao_restrita&competencia=2026-11-01',
      '/adn/parametrizacao/3106200/05.08.01.002/2026-11-01/aliquota',
    ],
  ];

  it.each(casos)('%s -> %s', async (rota, caminhoNoGoverno) => {
    const r = await chamar('GET', rota);
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(gov.pedidos).toHaveLength(1);
    expect(gov.pedidos[0].metodo).toBe('GET');
    expect(gov.pedidos[0].url).toBe(caminhoNoGoverno);
    expect(gov.pedidos[0].certificadoDoCliente).toBe('LATTA TECNOLOGIA LTDA:12345678000190');
  });

  it('alíquota sem competência usa a data de hoje em Brasília', async () => {
    await chamar('GET', '/parametros/3106200/050801?ambiente=producao_restrita');
    expect(gov.pedidos[0].url).toMatch(
      /^\/adn\/parametrizacao\/3106200\/05\.08\.01\.000\/\d{4}-\d{2}-\d{2}\/aliquota$/,
    );
  });

  it('DANFSe em PDF volta em base64', async () => {
    respostaDoGoverno = () => ({
      status: 200,
      tipo: 'application/pdf',
      bytes: Buffer.from('%PDF-1.7 x'),
    });
    const r = await chamar('GET', `/danfse/${CHAVE_DE_ACESSO}?ambiente=producao_restrita`);
    expect(r.json.corpo.pdfBase64).toBe(Buffer.from('%PDF-1.7 x').toString('base64'));
    expect(gov.pedidos[0].cabecalhos.accept).toBe('application/pdf, application/json');
  });

  it.each([
    '/nfse/123?ambiente=producao_restrita',
    `/nfse/${'1'.repeat(51)}?ambiente=producao_restrita`,
    '/dps/DPS123?ambiente=producao_restrita',
    `/dps/XPS${'1'.repeat(42)}?ambiente=producao_restrita`,
    '/danfse/abc?ambiente=producao_restrita',
    '/parametros/310620/convenio?ambiente=producao_restrita',
    '/parametros/3106200/0508?ambiente=producao_restrita',
    '/parametros/3106200/050801?ambiente=producao_restrita&competencia=01-11-2026',
    `/nfse/${CHAVE_DE_ACESSO}/eventos/1011/1?ambiente=producao_restrita`,
    '/rota-que-nao-existe',
  ])('parâmetro fora do formato não chega ao governo: %s', async (rota) => {
    const r = await chamar('GET', rota);
    expect([400, 404]).toContain(r.status);
    expect(r.json.code).toBe('PEDIDO_INVALIDO');
    expect(gov.pedidos).toHaveLength(0);
  });
});

describe('varredura de log', () => {
  it('nenhum log da bateria leva XML, senha, chave HMAC ou CNPJ', () => {
    // Garante que a varredura olhou algo: a porta loga cada pedido.
    expect(linhasDoConsole.filter((l) => l.startsWith('[fiscal] pedido')).length).toBeGreaterThan(
      30,
    );
    const proibidos = [
      '<DPS',
      'infDPS',
      'infPedReg',
      '<?xml',
      'BEGIN',
      cliente.senha,
      'Kz7-nao-e-esta',
      CHAVE_SANDBOX,
      CHAVE_PRODUCAO,
      CNPJ_TOMADOR,
      CNPJ_PRESTADOR,
      '12345678000190',
      CHAVE_DE_ACESSO,
    ];
    linhasDoConsole.forEach((linha) => {
      proibidos.forEach((p) => expect(linha).not.toContain(p));
    });
  });
});
