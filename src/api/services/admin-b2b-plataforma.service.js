// admin-b2b-plataforma.service.js
// A aba Plataforma da Mensageria B2B: as conversas de cada pessoa dos
// estabelecimentos com o Lattinha DENTRO da plataforma (latta.app/plataforma).
//
// 🚨 SÓ LEITURA. Nenhum INSERT, UPDATE ou DELETE mora aqui: abrir a aba não
// deixa rastro no estabelecimento. É a mesma regra do espelho decidido em
// 08/12 ("a Latta vê só leitura, sem motivo e sem aviso").
//
// Onde as conversas moram (quem escreve é a painel-api do repositório Latta):
//   · public.painel_mensagem_fatia: cada mensagem (clinic_id, fatia_id,
//     conversa_id, origem = painel | whatsapp | latta, texto, ordem);
//   · public.painel_fatias: a "Geral" de cada pessoa (tipo = 'geral',
//     dono_contact_id), onde as conversas com o Lattinha ficam. `conversa_id`
//     separa as várias conversas da mesma pessoa; nulo é a conversa única de
//     antes de 02/12.
// O que veio do celular (`origem = 'whatsapp'`) não é da conversa da
// plataforma: já aparece na aba Latta Pro. Mesma regra do espelho
// (painel-api, lib/banco/acompanhamento.ts, que serviu de modelo).

import { pgQuery } from '../../config/postgres.js';

const LIMITE_DE_CONVERSAS = 200;
const LIMITE_DE_MENSAGENS = 300;

const limitar = (raw, teto) => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return teto;
  return Math.min(Math.round(n), teto);
};

// A mesma conversa: mesma fatia e mesmo conversa_id, com o nulo casando com o nulo.
const MESMA_CONVERSA =
  'm.clinic_id = g.clinic_id and m.fatia_id = g.fatia_id and (m.conversa_id = g.conversa_id or (m.conversa_id is null and g.conversa_id is null))';

/**
 * As conversas com o Lattinha, da mais recente para a mais antiga, com o
 * estabelecimento e a pessoa. `clinicId` opcional restringe a um estabelecimento.
 */
export const listarConversas = async ({ clinicId = null, limite } = {}) => {
  const { rows } = await pgQuery(
    `
    select g.clinic_id::text as clinic_id,
           cl.name as estabelecimento,
           g.fatia_id::text as fatia_id,
           g.conversa_id::text as conversa_id,
           f.dono_contact_id::text as contato_id,
           cc.nome as pessoa,
           (cc.suporte_latta_id is not null) as da_latta,
           g.mensagens,
           g.comecou,
           g.ultima,
           (select left(m.texto, 160) from public.painel_mensagem_fatia m
             where ${MESMA_CONVERSA} and m.origem <> 'whatsapp'
             order by m.ordem desc limit 1) as ultimo_texto,
           (select m.origem from public.painel_mensagem_fatia m
             where ${MESMA_CONVERSA} and m.origem <> 'whatsapp'
             order by m.ordem desc limit 1) as ultima_origem,
           (select left(m.texto, 80) from public.painel_mensagem_fatia m
             where ${MESMA_CONVERSA} and m.origem = 'painel'
             order by m.ordem asc limit 1) as titulo
      from (select m.clinic_id, m.fatia_id, m.conversa_id,
                   count(*)::int as mensagens,
                   min(m.created_at) as comecou,
                   max(m.created_at) as ultima
              from public.painel_mensagem_fatia m
             where m.origem <> 'whatsapp'
               and ($1::uuid is null or m.clinic_id = $1::uuid)
             group by m.clinic_id, m.fatia_id, m.conversa_id) g
      join public.painel_fatias f
        on f.id = g.fatia_id and f.clinic_id = g.clinic_id and f.tipo = 'geral'
      join public.clinics cl on cl.id = g.clinic_id
      left join public.clinic_contacts cc
        on cc.id = f.dono_contact_id and cc.clinic_id = g.clinic_id
     order by g.ultima desc, g.fatia_id, g.conversa_id nulls last
     limit $2::int
    `,
    [clinicId, limitar(limite, LIMITE_DE_CONVERSAS)],
  );

  return rows.map((x) => ({
    clinicId: x.clinic_id,
    estabelecimento: x.estabelecimento ?? null,
    fatiaId: x.fatia_id,
    conversaId: x.conversa_id ?? null,
    contatoId: x.contato_id ?? null,
    pessoa: x.pessoa ?? null,
    daLatta: x.da_latta === true,
    mensagens: Number(x.mensagens ?? 0),
    comecouEm: x.comecou ?? null,
    ultimaEm: x.ultima ?? null,
    ultimoTexto: x.ultimo_texto ?? '',
    ultimoLado: x.ultima_origem === 'latta' ? 'lattinha' : 'pessoa',
    titulo: x.titulo ?? null,
  }));
};

/**
 * As mensagens de UMA conversa, em ordem de leitura (a mais antiga primeiro).
 * `conversaId` nulo é a conversa antiga da Geral. Só a Geral entra: a fatia de
 * cliente é da equipe do estabelecimento com o cliente, não com o Lattinha.
 */
export const mensagensDaConversa = async ({
  clinicId,
  fatiaId,
  conversaId = null,
  limite,
} = {}) => {
  const { rows } = await pgQuery(
    `
    select m.id::text as id, m.origem, m.texto, m.created_at
      from public.painel_mensagem_fatia m
      join public.painel_fatias f
        on f.id = m.fatia_id and f.clinic_id = $1::uuid and f.tipo = 'geral'
     where m.clinic_id = $1::uuid
       and m.fatia_id = $2::uuid
       and (($3::uuid is null and m.conversa_id is null) or m.conversa_id = $3::uuid)
       and m.origem <> 'whatsapp'
     order by m.ordem desc
     limit $4::int
    `,
    [clinicId, fatiaId, conversaId, limitar(limite, LIMITE_DE_MENSAGENS)],
  );

  // Pede as N mais recentes e devolve em ordem de leitura.
  return rows
    .map((x) => ({
      id: x.id,
      lado: x.origem === 'latta' ? 'lattinha' : 'pessoa',
      texto: x.texto ?? '',
      em: x.created_at ?? null,
    }))
    .reverse();
};

export default { listarConversas, mensagensDaConversa };
