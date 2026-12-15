// Gate via JWT + roles admin/superAdmin, mesmo pattern do
// admin-checkin.routes.js.

import { Router } from 'express';
import { sessoes, sessao } from '../../controllers/admin-experiencias.controller.js';
import { verifyToken, checkRole } from '../../middlewares/auth.middleware.js';

const router = Router();

router.get('/experiencias/sessoes', verifyToken, checkRole(['superAdmin', 'admin']), sessoes);
router.get(
  '/experiencias/sessoes/:sessao',
  verifyToken,
  checkRole(['superAdmin', 'admin']),
  sessao,
);

export default router;
