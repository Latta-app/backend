import { Router } from 'express';
import express from 'express';
import AuthRoutes from './private/auth.routes.js';
import AIFeedbackRoutes from './private/ai-feedback.routes.js';
import ChatHistoryRoutes from './private/chat-history.routes.js';
import AdminClinicActivityRoutes from './private/admin-clinic-activity.routes.js';
import AdminSchedulingMetricsRoutes from './private/admin-scheduling-metrics.routes.js';
import AdminCheckinRoutes from './private/admin-checkin.routes.js';
import AdminB2bRoutes from './private/admin-b2b.routes.js';
import AdminExperienciasRoutes from './private/admin-experiencias.routes.js';
import AdminEmailsRoutes from './private/admin-emails.routes.js';
import CampaignsRoutes from './private/campaigns.routes.js';
import FlowStudioRoutes from './private/flow-studio.routes.js';
import ClinicActivityRoutes from './private/clinic-activity.routes.js';
import ClinicAuthRoutes from './private/clinic-auth.routes.js';
import ClinicFeatureRoutes from './private/clinic-feature.routes.js';
import ClinicExternalRoutes from './private/clinic-external.routes.js';
import ClinicNotificationsRoutes from './private/clinic-notifications.routes.js';
import ClinicRoutes from './private/clinic.routes.js';
import CoinsRoutes from './private/coins.routes.js';
import ContactRoutes from './private/contact.routes.js';
import MessagingRoutes from './private/messaging.routes.js';
import MarketplaceConnectionRoutes from './private/marketplace-connection.routes.js';
import DashboardRoutes from './private/dashboard.routes.js';
import PetOwnerRoutes from './private/pet-owners.routes.js';
import PetRoutes from './private/pet.routes.js';
import ProtocolRoutes from './private/protocol.routes.js';
import SchedulingRoutes from './private/scheduling.routes.js';
import ServiceTypeRoutes from './private/service-type.routes.js';
import TagsRoutes from './private/tags.routes.js';
import TemplateRoutes from './private/template.routes.js';
import TemplateCreateRoutes from './private/template-create.routes.js';
import UserRoutes from './private/user.routes.js';
import VaccineRoutes from './private/vaccine.routes.js';
import N8NRoutes from './private/n8n.routes.js';
import WebScrappingRoutes from './private/web-scrapping.route.js';
import VarejonlineRoutes from './private/varejonline.routes.js';
import PrescrapeRoutes from './private/prescrape.routes.js';

const router = Router();

router.use('/auth', AuthRoutes);
router.use('/ai/feedback', AIFeedbackRoutes);
router.use('/chat-history', ChatHistoryRoutes);
router.use('/admin', AdminClinicActivityRoutes);
router.use('/admin', AdminSchedulingMetricsRoutes);
router.use('/admin', AdminCheckinRoutes);
router.use('/admin', AdminB2bRoutes);
router.use('/admin', AdminExperienciasRoutes);
router.use('/admin', AdminEmailsRoutes);
router.use('/admin', CampaignsRoutes);
// Pedido de mudança de IMAGEM carrega o base64 no corpo (até ~3 MB por pedido).
// ⚠️ Este parser só vale se o global de app.js deixar de existir: hoje o
// `express.json(jsonConfig)` global (limit 50mb) roda ANTES e já consome o
// corpo, e um body-parser não relê corpo já lido. O teto efetivo aqui é o
// global; o de 20mb fica pra não depender dele.
router.use('/flow-studio', express.json({ limit: '20mb' }), FlowStudioRoutes);
router.use('/clinic-auth', ClinicAuthRoutes);
router.use('/clinic', ClinicFeatureRoutes);
router.use('/clinic', ClinicRoutes);
router.use('/clinic', ClinicExternalRoutes);
router.use('/clinic/notifications', ClinicNotificationsRoutes);
router.use('/clinic/activity', ClinicActivityRoutes);
router.use('/coins', CoinsRoutes);
router.use('/contacts', ContactRoutes);
router.use('/messaging', MessagingRoutes);
router.use('/marketplace-connection', MarketplaceConnectionRoutes);
router.use('/admin/dashboard', DashboardRoutes);
router.use('/pet-owner', PetOwnerRoutes);
router.use('/pet', PetRoutes);
router.use('/protocol', ProtocolRoutes);
router.use('/scheduling', SchedulingRoutes);
router.use('/service-type', ServiceTypeRoutes);
router.use('/tags', TagsRoutes);
router.use('/template', TemplateRoutes);
router.use('/messaging/templates', TemplateCreateRoutes);
router.use('/users', UserRoutes);
router.use('/vaccine', VaccineRoutes);
router.use(
  '/n8n',
  express.json({ limit: '50mb' }),
  express.urlencoded({ extended: true, limit: '50mb' }),
  N8NRoutes,
);
router.use('/web-scrapping', WebScrappingRoutes);
router.use('/oauth/varejonline', VarejonlineRoutes);
router.use('/webhook', PrescrapeRoutes);

export default router;
