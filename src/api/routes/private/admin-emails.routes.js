// E-mails da semana e de momento. Só admin e superAdmin, inclusive para ler: o atendente
// fica de fora, diferente das rotas do dashboard.

import { Router } from 'express';
import {
  semana,
  decidir,
  teste,
  momentos,
  decidirDoMomento,
  testeDoMomento,
} from '../../controllers/admin-emails.controller.js';
import { verifyToken, checkRole } from '../../middlewares/auth.middleware.js';

const router = Router();
const gate = [verifyToken, checkRole(['superAdmin', 'admin'])];

router.get('/emails/semana', ...gate, semana);
router.post('/emails/semana/decidir', ...gate, decidir);
router.post('/emails/semana/teste', ...gate, teste);

router.get('/emails/momentos', ...gate, momentos);
router.post('/emails/momentos/decidir', ...gate, decidirDoMomento);
router.post('/emails/momentos/teste', ...gate, testeDoMomento);

export default router;
