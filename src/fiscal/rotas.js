// Rotas da porta do governo, montadas em /api/fiscal/v1 (ARQUITETURA.md, seção 2).
//
// Ordem de cada pedido: HMAC (quem é) -> parâmetros -> ambiente permitido para a
// chave -> certificado -> conferência do XML -> assinatura -> governo.
// Toda resposta usa o envelope RespostaDaPorta, menos /saude (que tem o formato
// próprio do contrato).
import express from 'express';
import helmet from 'helmet';
import { AMBIENTES, LIMITE_DO_CORPO } from './config.js';
import { criarFonteDeCertificado, diasParaVencer } from './certificado.js';
import { CABECALHO_HMAC, lerChaves, verificarPedido } from './hmac.js';
import { logFiscal } from './log.js';
import { chamarGoverno, comprimir } from './transporte.js';
import { ErroDeXml, assinarXml, conferirXml } from './xml.js';

// Padrões dos XSD v1.01 (tiposSimples): TSChaveNFSe = [0-9]{50}, TSIdDPS = DPS[0-9]{42}.
const PADRAO_CHAVE = /^\d{50}$/;
const PADRAO_ID_DPS = /^DPS\d{42}$/;
const PADRAO_MUNICIPIO = /^\d{7}$/;
const PADRAO_TIPO_EVENTO = /^\d{6}$/;
const PADRAO_SEQUENCIAL = /^\d{1,3}$/;
const PADRAO_DATA = /^\d{4}-\d{2}-\d{2}$/;

class ErroDaPorta extends Error {
  constructor(status, code, mensagem, detalhe) {
    super(mensagem);
    this.status = status;
    this.code = code;
    this.detalhe = detalhe;
  }
}

const pedidoInvalido = (mensagem) => new ErroDaPorta(400, 'PEDIDO_INVALIDO', mensagem);

const exigirPadrao = (valor, padrao, nome) => {
  if (typeof valor !== 'string' || !padrao.test(valor)) {
    throw pedidoInvalido(`${nome} fora do formato esperado`);
  }
  return valor;
};

// O ADN só aceita o código completo com pontos, II.SS.DD.CCC (6 dígitos do
// cTribNac + 3 do complemento municipal). Aceita-se também o cTribNac puro (vira
// .000) e os 9 dígitos sem ponto, e a porta formata.
export const normalizarCodigoDoServico = (codigo) => {
  const texto = String(codigo || '');
  let digitos = null;
  if (/^\d{2}\.\d{2}\.\d{2}\.\d{3}$/.test(texto)) digitos = texto.replace(/\./g, '');
  else if (/^\d{9}$/.test(texto)) digitos = texto;
  else if (/^\d{6}$/.test(texto)) digitos = `${texto}000`;
  if (!digitos) throw pedidoInvalido('código do serviço fora do formato (050801 ou 05.08.01.000)');
  return `${digitos.slice(0, 2)}.${digitos.slice(2, 4)}.${digitos.slice(4, 6)}.${digitos.slice(6)}`;
};

// Competência padrão: hoje no fuso de Brasília (a máquina pode estar em outro fuso).
const hojeEmBrasilia = (agoraMs) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(agoraMs));

const responder = (res, status, corpo) => {
  res.locals.fiscal = { ...(res.locals.fiscal || {}), status, code: corpo && corpo.code };
  res.status(status).json(corpo);
};

const responderErro = (res, erro) => {
  if (erro instanceof ErroDaPorta) {
    responder(res, erro.status, {
      ok: false,
      code: erro.code,
      mensagem: erro.message,
      ...(erro.detalhe ? { detalhe: erro.detalhe } : {}),
    });
    return;
  }
  if (erro instanceof ErroDeXml) {
    responder(res, 400, { ok: false, code: 'XML_INVALIDO', mensagem: erro.message });
    return;
  }
  // Erro inesperado: a mensagem crua não sai (pode carregar pedaço de XML).
  responder(res, 500, {
    ok: false,
    code: 'ERRO_INTERNO',
    mensagem: 'erro inesperado na porta fiscal',
  });
};

