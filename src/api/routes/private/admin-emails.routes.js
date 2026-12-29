// E-mails da semana. Só admin e superAdmin, inclusive para ler: o atendente
// fica de fora, diferente das rotas do dashboard.

import { Router } from 'express';
import { semana, decidir, teste } from '../../controllers/admin-emails.controller.js';
import { verifyToken, checkRole } from '../../middlewares/auth.middleware.js';

const router = Router();
const gate = [verifyToken, checkRole(['superAdmin', 'admin'])];

router.get('/emails/semana', ...gate, semana);
router.post('/emails/semana/decidir', ...gate, decidir);
router.post('/emails/semana/teste', ...gate, teste);

export default router;
