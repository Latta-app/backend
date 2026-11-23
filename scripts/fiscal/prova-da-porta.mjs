#!/usr/bin/env node
// Prova da porta fiscal para o DIA DO CERTIFICADO.
//
// Roda no próprio EC2, depois de colocar o .pfx e as variáveis no .env e reiniciar
// o backend. Chama a porta LOCAL (assinando com HMAC como a painel-api faz), que
// por sua vez fala com o governo. Sempre na PRODUÇÃO RESTRITA (tpAmb 2): este
// script não tem opção de produção, de propósito.
//
// Só leitura (padrão):
//   node scripts/fiscal/prova-da-porta.mjs
//   -> /saude, convênio do município e alíquota de um serviço.
//
// Emissão de teste (exige a bandeira explícita e o modelo de cancelamento, para
// nunca deixar uma nota de teste ativa):
//   node scripts/fiscal/prova-da-porta.mjs --emitir \
//     --dps caminho/dps-teste.xml --cancelamento caminho/cancelamento-modelo.xml
//   -> emite a DPS, consulta pela DPS e pela chave, baixa o DANFSe, cancela
//      (evento e101101) e confere o evento registrado.
//
// O arquivo da DPS: XML SEM assinatura, raiz DPS, tpAmb 2, dhEmi recente e nDPS
// ainda não usado (o motor da painel-api gera um). O modelo de cancelamento:
// pedRegEvento sem assinatura, tpAmb 2, com {{CHAVE}} onde vai a chave de acesso
// (no Id "PRE{{CHAVE}}101101" e em chNFSe) e {{DH_EVENTO}} em dhEvento.
//
// Outras opções: --base http://127.0.0.1:8000  --chave-nome sandbox
//                --municipio 3106200  --servico 05.08.01.000  --saida pasta
//
// Nada de segredo é impresso: nem a chave HMAC, nem a senha, nem o XML.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { cabecalhoAssinado } from '../../src/fiscal/hmac.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(AQUI, '../../.env') });

const AMBIENTE = 'producao_restrita';
const PREFIXO = '/api/fiscal/v1';

