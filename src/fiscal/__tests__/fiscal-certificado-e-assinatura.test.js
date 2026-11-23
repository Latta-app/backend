// Certificado (leitura do .pfx, CNPJ, releitura) e assinatura XMLDSig da porta fiscal.
//
// A prova da assinatura é feita com a própria biblioteca (xml-crypto) e com o
// certificado ESPERADO, nunca com o que vem no XML; e tem controle negativo: um
// byte trocado no infDPS depois de assinar tem de derrubar a verificação.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirPfx, criarFonteDeCertificado } from '../certificado.js';
import { assinarXml, conferirXml, verificarAssinatura } from '../xml.js';
import {
  CHAVE_DE_ACESSO,
  dpsDeExemplo,
  eventoDeExemplo,
  gerarAc,
  gerarCertificadoCliente,
} from './ajudantes.js';

const NS_DSIG = 'http://www.w3.org/2000/09/xmldsig#';

let ac;
let cliente;
let certificado;
let pasta;

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  ac = gerarAc();
  cliente = gerarCertificadoCliente({ ac });
  certificado = abrirPfx(cliente.pfx, cliente.senha);
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'fiscal-cert-'));
});

afterAll(() => {
  fs.rmSync(pasta, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('certificado', () => {
  it('lê CNPJ do otherName ICP-Brasil, titular do CN, validade e a cadeia', () => {
    expect(certificado.cnpj).toBe('12345678000190');
    expect(certificado.titular).toBe('LATTA TECNOLOGIA LTDA');
    expect(certificado.validoAte).toBeInstanceOf(Date);
    expect(certificado.chavePem).toMatch(/BEGIN RSA PRIVATE KEY/);
    // Folha + AC intermediária? A AC de teste é autoassinada (raiz), então não vai.
    expect(certificado.cadeiaPem.match(/BEGIN CERTIFICATE/g)).toHaveLength(1);
  });

  it('sem o otherName, cai para o CN "NOME:CNPJ"', () => {
    const semSan = gerarCertificadoCliente({ ac, cnpj: '55666777000199', comSan: false });
    const lido = abrirPfx(semSan.pfx, semSan.senha);
    expect(lido.cnpj).toBe('55666777000199');
    expect(lido.titular).toBe('LATTA TECNOLOGIA LTDA');
  });

  it('o otherName vence o CN quando os dois existem e divergem', () => {
    const misto = gerarCertificadoCliente({
      ac,
      cnpj: '12345678000190',
      cnNoFormatoIcp: false,
      nome: 'OUTRO NOME',
    });
    const lido = abrirPfx(misto.pfx, misto.senha);
    expect(lido.cnpj).toBe('12345678000190');
    expect(lido.titular).toBe('OUTRO NOME');
  });

  it('senha errada não abre', () => {
    expect(() => abrirPfx(cliente.pfx, 'errada')).toThrow();
  });

  it('fonte: sem variável = ausente; base64 = ok; senha errada = invalido sem vazar a senha', () => {
    expect(criarFonteDeCertificado({ env: {} }).obter()).toEqual({ estado: 'ausente' });
    const ok = criarFonteDeCertificado({
      env: { FISCAL_CERT_PFX_BASE64: cliente.pfxBase64, FISCAL_CERT_SENHA: cliente.senha },
    }).obter();
    expect(ok.estado).toBe('ok');
    expect(ok.certificado.cnpj).toBe('12345678000190');
    const ruim = criarFonteDeCertificado({
      env: { FISCAL_CERT_PFX_BASE64: cliente.pfxBase64, FISCAL_CERT_SENHA: 'Xq9-tentativa-77' },
    }).obter();
    expect(ruim.estado).toBe('invalido');
    expect(JSON.stringify(ruim)).not.toContain('Xq9-tentativa-77');
  });

  it('fonte por arquivo: relê quando o arquivo muda, sem reiniciar', () => {
    const arquivo = path.join(pasta, 'latta.pfx');
    const env = { FISCAL_CERT_PFX_ARQUIVO: arquivo, FISCAL_CERT_SENHA: cliente.senha };
    const fonte = criarFonteDeCertificado({ env });
    expect(fonte.obter().estado).toBe('ausente');

    fs.writeFileSync(arquivo, cliente.pfx);
    expect(fonte.obter().certificado.cnpj).toBe('12345678000190');

    const novo = gerarCertificadoCliente({ ac, cnpj: '99888777000166', senha: cliente.senha });
    fs.writeFileSync(arquivo, novo.pfx);
    // Garante mtime diferente mesmo em sistema de arquivos com resolução grossa.
    const depois = new Date(Date.now() + 5000);
    fs.utimesSync(arquivo, depois, depois);
    expect(fonte.obter().certificado.cnpj).toBe('99888777000166');
  });
});

const assinaturaDe = (xml) => {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  return { doc, sig: doc.getElementsByTagNameNS(NS_DSIG, 'Signature')[0] };
};

const primeiroFilhoElemento = (no) => {
  let filho = no.firstChild;
  while (filho && filho.nodeType !== 1) filho = filho.nextSibling;
  return filho;
};

const ultimoFilhoElemento = (no) => {
  let filho = no.lastChild;
  while (filho && filho.nodeType !== 1) filho = filho.previousSibling;
  return filho;
};

describe('assinatura XMLDSig', () => {
  it('assina a DPS e a verificação passa com o certificado esperado', () => {
    const { xml, id } = conferirXml(dpsDeExemplo(), 'dps', { tpAmb: '2' });
    const assinado = assinarXml(xml, 'dps', certificado);
    expect(assinado.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(verificarAssinatura(assinado, certificado.certPem)).toBe(true);

    const { doc, sig } = assinaturaDe(assinado);
    // Posição do XSD (TCDPS): infDPS e depois Signature, último filho da raiz.
    expect(ultimoFilhoElemento(doc.documentElement)).toBe(sig);
    expect(primeiroFilhoElemento(doc.documentElement).localName).toBe('infDPS');
    expect(sig.getAttribute('xmlns')).toBe(NS_DSIG);

    const algoritmo = (nome) =>
      sig.getElementsByTagNameNS(NS_DSIG, nome)[0].getAttribute('Algorithm');
    expect(algoritmo('CanonicalizationMethod')).toBe(
      'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
    );
    expect(algoritmo('SignatureMethod')).toBe('http://www.w3.org/2001/04/xmldsig-more#rsa-sha256');
    expect(algoritmo('DigestMethod')).toBe('http://www.w3.org/2001/04/xmlenc#sha256');
    const transforms = Array.from(sig.getElementsByTagNameNS(NS_DSIG, 'Transform')).map((t) =>
      t.getAttribute('Algorithm'),
    );
    expect(transforms).toEqual([
      'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
      'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
    ]);
    expect(sig.getElementsByTagNameNS(NS_DSIG, 'Reference')[0].getAttribute('URI')).toBe(`#${id}`);
    const x509 = sig.getElementsByTagNameNS(NS_DSIG, 'X509Certificate');
    expect(x509).toHaveLength(1);
    expect(x509[0].textContent).toBe(certificado.certBase64);
    // A porta não acrescentou outro Id nem mexeu no conteúdo.
    expect(assinado).toContain('Tomador de Teste &amp; Filhos');
    expect(assinado.match(/ Id="/g)).toHaveLength(1);
  });

  it('controle negativo: um byte trocado no infDPS depois de assinar derruba a verificação', () => {
    const { xml } = conferirXml(dpsDeExemplo(), 'dps', { tpAmb: '2' });
    const assinado = assinarXml(xml, 'dps', certificado);
    const adulterado = assinado.replace('<vServ>100.00</vServ>', '<vServ>100.01</vServ>');
    expect(adulterado).not.toBe(assinado);
    expect(verificarAssinatura(adulterado, certificado.certPem)).toBe(false);
  });

  it('controle negativo: outro certificado não valida a assinatura da Latta', () => {
    const { xml } = conferirXml(dpsDeExemplo(), 'dps', { tpAmb: '2' });
    const assinado = assinarXml(xml, 'dps', certificado);
    const outro = abrirPfx(gerarCertificadoCliente({ ac }).pfx, cliente.senha);
    expect(verificarAssinatura(assinado, outro.certPem)).toBe(false);
  });

  it('assina o pedido de evento (infPedReg) com a assinatura no fim de pedRegEvento', () => {
    const { xml, id } = conferirXml(eventoDeExemplo(), 'evento', {
      tpAmb: '2',
      chaveDeAcesso: CHAVE_DE_ACESSO,
    });
    const assinado = assinarXml(xml, 'evento', certificado);
    expect(verificarAssinatura(assinado, certificado.certPem)).toBe(true);
    const { doc, sig } = assinaturaDe(assinado);
    expect(doc.documentElement.localName).toBe('pedRegEvento');
    expect(ultimoFilhoElemento(doc.documentElement)).toBe(sig);
    expect(sig.getElementsByTagNameNS(NS_DSIG, 'Reference')[0].getAttribute('URI')).toBe(`#${id}`);
  });

  it('XML sem declaração ganha a declaração UTF-8 (a Sefin recusa sem ela)', () => {
    const semDeclaracao = dpsDeExemplo().replace(/^<\?xml[^>]*>\n/, '');
    const { xml } = conferirXml(semDeclaracao, 'dps', { tpAmb: '2' });
    const assinado = assinarXml(xml, 'dps', certificado);
    expect(assinado.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(assinado.match(/<\?xml/g)).toHaveLength(1);
    expect(verificarAssinatura(assinado, certificado.certPem)).toBe(true);
  });
});

describe('conferência do XML antes de assinar', () => {
  const recusa = (fn, trecho) => {
    let erro;
    try {
      fn();
    } catch (e) {
      erro = e;
    }
    expect(erro && erro.code).toBe('XML_INVALIDO');
    if (trecho) expect(erro.message).toMatch(trecho);
  };

  it('recusa raiz errada (evento mandado para /dps e vice-versa)', () => {
    recusa(() => conferirXml(eventoDeExemplo(), 'dps', { tpAmb: '2' }), /raiz/);
    recusa(
      () => conferirXml(dpsDeExemplo(), 'evento', { tpAmb: '2', chaveDeAcesso: CHAVE_DE_ACESSO }),
      /raiz/,
    );
  });

  it('recusa tpAmb que não bate com o ambiente', () => {
    recusa(() => conferirXml(dpsDeExemplo({ tpAmb: '1' }), 'dps', { tpAmb: '2' }), /tpAmb/);
    recusa(() => conferirXml(dpsDeExemplo({ tpAmb: '2' }), 'dps', { tpAmb: '1' }), /tpAmb/);
  });

  it('recusa DOCTYPE, XML quebrado, vazio, já assinado e Id fora do padrão', () => {
    recusa(() =>
      conferirXml(`<!DOCTYPE x [<!ENTITY a "b">]>${dpsDeExemplo()}`, 'dps', { tpAmb: '2' }),
    );
    recusa(() =>
      conferirXml('<DPS xmlns="http://www.sped.fazenda.gov.br/nfse"><infDPS>', 'dps', {
        tpAmb: '2',
      }),
    );
    recusa(() => conferirXml('', 'dps', { tpAmb: '2' }));
    const assinado = assinarXml(
      conferirXml(dpsDeExemplo(), 'dps', { tpAmb: '2' }).xml,
      'dps',
      certificado,
    );
    recusa(() => conferirXml(assinado, 'dps', { tpAmb: '2' }), /assinatura/);
    recusa(() => conferirXml(dpsDeExemplo({ id: 'DPS123' }), 'dps', { tpAmb: '2' }), /Id/);
  });

  it('recusa namespace errado', () => {
    const outroNs = dpsDeExemplo().replace('http://www.sped.fazenda.gov.br/nfse', 'urn:outro');
    recusa(() => conferirXml(outroNs, 'dps', { tpAmb: '2' }), /raiz/);
  });

  it('evento: a chave do XML tem de ser a da URL', () => {
    const outraChave = '1'.repeat(50);
    recusa(
      () =>
        conferirXml(eventoDeExemplo({ chaveNoXml: outraChave }), 'evento', {
          tpAmb: '2',
          chaveDeAcesso: CHAVE_DE_ACESSO,
        }),
      /chave de acesso/,
    );
  });
});
