// E-mails da semana e de momento: ler, aprovar e testar o que a EF email-service
// (monorepo Latta) vai mandar. Nada aqui manda e-mail para cliente: quem manda é a rodada
// da EF, e só o que foi aprovado.

const TEMPO_LIMITE_MS = 60_000;

const chamarEmailService = async (operation, params) => {
  const url = process.env.SUPABASE_URL;
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !chave)
    throw new Error('SUPABASE env vars ausentes, chamada à email-service abortada');

  const res = await fetch(`${url}/functions/v1/email-service`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation, ...params }),
    signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
  });
  const corpo = await res.json().catch(() => null);
  if (!res.ok || corpo?.success !== true) {
    const err = new Error(`email-service ${operation}: ${res.status} ${corpo?.error || ''}`);
    err.status = res.status;
    throw err;
  }
  return corpo;
};

export const lerSemana = ({ semana }) => chamarEmailService('semana', { semana });

export const decidirSemana = ({ semana, tipo, versao, decisao, por }) =>
  chamarEmailService('semana_decidir', { semana, tipo, versao, decisao, por });

export const mandarTeste = ({ semana, tipo }) =>
  chamarEmailService('teste', { semana, ...(tipo ? { tipo } : {}) });

export const lerMomentos = () => chamarEmailService('momentos');

export const decidirMomento = ({ momento, versao, decisao, por }) =>
  chamarEmailService('momento_decidir', { momento, versao, decisao, por });

export const mandarTesteDoMomento = ({ momento }) => chamarEmailService('teste', { momento });

export default {
  lerSemana,
  decidirSemana,
  mandarTeste,
  lerMomentos,
  decidirMomento,
  mandarTesteDoMomento,
};
