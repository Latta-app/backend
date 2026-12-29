// E-mails da semana e de momento no painel interno. Parâmetro fora da lista vira 400 (não
// fallback): aprovar "quase" a semana certa seria aprovar outra coisa.
// A falha da EF vira 502 com mensagem genérica; o texto dela só vai para o log.

import {
  lerSemana,
  decidirSemana,
  mandarTeste,
  lerMomentos,
  decidirMomento,
  mandarTesteDoMomento,
} from '../services/admin-emails.service.js';

const TIPOS = ['valor', 'reativacao', 'saudade', 'novidades'];
const MOMENTOS = ['boas_vindas', 'comunidade'];
const DECISOES = ['aprovada', 'recusada'];
const VERSAO_RE = /^[\x21-\x7e]{1,200}$/;

/** Uma segunda-feira que existe no calendário, em AAAA-MM-DD. */
export const ehSegunda = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && d.getUTCDay() === 1;
};

const invalido = (res, campo, message) =>
  res.status(400).json({ code: `EMAILS_${campo}_INVALIDA`, message });
const semanaInvalida = (res) =>
  invalido(res, 'SEMANA', 'semana deve ser uma segunda-feira, em AAAA-MM-DD.');
const tipoInvalido = (res) =>
  res.status(400).json({ code: 'EMAILS_TIPO_INVALIDO', message: 'tipo inválido.' });
const momentoInvalido = (res) =>
  res.status(400).json({ code: 'EMAILS_MOMENTO_INVALIDO', message: 'momento inválido.' });

const falhou = (res, onde, err, message) => {
  console.error(`[admin-emails] ${onde} falhou:`, err.message);
  return res.status(502).json({ code: 'EMAILS_ERRO', message });
};

/** A parte da decisão que é igual na semana e no momento: `salvar` recebe só o que já foi conferido. */
const responderDecisao = async (req, res, salvar) => {
  const { versao, decisao } = req.body;
  if (!DECISOES.includes(decisao)) return invalido(res, 'DECISAO', 'decisao inválida.');
  if (typeof versao !== 'string' || !VERSAO_RE.test(versao)) {
    return invalido(res, 'VERSAO', 'versao inválida.');
  }
  // Quem decidiu sai do token, nunca do corpo.
  const por = req.user?.email || req.user?.id;
  try {
    const data = await salvar({ versao, decisao, por });
    return res.json({ code: 'EMAILS_DECIDIDO', data });
  } catch (err) {
    if (err.status === 409) {
      return res
        .status(409)
        .json({ code: 'EMAILS_TEXTO_MUDOU', message: 'O texto mudou, confira de novo.' });
    }
    return falhou(res, 'decidir', err, 'Não foi possível salvar a decisão agora.');
  }
};

const responderTeste = async (res, mandar) => {
  try {
    return res.json({ code: 'EMAILS_TESTE', data: await mandar() });
  } catch (err) {
    return falhou(res, 'teste', err, 'Não foi possível mandar o teste agora.');
  }
};

export const semana = async (req, res) => {
  if (!ehSegunda(req.query.semana)) return semanaInvalida(res);
  try {
    const data = await lerSemana({ semana: req.query.semana });
    return res.json({ code: 'EMAILS_SEMANA', data });
  } catch (err) {
    return falhou(res, 'semana', err, 'Não foi possível carregar os e-mails agora.');
  }
};

export const decidir = async (req, res) => {
  const { semana: s, tipo } = req.body ?? {};
  if (!ehSegunda(s)) return semanaInvalida(res);
  if (!TIPOS.includes(tipo)) return tipoInvalido(res);
  return responderDecisao(req, res, (d) => decidirSemana({ semana: s, tipo, ...d }));
};

export const teste = async (req, res) => {
  const { semana: s, tipo } = req.body ?? {};
  if (!ehSegunda(s)) return semanaInvalida(res);
  if (tipo !== undefined && !TIPOS.includes(tipo)) return tipoInvalido(res);
  return responderTeste(res, () => mandarTeste({ semana: s, tipo }));
};

export const momentos = async (req, res) => {
  try {
    return res.json({ code: 'EMAILS_MOMENTOS', data: await lerMomentos() });
  } catch (err) {
    return falhou(res, 'momentos', err, 'Não foi possível carregar os e-mails agora.');
  }
};

export const decidirDoMomento = async (req, res) => {
  const { momento } = req.body ?? {};
  if (!MOMENTOS.includes(momento)) return momentoInvalido(res);
  return responderDecisao(req, res, (d) => decidirMomento({ momento, ...d }));
};

export const testeDoMomento = async (req, res) => {
  const { momento } = req.body ?? {};
  if (!MOMENTOS.includes(momento)) return momentoInvalido(res);
  return responderTeste(res, () => mandarTesteDoMomento({ momento }));
};
