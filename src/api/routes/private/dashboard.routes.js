import { Router } from 'express';
import DashboardController from '../../controllers/dashboard.controller.js';
import { verifyToken, checkRole } from '../../middlewares/auth.middleware.js';

const router = Router();
const ALLOWED = ['admin', 'superAdmin', 'attendant'];

router.get(
  '/summary',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getDashboardSummary,
);

router.get(
  '/abandoned',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getAbandonedFlows,
);

router.get(
  '/search',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.searchPhone,
);

router.get(
  '/funnel/:step',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getFunnelStep,
);

router.get(
  '/onboarding-funnel',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getOnboardingFunnel,
);

// Funil do onboarding v2 (por braço, lido de onboarding_eventos) e a lista
// de pessoas: rodada virada-do-onboarding-pro-a, Lane 2, no monorepo.
router.get(
  '/onboarding-funnel-v2',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getOnboardingFunnelV2,
);

router.get(
  '/onboarding-pessoas',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getOnboardingPessoas,
);

router.get(
  '/activity-funnel',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getActivityFunnel,
);

router.get(
  '/pro-revenue-channels',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getProRevenueChannels,
);

router.get(
  '/cohort-retention',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getCohortRetention,
);

router.get(
  '/time-to-event',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getTimeToEvent,
);

router.get(
  '/contact/:phone',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getContactDrilldown,
);

// Ranking global de clientes e itens (seção do cockpit — issue 06 de
// docs/issues/mensageria-metricas-e-moods/ no monorepo).
router.get(
  '/client-ranking',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getClientRanking,
);

// Contador de mensagens por tutor desde 08/11/2026 (ação de Black Friday).
router.get(
  '/contador-mensagens',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getContadorDeMensagens,
);

// Retrospectiva 2026: acompanhamento só de leitura (funil, compartilhamentos,
// pesquisa e tutores), lido da action retrospectiva_2026 da EF.
router.get(
  '/retrospectiva-2026',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getRetrospectiva2026,
);

// Conversão: onde as pessoas param, do que reclamam e quais avisos funcionam,
// lido da action conversao da EF. window=7d|30d|90d (padrão 30d), refresh=1.
router.get(
  '/conversao',
  verifyToken,
  checkRole(ALLOWED),
  DashboardController.getConversao,
);

export default router;
