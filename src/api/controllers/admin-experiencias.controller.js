// Seção Experiências do painel interno. Modelo: admin-checkin.controller.js.
// Aqui parâmetro inválido vira 400 (não fallback): a tela manda só valores
// conhecidos, e o que fugir disso é erro de quem chamou.

import {
  listarSessoes,
  obterSessao,
  EXPERIENCIAS,
  SESSAO_RE,
} from '../services/admin-experiencias.service.js';

export const parseDays = (raw) => {
  if (raw === undefined || raw === '') return 30;
  if (!/^\d{1,3}$/.test(String(raw))) return null;
  const n = Number(raw);
  return n >= 1 && n <= 365 ? n : null;
};

export const sessoes = async (req, res) => {
  const days = parseDays(req.query.days);
  if (days === null) {
    return res
      .status(400)
      .json({ code: 'EXPERIENCIAS_DAYS_INVALIDO', message: 'days deve ser de 1 a 365.' });
  }
  const { experiencia } = req.query;
  if (experiencia !== undefined && experiencia !== '' && !EXPERIENCIAS.includes(experiencia)) {
    return res
      .status(400)
      .json({ code: 'EXPERIENCIAS_EXPERIENCIA_INVALIDA', message: 'experiencia inválida.' });
  }
  try {
    const lista = await listarSessoes({ days, experiencia: experiencia || null });
    return res.json({ sessoes: lista });
  } catch (err) {
    console.error('[admin-experiencias] sessoes falhou:', err.message);
    return res
      .status(500)
      .json({ code: 'EXPERIENCIAS_ERRO', message: 'Não foi possível carregar as sessões.' });
  }
};

export const sessao = async (req, res) => {
  const id = req.params.sessao;
  if (!SESSAO_RE.test(id)) {
    return res
      .status(400)
      .json({ code: 'EXPERIENCIAS_SESSAO_INVALIDA', message: 'sessão inválida.' });
  }
  try {
    const linha = await obterSessao(id);
    if (!linha)
      return res
        .status(404)
        .json({ code: 'EXPERIENCIAS_SESSAO_NAO_ENCONTRADA', message: 'Sessão não encontrada.' });
    return res.json({ sessao: linha });
  } catch (err) {
    console.error('[admin-experiencias] sessao falhou:', err.message);
    return res
      .status(500)
      .json({ code: 'EXPERIENCIAS_ERRO', message: 'Não foi possível carregar a sessão.' });
  }
};

export default { sessoes, sessao };
