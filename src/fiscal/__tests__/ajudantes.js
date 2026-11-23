// Ajudantes dos testes da porta fiscal: certificados de mentira gerados na hora
// (nada de certificado real no repositório) e XML de exemplo.
//
// As chaves RSA saem do crypto do Node (rápido) e o forge monta os certificados e o
// .pfx, como uma AC faria. Nenhum teste fala com a rede de fora.
import crypto from 'node:crypto';
import forge from 'node-forge';

const { pki, asn1 } = forge;

const novaChave = () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' });
  const chave = pki.privateKeyFromPem(pem);
  return { chave, publica: pki.setRsaPublicKey(chave.n, chave.e), pem };
};

// Serial em hex com número par de dígitos e primeiro nibble entre 1 e 7: DER não
// aceita zero à esquerda sobrando nem inteiro negativo, e o OpenSSL recusa.
let serial = 0x10000000;
const proximoSerial = () => {
  serial += 1;
  return serial.toString(16);
};

export const gerarAc = (nome = 'AC Teste Latta') => {
  const { chave, publica, pem } = novaChave();
  const cert = pki.createCertificate();
  cert.publicKey = publica;
  cert.serialNumber = proximoSerial();
  cert.validity.notBefore = new Date(Date.now() - 24 * 3600e3);
  cert.validity.notAfter = new Date(Date.now() + 365 * 24 * 3600e3);
  const nomes = [
    { name: 'commonName', value: nome },
    { name: 'countryName', value: 'BR' },
  ];
  cert.setSubject(nomes);
  cert.setIssuer(nomes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true },
  ]);
  cert.sign(chave, forge.md.sha256.create());
  return { cert, chave, certPem: pki.certificateToPem(cert), chavePem: pem };
};

// subjectAltName com o otherName ICP-Brasil 2.16.76.1.3.3 (CNPJ), em DER cru,
// como as AC brasileiras gravam: [0] { OID, [0] EXPLICIT OCTET STRING }.
const sanComCnpj = (cnpj) => {
  const otherName = asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
    asn1.create(
      asn1.Class.UNIVERSAL,
      asn1.Type.OID,
      false,
      asn1.oidToDer('2.16.76.1.3.3').getBytes(),
    ),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, cnpj),
    ]),
  ]);
  const email = asn1.create(asn1.Class.CONTEXT_SPECIFIC, 1, false, 'fiscal@latta.app');
  return asn1
    .toDer(asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [otherName, email]))
    .getBytes();
};

export const gerarCertificadoCliente = ({
  ac,
  cnpj = '12345678000190',
  nome = 'LATTA TECNOLOGIA LTDA',
  cnNoFormatoIcp = true,
  comSan = true,
  validoDesde = new Date(Date.now() - 24 * 3600e3),
  validoAte = new Date(Date.now() + 365 * 24 * 3600e3),
  senha = 'senha-de-teste-123',
} = {}) => {
  const { chave, publica, pem } = novaChave();
  const cert = pki.createCertificate();
  cert.publicKey = publica;
  cert.serialNumber = proximoSerial();
  cert.validity.notBefore = validoDesde;
  cert.validity.notAfter = validoAte;
  cert.setSubject([
    { name: 'commonName', value: cnNoFormatoIcp ? `${nome}:${cnpj}` : nome },
    { name: 'countryName', value: 'BR' },
  ]);
  cert.setIssuer(ac.cert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, nonRepudiation: true },
    { name: 'extKeyUsage', clientAuth: true, emailProtection: true },
    // Nome próprio para o forge não tentar montar a extensão a partir de altNames.
    ...(comSan ? [{ id: '2.5.29.17', name: 'sanIcpBrasil', value: sanComCnpj(cnpj) }] : []),
  ]);
  cert.sign(ac.chave, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(chave, [cert, ac.cert], senha, { algorithm: '3des' });
  const pfx = Buffer.from(asn1.toDer(p12).getBytes(), 'binary');
  return {
    pfx,
    pfxBase64: pfx.toString('base64'),
    senha,
    certPem: pki.certificateToPem(cert),
    chavePem: pem,
    cnpj,
  };
};

export const gerarCertificadoServidor = (ac) => {
  const { publica, pem } = novaChave();
  const cert = pki.createCertificate();
  cert.publicKey = publica;
  cert.serialNumber = proximoSerial();
  cert.validity.notBefore = new Date(Date.now() - 24 * 3600e3);
  cert.validity.notAfter = new Date(Date.now() + 30 * 24 * 3600e3);
  cert.setSubject([{ name: 'commonName', value: 'localhost' }]);
  cert.setIssuer(ac.cert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'extKeyUsage', serverAuth: true },
    {
      name: 'subjectAltName',
      altNames: [
        { type: 2, value: 'localhost' },
        { type: 7, ip: '127.0.0.1' },
      ],
    },
  ]);
  cert.sign(ac.chave, forge.md.sha256.create());
  return { certPem: pki.certificateToPem(cert), chavePem: pem };
};

// CNPJ e CPF do TOMADOR de teste: a varredura de log procura exatamente estes.
export const CNPJ_TOMADOR = '11222333000181';
export const CNPJ_PRESTADOR = '98765432000110';

export const idDaDps = ({
  municipio = '3106200',
  cnpj = CNPJ_PRESTADOR,
  serie = '00001',
  numero = 1,
} = {}) => `DPS${municipio}2${cnpj}${serie}${String(numero).padStart(15, '0')}`;

