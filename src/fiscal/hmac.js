// Quem pode chamar a porta (ARQUITETURA.md 2.2).
//
// Cabeçalho `x-latta-fiscal: t=<unix segundos>,v1=<hex>` com
//   v1 = HMAC-SHA256(chave, t + "\n" + MÉTODO + "\n" + caminho com query + "\n" + sha256hex(corpo cru))
// onde:
// - `chave` é o texto hex da chave derivada (como está em FISCAL_PORTA_CHAVES),
//   usado como bytes UTF-8 do texto, sem decodificar o hex;
// - "caminho com query" é o caminho completo recebido pelo backend, com o prefixo
//   `/api/fiscal/v1` (por exemplo `/api/fiscal/v1/nfse/123...?ambiente=producao`);
// - corpo cru = os bytes exatamente como chegaram (string vazia quando não há).
import crypto from 'node:crypto';
import { JANELA_HMAC_SEGUNDOS, NOMES_DE_AMBIENTE } from './config.js';
import { avisoFiscal } from './log.js';

export const CABECALHO_HMAC = 'x-latta-fiscal';

const sha256hex = (dados) =>
  crypto
    .createHash('sha256')
    .update(dados)
    .digest('hex');

export const mensagemParaAssinar = ({ t, metodo, caminho, corpo }) =>
  `${t}\n${String(metodo).toUpperCase()}\n${caminho}\n${sha256hex(corpo ?? '')}`;

export const calcularAssinatura = (chave, partes) =>
  crypto
    .createHmac('sha256', chave)
    .update(mensagemParaAssinar(partes))
    .digest('hex');

// Para quem chama (testes, script de prova). A painel-api faz o mesmo em Deno.
export const cabecalhoAssinado = (chave, { metodo, caminho, corpo, agora = Date.now() }) => {
  const t = Math.floor(agora / 1000);
  return `t=${t},v1=${calcularAssinatura(chave, { t, metodo, caminho, corpo })}`;
};

// Lê FISCAL_PORTA_CHAVES. Qualquer entrada torta invalida a configuração inteira
// (falha fechada): melhor a porta responder 503 do que aceitar uma chave fraca ou
// um ambiente digitado errado.
let memoriaDasChaves = { bruto: undefined, chaves: null };

export const lerChaves = (bruto = process.env.FISCAL_PORTA_CHAVES) => {
  if (bruto === memoriaDasChaves.bruto) return memoriaDasChaves.chaves;
  let chaves = null;
  if (bruto && bruto.trim()) {
    try {
      const lista = JSON.parse(bruto);
      const valida =
        Array.isArray(lista) &&
        lista.length > 0 &&
        lista.every(
          (c) =>
            c &&
            typeof c.nome === 'string' &&
            /^[a-z0-9_-]{1,40}$/i.test(c.nome) &&
            typeof c.chave === 'string' &&
            /^[0-9a-f]{64,}$/i.test(c.chave) &&
            Array.isArray(c.ambientes) &&
            c.ambientes.length > 0 &&
            c.ambientes.every((a) => NOMES_DE_AMBIENTE.includes(a)),
        );
      if (valida) {
        chaves = lista.map((c) => ({ nome: c.nome, chave: c.chave, ambientes: [...c.ambientes] }));
      } else {
        avisoFiscal('FISCAL_PORTA_CHAVES invalida', { erro: 'formato' });
      }
    } catch {
      avisoFiscal('FISCAL_PORTA_CHAVES invalida', { erro: 'json' });
    }
  }
  memoriaDasChaves = { bruto, chaves };
  return chaves;
};

const lerCabecalho = (valor) => {
  if (typeof valor !== 'string') return null;
  const partes = {};
  valor.split(',').forEach((pedaco) => {
    const i = pedaco.indexOf('=');
    if (i > 0) partes[pedaco.slice(0, i).trim()] = pedaco.slice(i + 1).trim();
  });
  if (!/^\d{1,12}$/.test(partes.t || '') || !/^[0-9a-f]{64}$/i.test(partes.v1 || '')) return null;
  return { t: Number(partes.t), v1: partes.v1.toLowerCase() };
};

// Devolve a chave que assinou ({nome, ambientes}) ou null. Compara com TODAS as
// chaves em tempo constante, sem sair no primeiro acerto, para o tempo de resposta
// não dizer qual chave existe.
export const verificarPedido = ({
  cabecalho,
  metodo,
  caminho,
  corpo,
  chaves,
  agora = Date.now(),
}) => {
  const lido = lerCabecalho(cabecalho);
  if (!lido) return { ok: false, motivo: 'cabecalho' };
  if (Math.abs(Math.floor(agora / 1000) - lido.t) > JANELA_HMAC_SEGUNDOS) {
    return { ok: false, motivo: 'fora_da_janela' };
  }
  const recebida = Buffer.from(lido.v1, 'hex');
  let achada = null;
  chaves.forEach((c) => {
    const esperada = Buffer.from(
      calcularAssinatura(c.chave, { t: lido.t, metodo, caminho, corpo }),
      'hex',
    );
    if (crypto.timingSafeEqual(esperada, recebida) && !achada) achada = c;
  });
  if (!achada) return { ok: false, motivo: 'assinatura' };
  return { ok: true, chave: { nome: achada.nome, ambientes: achada.ambientes } };
};
