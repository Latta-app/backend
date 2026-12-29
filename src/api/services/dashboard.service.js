const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const DASHBOARD_METRICS_URL = `${SUPABASE_URL}/functions/v1/dashboard-metrics`;

const ALLOWED_WINDOWS = new Set(['24h', '7d', '30d', '90d']);
const ALLOWED_ACTIONS = new Set([
  'summary',
  'abandoned',
  'drilldown',
  'funnel_step',
  'onboarding_funnel',
  // Funil do onboarding v2 (lê onboarding_eventos, por braço) e a lista de
  // pessoas: rodada virada-do-onboarding-pro-a, Lane 2, no monorepo.
  'onboarding_funnel_v2',
  'onboarding_pessoas',
  'activity_funnel',
  'pro_revenue_channels',
  'cohort_retention',
  'time_to_event',
  'search',
  'client_ranking',
  // Contador de mensagens por tutor (ação de Black Friday, 08/11/2026).
  'contador_mensagens',
  // Acompanhamento da Retrospectiva 2026 (sem parâmetros; o contrato do JSON
  // mora na action retrospectiva_2026 da EF, no monorepo).
  'retrospectiva_2026',
  // Página Conversão: onde as pessoas param, do que reclamam e quais avisos
  // funcionam (o contrato do JSON mora na action conversao da EF, no monorepo).
  'conversao',
]);

// A página Conversão só oferece estas três janelas; qualquer outro valor cai
// no padrão, sem erro.
const JANELAS_DA_CONVERSAO = new Set(['7d', '30d', '90d']);
const JANELA_PADRAO_DA_CONVERSAO = '30d';

// Janelas próprias do ranking de clientes/itens (issue 06 de
// docs/issues/mensageria-metricas-e-moods/ no monorepo) — inclui lifetime.
const ALLOWED_RANKING_WINDOWS = new Set(['30d', '90d', 'lifetime']);

// Períodos fechados do contador (a EF define as datas em
// lib/periodo-do-contador.ts no monorepo; aqui é só a lista permitida).
const ALLOWED_PERIODOS_CONTADOR = new Set(['acao', 'black_friday', 'hoje']);

const ALLOWED_TIME_TO_EVENT = new Set(['first_purchase', 'first_pro', 'first_utilization']);
const ALLOWED_FUNNEL_STEPS = new Set([
  // Steps legados (funil macro)
  'talked',
  'onboarded',
  'utilized',
  'purchased',
  'pro',
  // Steps internos do Onboarding V3 (cohort base = contacts criados na janela)
  'messaged',
  'pet_registered',
  'pet_confirmed',
  'pro_decision',
  'hub_action',
  'completed',
]);
const ALLOWED_ONBOARDING_SCOPES = new Set(['cohort', 'all']);
// Braço do onboarding: A (o redesenho) ou B (o caminho curto).
const ALLOWED_BRACOS = new Set(['A', 'B']);

const buildUrl = ({
  action,
  window,
  phone,
  step,
  scope,
  q,
  isPro,
  lookbackDays,
  event,
  limit,
  braco,
  periodo,
  includeTest,
  refresh,
}) => {
  const params = new URLSearchParams();
  if (action && action !== 'summary') params.set('action', action);
  if (window) params.set('window', window);
  if (phone) params.set('phone', phone);
  if (step) params.set('step', step);
  if (scope) params.set('scope', scope);
  if (q) params.set('q', q);
  if (isPro === true) params.set('is_pro', 'true');
  else if (isPro === false) params.set('is_pro', 'false');
  if (lookbackDays != null) params.set('lookback_days', String(lookbackDays));
  if (event) params.set('event', event);
  if (limit != null) params.set('limit', String(limit));
  if (braco) params.set('braco', braco);
  if (periodo) params.set('periodo', periodo);
  if (includeTest === true) params.set('include_test', 'true');
  if (refresh) params.set('refresh', '1');
  const query = params.toString();
  return query ? `${DASHBOARD_METRICS_URL}?${query}` : DASHBOARD_METRICS_URL;
};

