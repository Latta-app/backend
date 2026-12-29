import DashboardService from '../services/dashboard.service.js';
import DashboardAuditService from '../services/dashboard-audit.service.js';

const parseRefresh = (q) => q?.refresh === '1' || q?.refresh === 'true';
const parseIncludeTest = (q) => q?.include_test === 'true';

const getDashboardSummary = async (req, res) => {
  try {
    const summary = await DashboardService.getDashboardSummary({
      window: req.query.window,
      phone: req.query.phone,
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_SUMMARY_RETRIEVED',
      data: summary,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard summary:', error);
    return res.status(500).json({
      code: 'DASHBOARD_SUMMARY_ERROR',
      message: error.message,
    });
  }
};

const getAbandonedFlows = async (req, res) => {
  try {
    const result = await DashboardService.getAbandonedFlows({
      window: req.query.window,
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_ABANDONED_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard abandoned:', error);
    return res.status(500).json({
      code: 'DASHBOARD_ABANDONED_ERROR',
      message: error.message,
    });
  }
};

const searchPhone = async (req, res) => {
  try {
    const q = req.query.q || req.params.q;
    if (!q) {
      return res.status(400).json({
        code: 'DASHBOARD_SEARCH_QUERY_REQUIRED',
        message: 'q é obrigatório',
      });
    }
    const result = await DashboardService.searchPhone({ q });
    return res.status(200).json({
      code: 'DASHBOARD_SEARCH_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar phone:', error);
    return res.status(500).json({
      code: 'DASHBOARD_SEARCH_ERROR',
      message: error.message,
    });
  }
};

const getFunnelStep = async (req, res) => {
  try {
    const step = req.params.step || req.query.step;
    if (!step) {
      return res.status(400).json({
        code: 'DASHBOARD_FUNNEL_STEP_REQUIRED',
        message: 'step é obrigatório',
      });
    }
    let isPro;
    if (req.query.is_pro === 'true') isPro = true;
    else if (req.query.is_pro === 'false') isPro = false;

    const result = await DashboardService.getFunnelStep({
      step,
      window: req.query.window,
      scope: req.query.scope,
      isPro,
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_FUNNEL_STEP_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar funnel step:', error);
    return res.status(500).json({
      code: 'DASHBOARD_FUNNEL_STEP_ERROR',
      message: error.message,
    });
  }
};

const getContactDrilldown = async (req, res) => {
  try {
    const phone = req.params.phone || req.query.phone;
    if (!phone) {
      return res.status(400).json({
        code: 'DASHBOARD_DRILLDOWN_PHONE_REQUIRED',
        message: 'phone é obrigatório',
      });
    }
    const result = await DashboardService.getContactDrilldown({ phone });

    // Audit LGPD: registra quem (req.user) abriu drilldown de quem (phone).
    // Fire-and-forget — não bloqueia response.
    DashboardAuditService.logAudit({
      userId: req.user?.id,
      userEmail: req.user?.email,
      action: 'drilldown_open',
      targetPhone: phone,
      targetPetOwnerId: result?.pet_owner?.id,
    });

    return res.status(200).json({
      code: 'DASHBOARD_DRILLDOWN_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard drilldown:', error);
    return res.status(500).json({
      code: 'DASHBOARD_DRILLDOWN_ERROR',
      message: error.message,
    });
  }
};

const getOnboardingFunnel = async (req, res) => {
  try {
    const { window, scope } = req.query;
    let isPro;
    if (req.query.is_pro === 'true') isPro = true;
    else if (req.query.is_pro === 'false') isPro = false;

    const result = await DashboardService.getOnboardingFunnel({
      window,
      scope,
      isPro,
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_ONBOARDING_FUNNEL_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard onboarding funnel:', error);
    return res.status(500).json({
      code: 'DASHBOARD_ONBOARDING_FUNNEL_ERROR',
      message: error.message,
    });
  }
};

// Braço vem como 'A'/'B' (case-insensitive); vazio = omitido.
const parseBraco = (q) => {
  const raw = String(q?.braco ?? '').trim().toUpperCase();
  return raw || undefined;
};

const getOnboardingFunnelV2 = async (req, res) => {
  try {
    const result = await DashboardService.getOnboardingFunnelV2({
      window: req.query.window,
      braco: parseBraco(req.query),
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });
    return res.status(200).json({
      code: 'DASHBOARD_ONBOARDING_FUNNEL_V2_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard onboarding funnel v2:', error);
    return res.status(500).json({
      code: 'DASHBOARD_ONBOARDING_FUNNEL_V2_ERROR',
      message: error.message,
    });
  }
};

const getOnboardingPessoas = async (req, res) => {
  try {
    const result = await DashboardService.getOnboardingPessoas({
      window: req.query.window,
      braco: parseBraco(req.query),
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });
    return res.status(200).json({
      code: 'DASHBOARD_ONBOARDING_PESSOAS_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard onboarding pessoas:', error);
    return res.status(500).json({
      code: 'DASHBOARD_ONBOARDING_PESSOAS_ERROR',
      message: error.message,
    });
  }
};

const getProRevenueChannels = async (req, res) => {
  try {
    const result = await DashboardService.getProRevenueChannels({
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_PRO_REVENUE_CHANNELS_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard pro revenue channels:', error);
    return res.status(500).json({
      code: 'DASHBOARD_PRO_REVENUE_CHANNELS_ERROR',
      message: error.message,
    });
  }
};

const getActivityFunnel = async (req, res) => {
  try {
    const { window, scope } = req.query;
    let isPro;
    if (req.query.is_pro === 'true') isPro = true;
    else if (req.query.is_pro === 'false') isPro = false;

    const result = await DashboardService.getActivityFunnel({
      window,
      scope,
      isPro,
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_ACTIVITY_FUNNEL_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard activity funnel:', error);
    return res.status(500).json({
      code: 'DASHBOARD_ACTIVITY_FUNNEL_ERROR',
      message: error.message,
    });
  }
};

const getCohortRetention = async (req, res) => {
  try {
    const lookbackRaw = req.query.lookback_days;
    const lookbackDays = lookbackRaw != null ? parseInt(lookbackRaw, 10) : undefined;

    const result = await DashboardService.getCohortRetention({
      lookbackDays: Number.isFinite(lookbackDays) ? lookbackDays : undefined,
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_COHORT_RETENTION_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard cohort retention:', error);
    return res.status(500).json({
      code: 'DASHBOARD_COHORT_RETENTION_ERROR',
      message: error.message,
    });
  }
};

const getTimeToEvent = async (req, res) => {
  try {
    const result = await DashboardService.getTimeToEvent({
      window: req.query.window,
      event: req.query.event,
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_TIME_TO_EVENT_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard time to event:', error);
    return res.status(500).json({
      code: 'DASHBOARD_TIME_TO_EVENT_ERROR',
      message: error.message,
    });
  }
};

// Ranking global de clientes e itens (seção do cockpit — issue 06 de
// docs/issues/mensageria-metricas-e-moods/ no monorepo).
const getClientRanking = async (req, res) => {
  try {
    const rawLimit = req.query.limit != null ? parseInt(req.query.limit, 10) : undefined;
    const result = await DashboardService.getClientRanking({
      window: req.query.window,
      limit: Number.isInteger(rawLimit) ? rawLimit : undefined,
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_CLIENT_RANKING_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar dashboard client ranking:', error);
    return res.status(500).json({
      code: 'DASHBOARD_CLIENT_RANKING_ERROR',
      message: error.message,
    });
  }
};

const getContadorDeMensagens = async (req, res) => {
  try {
    const rawLimit = req.query.limit != null ? parseInt(req.query.limit, 10) : undefined;
    const result = await DashboardService.getContadorDeMensagens({
      periodo: req.query.periodo,
      limit: Number.isInteger(rawLimit) ? rawLimit : undefined,
      includeTest: parseIncludeTest(req.query),
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_CONTADOR_MENSAGENS_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar contador de mensagens:', error);
    return res.status(500).json({
      code: 'DASHBOARD_CONTADOR_MENSAGENS_ERROR',
      message: error.message,
    });
  }
};

// Retrospectiva 2026 (seção de acompanhamento). A falha da EF vira 502 com
// mensagem genérica: o texto do erro carrega a resposta crua da EF e não sai
// para o navegador.
const getRetrospectiva2026 = async (req, res) => {
  try {
    const result = await DashboardService.getRetrospectiva2026();

    return res.status(200).json({
      code: 'DASHBOARD_RETROSPECTIVA_2026_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar a retrospectiva 2026:', error);
    return res.status(502).json({
      code: 'DASHBOARD_RETROSPECTIVA_2026_ERROR',
      message: 'Não foi possível carregar a retrospectiva agora.',
    });
  }
};

// Conversão. Mesma regra da Retrospectiva: a falha da EF vira 502 com mensagem
// genérica, porque o texto do erro carrega a resposta crua da EF.
const getConversao = async (req, res) => {
  try {
    const result = await DashboardService.getConversao({
      window: req.query.window,
      refresh: parseRefresh(req.query),
    });

    return res.status(200).json({
      code: 'DASHBOARD_CONVERSAO_RETRIEVED',
      data: result,
    });
  } catch (error) {
    console.error('Erro ao buscar a conversão:', error);
    return res.status(502).json({
      code: 'DASHBOARD_CONVERSAO_ERROR',
      message: 'Não foi possível carregar a conversão agora.',
    });
  }
};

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
