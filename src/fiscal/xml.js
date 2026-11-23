// Conferência e assinatura do XML que vai ao governo.
//
// A porta não monta XML (isso é do motor puro na painel-api). Aqui só se confere o
// mínimo que torna a assinatura segura e coerente com o pedido, e se insere a
// <Signature> XMLDSig enveloped exigida pela NFS-e Nacional:
// RSA-SHA256, digest SHA-256, C14N inclusiva de 2001, referência ao Id do
// infDPS/infPedReg e o X509Certificate do certificado da Latta.
//
// Posição da assinatura (XSD v1.01, tiposComplexos TCDPS e tiposEventos
// TCPedRegEvt): sequência infDPS|infPedReg seguida de ds:Signature, ou seja, a
// assinatura é o último filho da raiz.
import { DOMParser } from '@xmldom/xmldom';
import { SignedXml } from 'xml-crypto';

export const NS_NFSE = 'http://www.sped.fazenda.gov.br/nfse';
const NS_DSIG = 'http://www.w3.org/2000/09/xmldsig#';
const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
const RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';

// A Sefin recusa XML sem a declaração de codificação (E1229, relatado por quem já
// emite em produção restrita). Ela não entra no que é assinado; se faltar, a porta
// a coloca.
const DECLARACAO = '<?xml version="1.0" encoding="UTF-8"?>';

// Padrões dos XSD v1.01 (tiposSimples): TSIdDPS = DPS[0-9]{42} e
// TSIdPedRegEvt = PRE[0-9]{56} (PRE + chave de acesso de 50 + tipo do evento de 6).
export const TIPOS_DE_DOCUMENTO = Object.freeze({
  dps: Object.freeze({ raiz: 'DPS', info: 'infDPS', padraoDoId: /^DPS\d{42}$/ }),
  evento: Object.freeze({ raiz: 'pedRegEvento', info: 'infPedReg', padraoDoId: /^PRE\d{56}$/ }),
});

export class ErroDeXml extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.code = 'XML_INVALIDO';
  }
}

const filhosElemento = (no) => {
  const lista = [];
  for (let filho = no.firstChild; filho; filho = filho.nextSibling) {
    if (filho.nodeType === 1) lista.push(filho);
  }
  return lista;
};

const textoDoFilho = (no, nomeLocal) => {
  const filho = filhosElemento(no).find(
    (f) => f.localName === nomeLocal && f.namespaceURI === NS_NFSE,
  );
  return filho ? String(filho.textContent || '').trim() : null;
};

const semBom = (xml) => (xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml);

// Confere raiz, Id, tpAmb e (no evento) a chave de acesso. Devolve o XML sem BOM,
// pronto para assinar. Qualquer desvio é XML_INVALIDO: a porta não corrige XML.
export const conferirXml = (xml, tipo, { tpAmb, chaveDeAcesso } = {}) => {
  const regra = TIPOS_DE_DOCUMENTO[tipo];
  if (typeof xml !== 'string' || !xml.trim()) throw new ErroDeXml('o campo xml veio vazio');
  const texto = semBom(xml.trim());
  // DTD e entidades não têm uso na NFS-e e são o caminho de ataques de expansão;
  // recusar antes de qualquer parser.
  if (/<!DOCTYPE|<!ENTITY/i.test(texto))
    throw new ErroDeXml('XML com DOCTYPE ou ENTITY não é aceito');

  let documento;
  try {
    documento = new DOMParser({
      errorHandler: {
        warning: () => {},
        error: (m) => {
          throw new ErroDeXml(`XML mal formado: ${String(m).slice(0, 120)}`);
        },
        fatalError: (m) => {
          throw new ErroDeXml(`XML mal formado: ${String(m).slice(0, 120)}`);
        },
      },
    }).parseFromString(texto, 'text/xml');
  } catch (erro) {
    if (erro instanceof ErroDeXml) throw erro;
    throw new ErroDeXml('XML mal formado');
  }

  const raiz = documento && documento.documentElement;
  if (!raiz || raiz.localName !== regra.raiz || raiz.namespaceURI !== NS_NFSE) {
    throw new ErroDeXml(`a raiz tem de ser ${regra.raiz} no namespace ${NS_NFSE}`);
  }
  if (documento.getElementsByTagNameNS(NS_DSIG, 'Signature').length > 0) {
    throw new ErroDeXml('o XML já vem com assinatura; a porta só assina XML sem assinatura');
  }
  const filhos = filhosElemento(raiz);
  if (
    filhos.length !== 1 ||
    filhos[0].localName !== regra.info ||
    filhos[0].namespaceURI !== NS_NFSE
  ) {
    throw new ErroDeXml(`${regra.raiz} tem de ter um único filho, ${regra.info}`);
  }
  const info = filhos[0];
  const id = info.getAttribute('Id');
  if (!regra.padraoDoId.test(id || '')) {
    throw new ErroDeXml(`o atributo Id de ${regra.info} não segue o padrão do XSD`);
  }
  const tpAmbDoXml = textoDoFilho(info, 'tpAmb');
  if (tpAmbDoXml !== tpAmb) {
    throw new ErroDeXml(
      `o tpAmb do XML (${tpAmbDoXml ?? 'ausente'}) não bate com o ambiente pedido (tpAmb ${tpAmb})`,
    );
  }
  if (tipo === 'evento') {
    // O pedido de evento vai para /nfse/{chave}/eventos; a nota do XML tem de ser a
    // mesma da URL, senão a porta estaria assinando um pedido para outra nota.
    if (textoDoFilho(info, 'chNFSe') !== chaveDeAcesso || id.slice(3, 53) !== chaveDeAcesso) {
      throw new ErroDeXml('a chave de acesso do XML (chNFSe e Id) não é a mesma da URL');
    }
  }
  return { xml: texto, id };
};

const comDeclaracao = (xml) => (xml.startsWith('<?xml') ? xml : `${DECLARACAO}${xml}`);

// Assina o documento já conferido. `certificado` vem de certificado.js.
export const assinarXml = (xml, tipo, certificado) => {
  const regra = TIPOS_DE_DOCUMENTO[tipo];
  const assinador = new SignedXml({
    privateKey: certificado.chavePem,
    // Só a folha: o X509Data leva o certificado da Latta, não a cadeia.
    publicCert: certificado.certPem,
    signatureAlgorithm: RSA_SHA256,
    canonicalizationAlgorithm: C14N,
  });
  assinador.addReference({
    xpath: `/*/*[local-name(.)='${regra.info}' and namespace-uri(.)='${NS_NFSE}']`,
    transforms: [ENVELOPED, C14N],
    digestAlgorithm: SHA256,
  });
  assinador.computeSignature(xml, { location: { reference: '/*', action: 'append' } });
  return comDeclaracao(assinador.getSignedXml());
};

// Usada nos testes e pelo script de prova: confere a assinatura com o certificado
// esperado (nunca com o que vem dentro do XML, que qualquer um poderia trocar).
export const verificarAssinatura = (xmlAssinado, certPem) => {
  const documento = new DOMParser().parseFromString(xmlAssinado, 'text/xml');
  const assinaturas = documento.getElementsByTagNameNS(NS_DSIG, 'Signature');
  if (assinaturas.length !== 1) return false;
  const verificador = new SignedXml({ publicCert: certPem });
  verificador.loadSignature(assinaturas[0]);
  try {
    return verificador.checkSignature(xmlAssinado) === true;
  } catch {
    return false;
  }
};
