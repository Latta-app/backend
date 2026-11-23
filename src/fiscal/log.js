// Log da porta fiscal.
//
// Regra do contrato (ARQUITETURA.md 2.2): nenhum log leva XML, CPF, CNPJ, chave
// HMAC ou senha. Por isso o log recebe só campos de uma lista fechada e a rota vai
// como MODELO (`/nfse/:chave`), nunca com o valor: a chave de acesso e o id da DPS
// carregam a inscrição federal do prestador, que pode ser um CPF.

const CAMPOS_PERMITIDOS = new Set([
  'rota',
  'ambiente',
  'chave',
  'status',
  'code',
  'gov',
  'ms',
  'erro',
  'diasParaVencer',
]);

const formatar = (evento, campos) => {
  const partes = [`[fiscal] ${evento}`];
  Object.entries(campos || {}).forEach(([nome, valor]) => {
    if (!CAMPOS_PERMITIDOS.has(nome) || valor === undefined || valor === null) return;
    // Só texto curto e sem espaço: um valor inesperado (por exemplo uma mensagem de
    // erro com pedaço de XML) não atravessa para o log.
    const texto = String(valor)
      .replace(/[^A-Za-z0-9_:/.-]/g, '_')
      .slice(0, 80);
    partes.push(`${nome}=${texto}`);
  });
  return partes.join(' ');
};

export const logFiscal = (evento, campos) => {
  // eslint-disable-next-line no-console
  console.log(formatar(evento, campos));
};

export const avisoFiscal = (evento, campos) => {
  // eslint-disable-next-line no-console
  console.warn(formatar(evento, campos));
};
