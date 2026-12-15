// admin-experiencias.service.js
// Leitura de public.experiencias_sessoes (as páginas de experiência do
// latta.app) para a seção Experiências do painel interno. Só leitura.
// Modelo: admin-checkin.service.js (pgQuery direto, filtro do qa-filter.js).
//
// A lista NUNCA leva o celular completo nem `dados`: o número sai mascarado
// daqui do servidor. O detalhe de uma sessão leva celular, dados, aparelho e
// uma URL assinada de vida curta do RG, quando houver imagem.

import { pgQuery } from '../../config/postgres.js';
import { excludeSynthetic } from './qa-filter.js';

export const EXPERIENCIAS = ['D', 'C', 'N', 'R', 'G', 'K'];
export const SESSAO_RE = /^[A-Za-z0-9_-]{6,64}$/;
export const RG_URL_TTL_SEGUNDOS = 300;

// Persona sintética nunca aparece (dado inventado, ver qa-filter.js).
const NO_SYNTHETIC = excludeSynthetic('s.celular');

/** Mantém só os 4 últimos dígitos. Sem celular, null. */
export const mascararCelular = (celular) => {
  const digitos = String(celular ?? '').replace(/\D/g, '');
  if (!digitos) return null;
  if (digitos.length <= 4) return '••••';
  return `•••• ${digitos.slice(-4)}`;
};

export const listarSessoes = async ({ days, experiencia = null }) => {
  const params = [days];
  let filtroExperiencia = '';
  if (experiencia) {
    params.push(experiencia);
    filtroExperiencia = 'AND s.experiencia = $2';
  }
  const { rows } = await pgQuery(
    `SELECT s.sessao, s.experiencia, s.origem, s.etapas, s.terminou_em,
            s.consentimento_em, s.celular, s.criado_em, s.atualizado_em
       FROM public.experiencias_sessoes s
      WHERE s.criado_em >= now() - make_interval(days => $1::int)
        ${filtroExperiencia}
        ${NO_SYNTHETIC}
      ORDER BY s.criado_em DESC
      LIMIT 1000`,
    params,
  );
  return rows.map(({ celular, ...resto }) => ({
    ...resto,
    celular_mascarado: mascararCelular(celular),
  }));
};

// URL assinada pela API de Storage do Supabase. O caminho gravado é
// "<bucket>/<objeto>"; sem barra, o bucket padrão das experiências.
const BUCKET_PADRAO = 'experiencias-rg';

export const assinarRg = async (caminho) => {
  if (!caminho) return null;
  const base = process.env.SUPABASE_URL;
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !chave) return null;
  const limpo = String(caminho).replace(/^\/+/, '');
  if (limpo.includes('..')) return null;
  const [bucket, objeto] = limpo.includes('/')
    ? [limpo.slice(0, limpo.indexOf('/')), limpo.slice(limpo.indexOf('/') + 1)]
    : [BUCKET_PADRAO, limpo];
  const alvo = objeto
    .split('/')
    .map(encodeURIComponent)
    .join('/');
  try {
    const r = await fetch(`${base}/storage/v1/object/sign/${encodeURIComponent(bucket)}/${alvo}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${chave}`,
        apikey: chave,
      },
      body: JSON.stringify({ expiresIn: RG_URL_TTL_SEGUNDOS }),
    });
    if (!r.ok) return null;
    const corpo = await r.json();
    const assinada = corpo?.signedURL ?? corpo?.signedUrl;
    if (!assinada) return null;
    return assinada.startsWith('http') ? assinada : `${base}/storage/v1${assinada}`;
  } catch {
    return null;
  }
};

export const obterSessao = async (sessao) => {
  const { rows } = await pgQuery(
    `SELECT s.sessao, s.experiencia, s.origem, s.etapas, s.dados, s.celular,
            s.consentimento_em, s.terminou_em, s.aparelho, s.rg_imagem_path,
            s.criado_em, s.atualizado_em
       FROM public.experiencias_sessoes s
      WHERE s.sessao = $1
        ${NO_SYNTHETIC}
      LIMIT 1`,
    [sessao],
  );
  if (!rows.length) return null;
  const { rg_imagem_path: rgPath, ...linha } = rows[0];
  return { ...linha, rg_url: await assinarRg(rgPath) };
};

export default { listarSessoes, obterSessao, mascararCelular, assinarRg };
