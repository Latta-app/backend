import { Router } from 'express';
import {
  overview,
  plataformaConversas,
  plataformaMensagens,
} from '../../controllers/admin-b2b.controller.js';
import { verifyToken, checkRole } from '../../middlewares/auth.middleware.js';

const router = Router();

router.use(verifyToken);
router.use(checkRole(['superAdmin', 'admin']));

router.get('/b2b/overview', overview);
// Aba Plataforma da Mensageria B2B: as conversas dos estabelecimentos com o
// Lattinha dentro da plataforma. Só GET: a Latta lê, não escreve.
router.get('/b2b/plataforma/conversas', plataformaConversas);
router.get('/b2b/plataforma/conversas/:clinicId/:fatiaId/mensagens', plataformaMensagens);

export default router;
