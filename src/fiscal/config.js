// Configuração da porta do governo (NFS-e Nacional).
//
// A porta é estreita e sem estado: assina o XML com o certificado da Latta e
// fala com o governo por mTLS. Tudo o que é domínio (venda, estados, fila) mora
// na painel-api. Contrato: docs/issues/plataforma-estabelecimentos/fiscal/
// ARQUITETURA.md, seção 2 (repositório Latta).

// Endereços base por ambiente. Conferidos em 23/11/2026:
// - Sefin: Swagger oficial da Sefin Nacional (swagger 2.0, basePath
//   `/SefinNacional`, host sefin.producaorestrita.nfse.gov.br), cópia datada de
//   28/08/2026 em github.com/victorl2/govbr-nfse-api (reference/
//   sefin-nacional-openapi-v1-restrita-20260828.json). O Swagger ao vivo exige o
//   certificado e responde 403 sem ele.
// - ADN: página oficial "APIs - Prod. Restrita e Produção" (gov.br/nfse, atualizada
//   em 20/08/2026) lista DANFSE em `adn.*/danfse` e PARÂMETROS MUNICIPAIS em
//   `adn.*/parametrizacao`. A própria Sefin responde 501 em `/DANFSe` e em
//   `/ParametrosMunicipais` dizendo que mudaram para o ADN.
export const AMBIENTES = Object.freeze({
  producao_restrita: Object.freeze({
    tpAmb: '2',
    sefin: 'https://sefin.producaorestrita.nfse.gov.br/SefinNacional',
    adn: 'https://adn.producaorestrita.nfse.gov.br',
  }),
  producao: Object.freeze({
    tpAmb: '1',
    sefin: 'https://sefin.nfse.gov.br/SefinNacional',
    adn: 'https://adn.nfse.gov.br',
  }),
});

export const NOMES_DE_AMBIENTE = Object.freeze(Object.keys(AMBIENTES));

// Janela do HMAC: a painel-api assina na hora de chamar; 5 minutos cobrem
// relógio torto sem deixar um pedido capturado valer por muito tempo.
export const JANELA_HMAC_SEGUNDOS = 300;

// Uma DPS real tem poucos KB; o envelope JSON com folga fica muito abaixo disso.
// Teto baixo de propósito: a porta não é lugar de receber arquivo grande.
export const LIMITE_DO_CORPO = '512kb';

// Resposta do governo maior que isto é anomalia (uma NFS-e tem dezenas de KB e
// um DANFSe poucas centenas). Cortar evita que um servidor ruim encha a memória.
export const LIMITE_DA_RESPOSTA_BYTES = 10 * 1024 * 1024;

const inteiroPositivo = (valor, padrao) => {
  const n = Number.parseInt(valor ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : padrao;
};

// Lidos a cada chamada (e não no carregamento do módulo) para que ajustar o
// `.env` e reiniciar seja suficiente, e para os testes trocarem sem reimportar.
export const temposLimite = () => ({
  // Até o TLS fechar (inclui DNS e a renegociação em que o governo pede o
  // certificado). Se não fechar nisso, o pedido nem saiu.
  conexaoMs: inteiroPositivo(process.env.FISCAL_GOV_TIMEOUT_CONEXAO_MS, 10_000),
  // Do envio até o fim da resposta. A Sefin às vezes passa de 30 s e gera a nota
  // mesmo assim; por isso o padrão é largo, e quem chama trata o estouro como
  // "não sabemos" (TRANSPORTE), nunca como rejeição.
  respostaMs: inteiroPositivo(process.env.FISCAL_GOV_TIMEOUT_RESPOSTA_MS, 45_000),
});