export const dpsDeExemplo = ({ tpAmb = '2', id = idDaDps() } = {}) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">',
    `<infDPS Id="${id}">`,
    `<tpAmb>${tpAmb}</tpAmb>`,
    '<dhEmi>2026-11-23T10:00:00-03:00</dhEmi>',
    '<verAplic>latta-1.0</verAplic>',
    '<serie>1</serie>',
    '<nDPS>1</nDPS>',
    '<dCompet>2026-11-23</dCompet>',
    '<tpEmit>1</tpEmit>',
    '<cLocEmi>3106200</cLocEmi>',
    `<prest><CNPJ>${CNPJ_PRESTADOR}</CNPJ><regTrib><opSimpNac>1</opSimpNac><regEspTrib>0</regEspTrib></regTrib></prest>`,
    `<toma><CNPJ>${CNPJ_TOMADOR}</CNPJ><xNome>Tomador de Teste &amp; Filhos</xNome></toma>`,
    '<serv><locPrest><cLocPrestacao>3106200</cLocPrestacao></locPrest>',
    '<cServ><cTribNac>050801</cTribNac><xDescServ>Banho e tosa do Nacho</xDescServ></cServ></serv>',
    '<valores><vServPrest><vServ>100.00</vServ></vServPrest>',
    '<trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN></tribMun>',
    '<totTrib><indTotTrib>0</indTotTrib></totTrib></trib></valores>',
    '</infDPS>',
    '</DPS>',
  ].join('\n');

export const CHAVE_DE_ACESSO = `3106200${'2'}${CNPJ_PRESTADOR}`.padEnd(50, '7');

export const eventoDeExemplo = ({
  tpAmb = '2',
  chave = CHAVE_DE_ACESSO,
  chaveNoXml = chave,
} = {}) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">',
    `<infPedReg Id="PRE${chaveNoXml}101101">`,
    `<tpAmb>${tpAmb}</tpAmb>`,
    '<verAplic>latta-1.0</verAplic>',
    '<dhEvento>2026-11-23T10:05:00-03:00</dhEvento>',
    `<CNPJAutor>${CNPJ_PRESTADOR}</CNPJAutor>`,
    `<chNFSe>${chaveNoXml}</chNFSe>`,
    '<nPedRegEvento>1</nPedRegEvento>',
    '<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>1</cMotivo><xMotivo>Erro na emissao de teste</xMotivo></e101101>',
    '</infPedReg>',
    '</pedRegEvento>',
  ].join('');

// Governo de mentira: servidor HTTPS local com a AC de teste. No modo
// 'renegociacao' ele imita a Sefin (IIS): o handshake inicial NÃO pede certificado
// e, já com o pedido HTTP em mãos, renegocia o TLS 1.2 exigindo o certificado do
// cliente. É exatamente o passo que o Deno não fecha e o Node fecha.
export const subirGovernoFalso = async ({
  ac,
  modo = 'renegociacao',
  responder = () => ({ status: 200, json: { ok: true } }),
} = {}) => {
  const servidor = gerarCertificadoServidor(ac);
  const pedidos = [];
  const atender = (req, res) => {
    const pedacos = [];
    req.on('data', (p) => pedacos.push(p));
    req.on('end', () => {
      const peer = req.socket.getPeerCertificate();
      const registro = {
        metodo: req.method,
        url: req.url,
        cabecalhos: req.headers,
        corpo: Buffer.concat(pedacos).toString('utf8'),
        certificadoDoCliente: peer && peer.subject ? peer.subject.CN : null,
        autorizado: req.socket.authorized,
      };
      pedidos.push(registro);
      const r = responder(registro, req, res);
      if (!r) return; // o próprio responder cuida (silêncio, reset)
      const corpo = r.bytes || Buffer.from(JSON.stringify(r.json ?? null));
      res.writeHead(r.status, { 'content-type': r.tipo || 'application/json' });
      res.end(corpo);
    });
  };
  const https = await import('node:https');
  const opcoes = {
    key: servidor.chavePem,
    cert: servidor.certPem,
    ca: [ac.certPem],
    requestCert: modo === 'inicial',
    rejectUnauthorized: modo === 'inicial',
    // Renegociação só existe até o TLS 1.2 (o 1.3 não tem).
    maxVersion: 'TLSv1.2',
    // Sem isto a renegociação RETOMA a sessão (handshake abreviado, sem pedir
    // certificado) e o teste passaria sem o cliente mostrar nada. Servidor de
    // verdade (IIS) faz o handshake completo, como aqui.
    /* eslint-disable no-bitwise */
    secureOptions:
      crypto.constants.SSL_OP_NO_SESSION_RESUMPTION_ON_RENEGOTIATION |
      crypto.constants.SSL_OP_NO_TICKET,
    /* eslint-enable no-bitwise */
  };
  const srv = https.createServer(opcoes, (req, res) => {
    if (modo !== 'renegociacao') {
      atender(req, res);
      return;
    }
    req.pause();
    req.socket.renegotiate({ requestCert: true, rejectUnauthorized: true }, (erro) => {
      if (erro || !req.socket.authorized) {
        req.socket.destroy();
        return;
      }
      req.resume();
      atender(req, res);
    });
  });
  await new Promise((r) => {
    srv.listen(0, '127.0.0.1', r);
  });
  const { port } = srv.address();
  return {
    url: `https://127.0.0.1:${port}`,
    pedidos,
    fechar: () =>
      new Promise((r) => {
        srv.closeAllConnections?.();
        srv.close(() => r());
      }),
  };
};