const lerArgumentos = (argv) => {
  const args = { emitir: false };
  for (let i = 0; i < argv.length; i += 1) {
    const nome = argv[i];
    if (nome === '--emitir') args.emitir = true;
    else if (nome.startsWith('--')) {
      args[nome.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
};

const args = lerArgumentos(process.argv.slice(2));
const base = args.base || `http://127.0.0.1:${process.env.PORT || 8000}`;
const municipio = args.municipio || '3106200';
const servico = args.servico || '05.08.01.000';
const saida = path.resolve(
  args.saida || `prova-fiscal-${new Date().toISOString().replace(/[:.]/g, '-')}`,
);

const resultados = [];
const marcar = (passo, ok, nota = '') => {
  resultados.push({ passo, ok });
  process.stdout.write(`${ok ? 'OK     ' : 'FALHOU '} ${passo}${nota ? `: ${nota}` : ''}\n`);
};

const escolherChave = () => {
  let chaves;
  try {
    chaves = JSON.parse(process.env.FISCAL_PORTA_CHAVES || '');
  } catch {
    chaves = null;
  }
  if (!Array.isArray(chaves) || chaves.length === 0) {
    throw new Error('FISCAL_PORTA_CHAVES ausente ou ilegível no .env');
  }
  const escolhida = args['chave-nome']
    ? chaves.find((c) => c.nome === args['chave-nome'])
    : chaves.find((c) => Array.isArray(c.ambientes) && c.ambientes.includes(AMBIENTE));
  if (!escolhida)
    throw new Error('nenhuma chave em FISCAL_PORTA_CHAVES serve para producao_restrita');
  return escolhida;
};

let chave;

const porta = async (metodo, caminho, corpo) => {
  const texto = corpo === undefined ? '' : JSON.stringify(corpo);
  const caminhoCompleto = `${PREFIXO}${caminho}`;
  const resposta = await fetch(`${base}${caminhoCompleto}`, {
    method: metodo,
    headers: {
      ...(texto ? { 'content-type': 'application/json' } : {}),
      'x-latta-fiscal': cabecalhoAssinado(chave.chave, {
        metodo,
        caminho: caminhoCompleto,
        corpo: texto,
      }),
    },
    body: texto || undefined,
  });
  let json = null;
  try {
    json = await resposta.json();
  } catch {
    json = null;
  }
  return { status: resposta.status, json };
};

// Resumo legível de uma resposta da porta, sem XML.
const resumo = (r) => {
  const j = r.json || {};
  if (j.ok === false)
    return `porta ${r.status} ${j.code}: ${j.mensagem}${j.detalhe ? ` (${j.detalhe})` : ''}`;
  const corpo = j.corpo || {};
  const erros = corpo.erros || corpo.Erros || (corpo.erro ? [corpo.erro] : []);
  const codigos = (Array.isArray(erros) ? erros : [])
    .map((e) => `${e.Codigo || e.codigo || '?'} ${e.Descricao || e.descricao || ''}`.trim())
    .join('; ');
  return `governo HTTP ${j.http}${codigos ? `, erros: ${codigos}` : ''}${
    corpo.mensagem ? `, ${corpo.mensagem}` : ''
  }`;
};

const govOk = (r, ...status) => r.json && r.json.ok === true && status.includes(r.json.http);

const dhEventoAgora = () => {
  // Horário de Brasília (sem horário de verão desde 2019), formato TSDateTimeUTC.
  const brasilia = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 19);
  return `${brasilia}-03:00`;
};

const guardar = (nome, conteudo) => {
  fs.mkdirSync(saida, { recursive: true });
  fs.writeFileSync(path.join(saida, nome), conteudo);
  return path.join(saida, nome);
};

const principal = async () => {
  chave = escolherChave();
  process.stdout.write(`Porta: ${base}${PREFIXO}  chave: ${chave.nome}  ambiente: ${AMBIENTE}\n\n`);

  const saude = await porta('GET', '/saude');
  const cert = saude.json && saude.json.certificado;
  marcar(
    '1. /saude: certificado carregado',
    Boolean(cert),
    cert
      ? `CNPJ ${cert.cnpj}, ${cert.titular}, vence ${cert.validoAte} (${cert.diasParaVencer} dias)`
      : `status ${saude.status} ${JSON.stringify(saude.json)}`,
  );
  if (!cert) return;

  const convenio = await porta('GET', `/parametros/${municipio}/convenio?ambiente=${AMBIENTE}`);
  marcar(`2. convênio de ${municipio} (mTLS com o ADN)`, govOk(convenio, 200), resumo(convenio));

  const aliquota = await porta('GET', `/parametros/${municipio}/${servico}?ambiente=${AMBIENTE}`);
  marcar(`3. alíquota de ${servico} em ${municipio}`, govOk(aliquota, 200, 404), resumo(aliquota));

  if (!args.emitir) {
    process.stdout.write('\nSem --emitir: só leitura. Nada foi emitido.\n');
    return;
  }
  if (!args.dps || !args.cancelamento) {
    marcar(
      '4. emissão',
      false,
      '--emitir exige --dps e --cancelamento (não deixamos nota de teste ativa)',
    );
    return;
  }

  const xmlDps = fs.readFileSync(args.dps, 'utf8');
  const modeloCancelamento = fs.readFileSync(args.cancelamento, 'utf8');
  const idDps = (/Id="(DPS\d{42})"/.exec(xmlDps) || [])[1];
  if (!idDps || !/<tpAmb>\s*2\s*<\/tpAmb>/.test(xmlDps)) {
    marcar('4. emissão', false, 'a DPS precisa de Id DPS+42 dígitos e tpAmb 2');
    return;
  }

  const emissao = await porta('POST', '/dps', { ambiente: AMBIENTE, xml: xmlDps });
  let chaveDeAcesso = emissao.json && emissao.json.corpo && emissao.json.corpo.chaveAcesso;
  marcar('4. POST /dps (emissão)', govOk(emissao, 201) && Boolean(chaveDeAcesso), resumo(emissao));
  if (emissao.json && emissao.json.xmlNfse) {
    process.stdout.write(`        NFS-e salva em ${guardar('nfse.xml', emissao.json.xmlNfse)}\n`);
  }

  const porDps = await porta('GET', `/dps/${idDps}?ambiente=${AMBIENTE}`);
  const chavePelaDps = porDps.json && porDps.json.corpo && porDps.json.corpo.chaveAcesso;
  chaveDeAcesso = chaveDeAcesso || chavePelaDps;
  marcar(
    '5. GET /dps/:id (a consulta que evita nota em dobro)',
    govOk(porDps, 200) && chavePelaDps === chaveDeAcesso,
    resumo(porDps),
  );
  if (!chaveDeAcesso) return;
  process.stdout.write(`        chave de acesso: ${chaveDeAcesso}\n`);

  const nota = await porta('GET', `/nfse/${chaveDeAcesso}?ambiente=${AMBIENTE}`);
  marcar('6. GET /nfse/:chave', govOk(nota, 200) && Boolean(nota.json.xmlNfse), resumo(nota));

  const danfse = await porta('GET', `/danfse/${chaveDeAcesso}?ambiente=${AMBIENTE}`);
  const pdf = danfse.json && danfse.json.corpo && danfse.json.corpo.pdfBase64;
  marcar('7. GET /danfse/:chave', govOk(danfse, 200) && Boolean(pdf), resumo(danfse));
  if (pdf)
    process.stdout.write(
      `        DANFSe salvo em ${guardar('danfse.pdf', Buffer.from(pdf, 'base64'))}\n`,
    );

  const xmlCancelamento = modeloCancelamento
    .replace(/\{\{CHAVE\}\}/g, chaveDeAcesso)
    .replace(/\{\{DH_EVENTO\}\}/g, dhEventoAgora());
  const cancelamento = await porta('POST', `/nfse/${chaveDeAcesso}/eventos`, {
    ambiente: AMBIENTE,
    xml: xmlCancelamento,
  });
  marcar(
    '8. POST /nfse/:chave/eventos (cancelamento e101101)',
    govOk(cancelamento, 201),
    resumo(cancelamento),
  );

  const evento = await porta('GET', `/nfse/${chaveDeAcesso}/eventos/101101/1?ambiente=${AMBIENTE}`);
  marcar('9. GET do evento de cancelamento registrado', govOk(evento, 200), resumo(evento));
};

principal()
  .catch((erro) => {
    marcar('execução', false, erro.message);
  })
  .finally(() => {
    const falhas = resultados.filter((r) => !r.ok).length;
    process.stdout.write(`\n${resultados.length - falhas} de ${resultados.length} passos OK.\n`);
    process.exitCode = falhas > 0 || resultados.length === 0 ? 1 : 0;
  });
