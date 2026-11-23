// Ponto de montagem da porta do governo no app Express.
//
// Tem de ser chamado ANTES do `express.json` global de app.js: o HMAC é calculado
// sobre o corpo cru, e um body-parser não relê um corpo que outro já consumiu.
// Também fica antes do limitador global (7 pedidos/s por IP): a varredura da
// painel-api pode passar disso a partir de um único IP, e a porta já exige HMAC.
import fs from 'node:fs';
import { avisoFiscal } from './log.js';
import { criarRotasFiscais } from './rotas.js';

export const PREFIXO_FISCAL = '/api/fiscal/v1';

// Válvula para o dia do certificado: se o governo trocar a cadeia TLS por uma que
// o Node ainda não conhece, dá para somar a raiz num PEM sem mudar código.
// Hoje não é necessário (as duas cadeias verificam com as raízes do Node).
const lerCaExtra = () => {
  const arquivo = process.env.FISCAL_GOV_CA_EXTRA_ARQUIVO;
  if (!arquivo) return undefined;
  try {
    const pem = fs.readFileSync(arquivo, 'utf8');
    const certificados = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
    return certificados && certificados.length ? certificados : undefined;
  } catch {
    avisoFiscal('FISCAL_GOV_CA_EXTRA_ARQUIVO ilegivel', { erro: 'arquivo' });
    return undefined;
  }
};

export const montarPortaFiscal = (app, opcoes = {}) => {
  app.use(PREFIXO_FISCAL, criarRotasFiscais({ caExtra: lerCaExtra(), ...opcoes }));
};
