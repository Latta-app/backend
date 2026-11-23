// Transporte mTLS com o governo (Sefin Nacional e ADN).
//
// Por que existe em Node: o servidor da Sefin pede o certificado do cliente por
// renegociação TLS (TLS 1.2), e o Deno da painel-api não fecha esse handshake
// (medido em 15/11 no Deno 2.9.4). O Node, com OpenSSL, fecha.
//
// A regra que mais importa aqui é a separação de dois mundos:
// - o governo respondeu, com qualquer status HTTP: { ok: true, http, corpo };
// - não sabemos se chegou (tempo esgotado, conexão caída, DNS, TLS):
//   { ok: false, code: 'TRANSPORTE' }. Quem chama trata como "aguardando consulta"
//   e NUNCA como rejeição; senão uma nota autorizada vira rejeitada e é reemitida.
import https from 'node:https';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { LIMITE_DA_RESPOSTA_BYTES, temposLimite } from './config.js';

const erroDeTransporte = (detalhe, mensagem) => ({
  ok: false,
  code: 'TRANSPORTE',
  mensagem:
    mensagem ||
    'não sabemos se o governo recebeu o pedido (sem resposta completa); consulte antes de reenviar',
  detalhe,
});

// Um agente por certificado carregado (a fonte troca o objeto quando o arquivo
// muda, então o agente velho morre junto). keepAlive desligado de propósito: um
// soquete reaproveitado que o servidor já fechou dá ECONNRESET no meio de um POST,
// e isso viraria um "não sabemos" desnecessário numa emissão.
const agentes = new WeakMap();

const agenteDe = (credenciais, caExtra) => {
  const chaveDoCache = credenciais || agenteDe;
  const porCa = agentes.get(chaveDoCache) || new Map();
  const id = caExtra ? caExtra.join('') : '';
  if (!porCa.has(id)) {
    porCa.set(
      id,
      new https.Agent({
        keepAlive: false,
        maxSockets: 8,
        ...(credenciais ? { key: credenciais.chavePem, cert: credenciais.cadeiaPem } : {}),
        // Sem caExtra vale o repositório de raízes do Node, que já confia na cadeia
        // do governo (SERPRO sob GlobalSign Root R46 na Sefin, Let's Encrypt no ADN;
        // conferido em 23/11/2026). A verificação do servidor nunca é desligada.
        ...(caExtra ? { ca: [...tls.rootCertificates, ...caExtra] } : {}),
      }),
    );
    agentes.set(chaveDoCache, porCa);
  }
  return porCa.get(id);
};

const descomprimir = (base64) => {
  try {
    return zlib.gunzipSync(Buffer.from(base64, 'base64')).toString('utf8');
  } catch {
    return undefined;
  }
};

export const comprimir = (xml) => zlib.gzipSync(Buffer.from(xml, 'utf8')).toString('base64');

const lerCorpo = (bytes, tipoDeConteudo) => {
  if (
    bytes.subarray(0, 4).toString('latin1') === '%PDF' ||
    /application\/pdf/i.test(tipoDeConteudo)
  ) {
    return { pdfBase64: bytes.toString('base64') };
  }
  const texto = bytes.toString('utf8');
  if (!texto) return null;
  try {
    return JSON.parse(texto);
  } catch {
    // Página HTML de erro (o 403 do IIS, por exemplo): vai como texto, cortado.
    return { texto: texto.slice(0, 4000) };
  }
};

const montarResposta = (status, corpo) => {
  const resposta = { ok: true, http: status, corpo };
  if (corpo && typeof corpo === 'object') {
    // Nomes do Swagger da Sefin: NFSePostResponseSucesso e NFSeGetResponseSucesso
    // trazem nfseXmlGZipB64; EventosPostResponseSucesso traz eventoXmlGZipB64.
    if (typeof corpo.nfseXmlGZipB64 === 'string') {
      const xml = descomprimir(corpo.nfseXmlGZipB64);
      if (xml) resposta.xmlNfse = xml;
    }
    if (typeof corpo.eventoXmlGZipB64 === 'string') {
      const xml = descomprimir(corpo.eventoXmlGZipB64);
      if (xml) resposta.xmlEvento = xml;
    }
  }
  return resposta;
};

// Faz UMA chamada ao governo. Sem retentativa: repetir uma emissão é decisão de
// quem chama, depois de consultar a DPS.
export const chamarGoverno = ({
  url,
  metodo = 'GET',
  corpoJson,
  aceitar = 'application/json',
  credenciais,
  caExtra,
  tempos = temposLimite(),
}) =>
  new Promise((resolve) => {
    let terminado = false;
    let relogioDaConexao;
    let relogioTotal;
    const terminar = (resultado) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(relogioDaConexao);
      clearTimeout(relogioTotal);
      resolve(resultado);
    };

    const corpo = corpoJson === undefined ? null : Buffer.from(JSON.stringify(corpoJson), 'utf8');
    let pedido;
    try {
      pedido = https.request(url, {
        method: metodo,
        agent: agenteDe(credenciais, caExtra),
        headers: {
          accept: aceitar,
          ...(corpo ? { 'content-type': 'application/json', 'content-length': corpo.length } : {}),
        },
      });
    } catch (erro) {
      terminar(erroDeTransporte(erro.code || 'PEDIDO_INVALIDO'));
      return;
    }

    const abortar = (codigo) => {
      if (terminado) return;
      terminar(erroDeTransporte(codigo));
      pedido.destroy();
    };

    // Conexão: do início até o TLS fechar. Estourou aqui, o pedido nem saiu.
    relogioDaConexao = setTimeout(() => abortar('TEMPO_CONEXAO'), tempos.conexaoMs);
    // Total: do início até o fim da resposta.
    relogioTotal = setTimeout(() => abortar('TEMPO_RESPOSTA'), tempos.respostaMs);

    // Com keepAlive desligado todo soquete é novo, então 'secureConnect' sempre vem.
    pedido.on('socket', (soquete) => {
      soquete.once('secureConnect', () => clearTimeout(relogioDaConexao));
    });

    pedido.on('error', (erro) => terminar(erroDeTransporte(erro.code || 'ERRO_DE_REDE')));

    pedido.on('response', (resposta) => {
      const pedacos = [];
      let tamanho = 0;
      resposta.on('data', (pedaco) => {
        tamanho += pedaco.length;
        if (tamanho > LIMITE_DA_RESPOSTA_BYTES) {
          abortar('RESPOSTA_GRANDE_DEMAIS');
          return;
        }
        pedacos.push(pedaco);
      });
      resposta.on('end', () => {
        if (!resposta.complete) {
          terminar(erroDeTransporte('RESPOSTA_INCOMPLETA'));
          return;
        }
        terminar(
          montarResposta(
            resposta.statusCode,
            lerCorpo(Buffer.concat(pedacos), resposta.headers['content-type'] || ''),
          ),
        );
      });
      resposta.on('error', (erro) =>
        terminar(erroDeTransporte(erro.code || 'RESPOSTA_INCOMPLETA')),
      );
      // Conexão caiu no meio do corpo: sem 'end', só 'close'.
      resposta.on('close', () => {
        if (!resposta.complete) terminar(erroDeTransporte('RESPOSTA_INCOMPLETA'));
      });
    });

    if (corpo) pedido.write(corpo);
    pedido.end();
  });
