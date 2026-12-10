import AdminB2bService from '../services/admin-b2b.service.js';
import { listarConversas, mensagensDaConversa } from '../services/admin-b2b-plataforma.service.js';

const parseDays = (raw, fallback = 30) => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.max(Math.round(n), 1), 730);
};

// Mês do calendário, em ISO. Sem parâmetro, o mês corrente.
const parseMonth = (raw) => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(raw || ''));
  const now = new Date();
  const year = m ? Number(m[1]) : now.getUTCFullYear();
  const month = m ? Number(m[2]) - 1 : now.getUTCMonth();
  const from = new Date(Date.UTC(year, month, 1));
  const to = new Date(Date.UTC(year, month + 1, 0));
  const iso = (d) => d.toISOString().slice(0, 10);
  return { from: iso(from), to: iso(to), month: iso(from).slice(0, 7) };
};

export const overview = async (req, res) => {
  try {
    const days = parseDays(req.query.days);
    const agendaMonth = parseMonth(req.query.month);
    const opts = { days };

    // `?only=agenda` existe pro passo de mês do calendário. Trocar de mês
    // pedia o overview inteiro — seis queries, incluindo os 200
    // estabelecimentos — e a tela inteira sumia atrás do "Carregando B2B..."
    // enquanto isso. Só a agenda muda quando o mês muda; o resto da tela nem
    // olha pro mês.
    if (String(req.query.only || '') === 'agenda') {
      const agenda = await AdminB2bService.getAgenda(agendaMonth);
      return res.json({
        code: 'B2B_AGENDA',
        data: { agenda_month: agendaMonth.month, agenda },
      });
    }

    const [byCategory, tutors, timeline, agenda, merchants, coverage] = await Promise.all([
      AdminB2bService.getByCategory(opts),
      AdminB2bService.getTutors(opts),
      AdminB2bService.getTimeline(opts),
      AdminB2bService.getAgenda(agendaMonth),
      AdminB2bService.getMerchants(opts),
      AdminB2bService.getCoverage(),
    ]);

    // O vocabulário viaja com o dado: a tela desenha as oito categorias mesmo
    // quando sete estão zeradas, e a união com o observado garante que uma
    // categoria nova apareça mesmo sem ninguém ter traduzido o rótulo.
    const observed = [
      ...byCategory.map((r) => r.category),
      ...coverage.map((r) => r.category),
    ].filter(Boolean);

    return res.json({
      code: 'B2B_OVERVIEW',
      data: {
        window_days: days,
        agenda_month: agendaMonth.month,
        categories: AdminB2bService.mergeCategories(observed),
        purposes: AdminB2bService.B2B_PURPOSES,
        by_category: byCategory,
        tutors,
        timeline,
        agenda,
        merchants,
        coverage,
      },
    });
  } catch (err) {
    console.error('[admin-b2b] overview failed:', err.message);
    return res.status(500).json({ code: 'B2B_OVERVIEW_ERROR', message: err.message });
  }
};

// ── Aba Plataforma da Mensageria B2B (só leitura) ─────────────────────────
// Os ids entram no SQL como ::uuid; um valor torto viraria erro 500 do
// Postgres. Aqui ele para antes, com 400, e o banco nem é chamado.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ehUuid = (v) => typeof v === 'string' && UUID.test(v);
// O erro do banco fica no log do servidor; a resposta não leva nome de tabela,
// coluna nem trecho do SQL.
const ERRO_GENERICO = 'Não foi possível carregar as conversas agora.';

export const plataformaConversas = async (req, res) => {
  const clinicId = req.query.clinic_id ? String(req.query.clinic_id) : null;
  if (clinicId !== null && !ehUuid(clinicId)) {
    return res
      .status(400)
      .json({ code: 'B2B_PLATAFORMA_PARAMETRO', message: 'clinic_id inválido' });
  }
  try {
    const conversas = await listarConversas({
      clinicId,
      limite: req.query.limit,
    });
    return res.json({ code: 'B2B_PLATAFORMA_CONVERSAS', data: { conversas } });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[admin-b2b] plataforma/conversas failed:', err.message);
    return res.status(500).json({ code: 'B2B_PLATAFORMA_ERRO', message: ERRO_GENERICO });
  }
};

export const plataformaMensagens = async (req, res) => {
  const { clinicId, fatiaId } = req.params;
  // Sem conversa_id é a conversa antiga da Geral (conversa_id nulo no banco).
  const conversaId = req.query.conversa_id ? String(req.query.conversa_id) : null;
  if (!ehUuid(clinicId) || !ehUuid(fatiaId) || (conversaId !== null && !ehUuid(conversaId))) {
    return res
      .status(400)
      .json({ code: 'B2B_PLATAFORMA_PARAMETRO', message: 'identificador inválido' });
  }
  try {
    const mensagens = await mensagensDaConversa({
      clinicId,
      fatiaId,
      conversaId,
      limite: req.query.limit,
    });
    return res.json({ code: 'B2B_PLATAFORMA_MENSAGENS', data: { mensagens } });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[admin-b2b] plataforma/mensagens failed:', err.message);
    return res.status(500).json({ code: 'B2B_PLATAFORMA_ERRO', message: ERRO_GENERICO });
  }
};

export default { overview, plataformaConversas, plataformaMensagens };