export const criarRotasFiscais = ({
  fonte = criarFonteDeCertificado(),
  ambientes = AMBIENTES,
  caExtra,
  chamar = chamarGoverno,
  agora = () => Date.now(),
} = {}) => {
  const rotas = express.Router();

  rotas.use(helmet());

  // Log de cada pedido, só com campos permitidos (log.js). A rota vai como modelo.
  rotas.use((req, res, next) => {
    const inicio = Date.now();
    res.on('finish', () => {
      const dados = res.locals.fiscal || {};
      logFiscal('pedido', {
        rota: req.route ? `${req.method} ${req.route.path}` : `${req.method} sem_rota`,
        ambiente: dados.ambiente,
        chave: dados.chave,
        status: res.statusCode,
        code: dados.code,
        gov: dados.gov,
        ms: Date.now() - inicio,
      });
    });
    next();
  });

  // Corpo CRU: o HMAC é sobre os bytes exatos que chegaram. Este parser roda antes
  // do express.json global (app.js monta a porta antes dele), então nada relê o
  // corpo depois.
  rotas.use(express.raw({ type: () => true, limit: LIMITE_DO_CORPO }));

  rotas.use((req, res, next) => {
    const chaves = lerChaves();
    if (!chaves) {
      // Falha fechada: sem chaves configuradas, ninguém entra.
      responder(res, 503, {
        ok: false,
        code: 'PORTA_SEM_CHAVES',
        mensagem: 'a porta fiscal não tem chaves configuradas (FISCAL_PORTA_CHAVES)',
      });
      return;
    }
    const verificacao = verificarPedido({
      cabecalho: req.get(CABECALHO_HMAC),
      metodo: req.method,
      caminho: req.originalUrl,
      corpo: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
      chaves,
      agora: agora(),
    });
    if (!verificacao.ok) {
      responder(res, 401, {
        ok: false,
        code: 'ASSINATURA_HMAC',
        mensagem: 'assinatura HMAC ausente, errada ou fora da janela de 300 s',
        detalhe: verificacao.motivo,
      });
      return;
    }
    req.chaveFiscal = verificacao.chave;
    res.locals.fiscal = { chave: verificacao.chave.nome };
    next();
  });

  const lerCorpoJson = (req) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw pedidoInvalido('corpo vazio');
    try {
      const corpo = JSON.parse(req.body.toString('utf8'));
      if (!corpo || typeof corpo !== 'object') throw new Error('corpo');
      return corpo;
    } catch {
      throw pedidoInvalido('corpo não é JSON');
    }
  };

  const resolverAmbiente = (req, res, nome) => {
    if (typeof nome !== 'string' || !Object.prototype.hasOwnProperty.call(ambientes, nome)) {
      throw pedidoInvalido('ambiente tem de ser producao_restrita ou producao');
    }
    res.locals.fiscal = { ...res.locals.fiscal, ambiente: nome };
    if (!req.chaveFiscal.ambientes.includes(nome)) {
      throw new ErroDaPorta(
        403,
        'AMBIENTE_PROIBIDO',
        `esta chave não pode usar o ambiente ${nome}`,
      );
    }
    return { nome, ...ambientes[nome], tpAmb: AMBIENTES[nome].tpAmb };
  };

  const exigirCertificado = () => {
    const resultado = fonte.obter();
    if (resultado.estado !== 'ok') {
      throw new ErroDaPorta(
        503,
        'SEM_CERTIFICADO',
        'a Latta ainda não tem o certificado digital instalado na porta fiscal',
        resultado.problema,
      );
    }
    const { certificado } = resultado;
    const instante = agora();
    if (instante > certificado.validoAte.getTime()) {
      throw new ErroDaPorta(503, 'CERTIFICADO_VENCIDO', 'o certificado digital da Latta venceu');
    }
    if (instante < certificado.validoDesde.getTime()) {
      throw new ErroDaPorta(
        503,
        'SEM_CERTIFICADO',
        'o certificado digital da Latta ainda não começou a valer',
      );
    }
    return certificado;
  };

  const repassar = async (res, opcoes) => {
    const resposta = await chamar({ ...opcoes, caExtra });
    res.locals.fiscal = {
      ...res.locals.fiscal,
      gov: resposta.ok ? resposta.http : undefined,
    };
    if (resposta.ok) responder(res, 200, resposta);
    // TRANSPORTE: 502, o governo não deu resposta completa. O corpo diz o porquê.
    else responder(res, 502, resposta);
  };

  // Envolve o handler assíncrono: qualquer erro vira envelope, nunca stack trace.
  const rota = (handler) => async (req, res) => {
    try {
      await handler(req, res);
    } catch (erro) {
      responderErro(res, erro);
    }
  };

  rotas.get(
    '/saude',
    rota(async (req, res) => {
      const resultado = fonte.obter();
      const certificado =
        resultado.estado === 'ok'
          ? {
              cnpj: resultado.certificado.cnpj,
              titular: resultado.certificado.titular,
              validoAte: resultado.certificado.validoAte.toISOString(),
              diasParaVencer: diasParaVencer(resultado.certificado.validoAte, new Date(agora())),
            }
          : null;
      responder(res, 200, {
        certificado,
        ambientesDaChave: req.chaveFiscal.ambientes,
        ...(resultado.problema ? { problemaDoCertificado: resultado.problema } : {}),
      });
    }),
  );

  rotas.post(
    '/dps',
    rota(async (req, res) => {
      const corpo = lerCorpoJson(req);
      const ambiente = resolverAmbiente(req, res, corpo.ambiente);
      const certificado = exigirCertificado();
      const conferido = conferirXml(corpo.xml, 'dps', { tpAmb: ambiente.tpAmb });
      const assinado = assinarXml(conferido.xml, 'dps', certificado);
      await repassar(res, {
        url: `${ambiente.sefin}/nfse`,
        metodo: 'POST',
        corpoJson: { dpsXmlGZipB64: comprimir(assinado) },
        credenciais: certificado,
      });
    }),
  );

  rotas.get(
    '/dps/:idDps',
    rota(async (req, res) => {
      const id = exigirPadrao(req.params.idDps, PADRAO_ID_DPS, 'id da DPS');
      const ambiente = resolverAmbiente(req, res, req.query.ambiente);
      const certificado = exigirCertificado();
      await repassar(res, { url: `${ambiente.sefin}/dps/${id}`, credenciais: certificado });
    }),
  );

  rotas.get(
    '/nfse/:chave',
    rota(async (req, res) => {
      const chave = exigirPadrao(req.params.chave, PADRAO_CHAVE, 'chave de acesso');
      const ambiente = resolverAmbiente(req, res, req.query.ambiente);
      const certificado = exigirCertificado();
      await repassar(res, { url: `${ambiente.sefin}/nfse/${chave}`, credenciais: certificado });
    }),
  );

  rotas.post(
    '/nfse/:chave/eventos',
    rota(async (req, res) => {
      const chave = exigirPadrao(req.params.chave, PADRAO_CHAVE, 'chave de acesso');
      const corpo = lerCorpoJson(req);
      const ambiente = resolverAmbiente(req, res, corpo.ambiente);
      const certificado = exigirCertificado();
      const conferido = conferirXml(corpo.xml, 'evento', {
        tpAmb: ambiente.tpAmb,
        chaveDeAcesso: chave,
      });
      const assinado = assinarXml(conferido.xml, 'evento', certificado);
      await repassar(res, {
        url: `${ambiente.sefin}/nfse/${chave}/eventos`,
        metodo: 'POST',
        corpoJson: { pedidoRegistroEventoXmlGZipB64: comprimir(assinado) },
        credenciais: certificado,
      });
    }),
  );

  // Fora do quadro do contrato, somado aqui: depois de um TRANSPORTE no POST de
  // evento, é a única forma de saber se o cancelamento foi registrado (a mesma
  // regra de ouro da DPS). Caminho do Swagger da Sefin.
  rotas.get(
    '/nfse/:chave/eventos/:tipoEvento/:numSeq',
    rota(async (req, res) => {
      const chave = exigirPadrao(req.params.chave, PADRAO_CHAVE, 'chave de acesso');
      const tipo = exigirPadrao(req.params.tipoEvento, PADRAO_TIPO_EVENTO, 'tipo do evento');
      const seq = exigirPadrao(req.params.numSeq, PADRAO_SEQUENCIAL, 'número sequencial');
      const ambiente = resolverAmbiente(req, res, req.query.ambiente);
      const certificado = exigirCertificado();
      await repassar(res, {
        url: `${ambiente.sefin}/nfse/${chave}/eventos/${tipo}/${Number(seq)}`,
        credenciais: certificado,
      });
    }),
  );

  rotas.get(
    '/danfse/:chave',
    rota(async (req, res) => {
      const chave = exigirPadrao(req.params.chave, PADRAO_CHAVE, 'chave de acesso');
      const ambiente = resolverAmbiente(req, res, req.query.ambiente);
      const certificado = exigirCertificado();
      await repassar(res, {
        url: `${ambiente.adn}/danfse/${chave}`,
        aceitar: 'application/pdf, application/json',
        credenciais: certificado,
      });
    }),
  );

  rotas.get(
    '/parametros/:codMun/convenio',
    rota(async (req, res) => {
      const municipio = exigirPadrao(
        req.params.codMun,
        PADRAO_MUNICIPIO,
        'código IBGE do município',
      );
      const ambiente = resolverAmbiente(req, res, req.query.ambiente);
      const certificado = exigirCertificado();
      await repassar(res, {
        url: `${ambiente.adn}/parametrizacao/${municipio}/convenio`,
        credenciais: certificado,
      });
    }),
  );

  rotas.get(
    '/parametros/:codMun/:codServ',
    rota(async (req, res) => {
      const municipio = exigirPadrao(
        req.params.codMun,
        PADRAO_MUNICIPIO,
        'código IBGE do município',
      );
      const servico = normalizarCodigoDoServico(req.params.codServ);
      const competencia =
        req.query.competencia === undefined
          ? hojeEmBrasilia(agora())
          : exigirPadrao(req.query.competencia, PADRAO_DATA, 'competência (AAAA-MM-DD)');
      const ambiente = resolverAmbiente(req, res, req.query.ambiente);
      const certificado = exigirCertificado();
      await repassar(res, {
        url: `${ambiente.adn}/parametrizacao/${municipio}/${servico}/${competencia}/aliquota`,
        credenciais: certificado,
      });
    }),
  );

  rotas.use((req, res) => {
    responder(res, 404, {
      ok: false,
      code: 'PEDIDO_INVALIDO',
      mensagem: 'rota inexistente na porta fiscal',
    });
  });

  // Erros do parser de corpo (corpo grande demais) chegam aqui, antes do HMAC.
  // eslint-disable-next-line no-unused-vars
  rotas.use((erro, req, res, _next) => {
    if (erro && erro.type === 'entity.too.large') {
      responder(res, 413, {
        ok: false,
        code: 'XML_INVALIDO',
        mensagem: 'corpo grande demais para a porta',
      });
      return;
    }
    responder(res, 400, {
      ok: false,
      code: 'PEDIDO_INVALIDO',
      mensagem: 'não foi possível ler o corpo',
    });
  });

  return rotas;
};