const callDashboardMetrics = async ({
  action = 'summary',
  window,
  phone,
  step,
  scope,
  q,
  isPro,
  lookbackDays,
  event,
  limit,
  braco,
  periodo,
  includeTest,
  refresh = false,
} = {}) => {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórios');
  }
  if (!ALLOWED_ACTIONS.has(action)) {
    throw new Error(`action inválida: ${action}`);
  }
  // client_ranking tem janelas próprias (30d/90d/lifetime); as demais actions
  // seguem as janelas padrão do dashboard.
  if (action === 'client_ranking') {
    if (window && !ALLOWED_RANKING_WINDOWS.has(window)) {
      throw new Error(`window inválida para client_ranking: ${window}`);
    }
    if (limit != null && (!Number.isInteger(limit) || limit < 1 || limit > 50)) {
      throw new Error('limit deve ser inteiro entre 1 e 50');
    }
  } else if (action === 'contador_mensagens') {
    if (periodo && !ALLOWED_PERIODOS_CONTADOR.has(periodo)) {
      throw new Error(`periodo inválido para contador_mensagens: ${periodo}`);
    }
    if (limit != null && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) {
      throw new Error('limit deve ser inteiro entre 1 e 1000');
    }
  } else if (window && !ALLOWED_WINDOWS.has(window)) {
    throw new Error(`window inválida: ${window}`);
  }
  if (action === 'drilldown' && !phone) {
    throw new Error('phone é obrigatório para drilldown');
  }
  if (action === 'funnel_step') {
    if (!step) throw new Error('step é obrigatório para funnel_step');
    if (!ALLOWED_FUNNEL_STEPS.has(step)) {
      throw new Error(`step inválido: ${step}`);
    }
  }
  if (action === 'onboarding_funnel') {
    if (scope && !ALLOWED_ONBOARDING_SCOPES.has(scope)) {
      throw new Error(`scope inválido para onboarding_funnel: ${scope}`);
    }
    if (isPro !== undefined && isPro !== null && typeof isPro !== 'boolean') {
      throw new Error('isPro deve ser boolean (ou omitido para "todos")');
    }
  }
  if (action === 'onboarding_funnel_v2' && !ALLOWED_BRACOS.has(braco)) {
    throw new Error(`braco é obrigatório para onboarding_funnel_v2 (A ou B): ${braco}`);
  }
  if (action === 'onboarding_pessoas' && braco != null && !ALLOWED_BRACOS.has(braco)) {
    throw new Error(`braco inválido para onboarding_pessoas (A, B ou omitido): ${braco}`);
  }
  if (phone && !/^\d{10,15}$/.test(phone)) {
    throw new Error('phone inválido (apenas dígitos, 10-15)');
  }
  if (action === 'search') {
    if (!q) throw new Error('q é obrigatório para search');
    const digits = String(q).replace(/\D/g, '');
    if (digits.length < 6) throw new Error('q deve ter pelo menos 6 dígitos');
  }

  if (action === 'time_to_event' && event && !ALLOWED_TIME_TO_EVENT.has(event)) {
    throw new Error(`event inválido: ${event}`);
  }

  const url = buildUrl({ action, window, phone, step, scope, q, isPro, lookbackDays, event, limit, braco, periodo, includeTest, refresh });
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`dashboard-metrics EF retornou ${res.status}: ${text}`);
  }

  return res.json();
};

const getDashboardSummary = async ({ window, phone, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'summary', window, phone, includeTest, refresh });

const getAbandonedFlows = async ({ window, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'abandoned', window, includeTest, refresh });

const getContactDrilldown = async ({ phone } = {}) =>
  callDashboardMetrics({ action: 'drilldown', phone });

const getFunnelStep = async ({ step, window, scope, isPro, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'funnel_step', step, window, scope, isPro, includeTest, refresh });

const getOnboardingFunnel = async ({ window, scope, isPro, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'onboarding_funnel', window, scope, isPro, includeTest, refresh });

const getOnboardingFunnelV2 = async ({ window, braco, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'onboarding_funnel_v2', window, braco, includeTest, refresh });

const getOnboardingPessoas = async ({ window, braco, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'onboarding_pessoas', window, braco, includeTest, refresh });

const getActivityFunnel = async ({ window, scope, isPro, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'activity_funnel', window, scope, isPro, includeTest, refresh });

const getProRevenueChannels = async ({ includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'pro_revenue_channels', includeTest, refresh });

const getCohortRetention = async ({ lookbackDays, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'cohort_retention', lookbackDays, includeTest, refresh });

const getTimeToEvent = async ({ window, event, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'time_to_event', window, event, includeTest, refresh });

const searchPhone = async ({ q } = {}) =>
  callDashboardMetrics({ action: 'search', q });

// Ranking global de clientes e itens (seção do cockpit — issue 06).
const getClientRanking = async ({ window, limit, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'client_ranking', window, limit, includeTest, refresh });

// Contador de mensagens por tutor desde 08/11/2026 (ação de Black Friday).
const getContadorDeMensagens = async ({ periodo, limit, includeTest, refresh } = {}) =>
  callDashboardMetrics({ action: 'contador_mensagens', periodo, limit, includeTest, refresh });

// Retrospectiva 2026: funil, compartilhamentos, pesquisa e a lista de tutores.
// Sem parâmetros: só a action vai pra EF, e o JSON volta sem transformar.
const getRetrospectiva2026 = async () => callDashboardMetrics({ action: 'retrospectiva_2026' });

// Conversão: só a janela e o refresh vão para a EF, e o JSON volta sem transformar.
const getConversao = async ({ window, refresh } = {}) =>
  callDashboardMetrics({
    action: 'conversao',
    window: JANELAS_DA_CONVERSAO.has(window) ? window : JANELA_PADRAO_DA_CONVERSAO,
    refresh,
  });

export default {
  getDashboardSummary,
  getAbandonedFlows,
  getContactDrilldown,
  getFunnelStep,
  getOnboardingFunnel,
  getOnboardingFunnelV2,
  getOnboardingPessoas,
  getActivityFunnel,
  getProRevenueChannels,
  getCohortRetention,
  getTimeToEvent,
  searchPhone,
  getClientRanking,
  getContadorDeMensagens,
  getRetrospectiva2026,
  getConversao,
};
