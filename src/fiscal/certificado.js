// Certificado e-CNPJ A1 da Latta (o que assina o XML e fecha o mTLS com o governo).
//
// Origem, nesta ordem: FISCAL_CERT_PFX_ARQUIVO (caminho do .pfx, permissão 600 no
// EC2) ou FISCAL_CERT_PFX_BASE64, sempre com FISCAL_CERT_SENHA.
//
// Por que node-forge e não `https.Agent({ pfx })` direto: muitos .pfx de AC
// brasileira ainda vêm cifrados com RC2/3DES, que o OpenSSL 3 do Node 20 recusa
// sem o provedor "legacy". O forge lê esses arquivos em JavaScript puro, e daí em
// diante a porta usa chave e certificado em PEM, que o Node aceita sempre.
import crypto from 'node:crypto';
import fs from 'node:fs';
import forge from 'node-forge';
import { avisoFiscal, logFiscal } from './log.js';

// OID ICP-Brasil do CNPJ da pessoa jurídica titular (DOC-ICP-04, item 7.1.2.3),
// gravado como otherName no subjectAltName do e-CNPJ.
const OID_CNPJ_ICP_BRASIL = '2.16.76.1.3.3';
const OID_SUBJECT_ALT_NAME = '2.5.29.17';
const MS_POR_DIA = 24 * 60 * 60 * 1000;

const somenteDigitos = (texto) => String(texto || '').replace(/\D/g, '');

// Lê o otherName ICP-Brasil do subjectAltName. O valor vem como [0] EXPLICIT com
// OCTET STRING (o mais comum) ou alguma string ASN.1; em todos os casos o que
// interessa são os 14 dígitos.
const cnpjDoSubjectAltName = (certificado) => {
  const extensao = certificado.extensions.find((e) => e.id === OID_SUBJECT_ALT_NAME);
  if (!extensao || typeof extensao.value !== 'string') return null;
  let nomes;
  try {
    nomes = forge.asn1.fromDer(extensao.value);
  } catch {
    return null;
  }
  const lista = Array.isArray(nomes.value) ? nomes.value : [];
  for (let i = 0; i < lista.length; i += 1) {
    const nome = lista[i];
    const ehOtherName =
      nome.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && nome.type === 0 && nome.constructed;
    if (ehOtherName && Array.isArray(nome.value) && nome.value.length >= 2) {
      const [oid, valorExplicito] = nome.value;
      if (
        oid.type === forge.asn1.Type.OID &&
        forge.asn1.derToOid(oid.value) === OID_CNPJ_ICP_BRASIL
      ) {
        const interno = Array.isArray(valorExplicito.value)
          ? valorExplicito.value[0]
          : valorExplicito;
        const digitos = somenteDigitos(typeof interno?.value === 'string' ? interno.value : '');
        if (digitos.length === 14) return digitos;
      }
    }
  }
  return null;
};

const nomeComum = (certificado) => {
  const campo = certificado.subject.getField('CN');
  return campo ? String(campo.value) : '';
};

// e-CNPJ ICP-Brasil: CN = "RAZAO SOCIAL:12345678000190".
export const lerIdentidade = (certificado) => {
  const cn = nomeComum(certificado);
  const doCn = /^(.*):(\d{14})$/.exec(cn);
  return {
    cnpj: cnpjDoSubjectAltName(certificado) || (doCn ? doCn[2] : null),
    titular: (doCn ? doCn[1] : cn).trim() || null,
  };
};

const mesmaChavePublica = (certificado, chavePrivada) =>
  certificado.publicKey &&
  chavePrivada &&
  certificado.publicKey.n &&
  certificado.publicKey.n.equals(chavePrivada.n);

const autoassinado = (certificado) => {
  try {
    return certificado.isIssuer(certificado);
  } catch {
    return false;
  }
};

// Abre o .pfx e devolve o que a porta usa. Lança se a senha estiver errada, se não
// houver chave privada ou se a chave não for RSA (a assinatura do governo é
// RSA-SHA256).
export const abrirPfx = (bufferPfx, senha) => {
  const asn1 = forge.asn1.fromDer(forge.util.createBuffer(bufferPfx.toString('binary')));
  const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, senha);

  const sacosDeChave = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
      forge.pki.oids.pkcs8ShroudedKeyBag
    ] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
  ];
  const chavePrivada = sacosDeChave.map((s) => s.key).find(Boolean);
  if (!chavePrivada || !chavePrivada.n) {
    throw new Error('o arquivo não tem chave privada RSA');
  }

  const certificados = (
    p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []
  )
    .map((s) => s.cert)
    .filter(Boolean);
  const folha = certificados.find((c) => mesmaChavePublica(c, chavePrivada));
  if (!folha) throw new Error('o arquivo não tem o certificado da chave privada');

  // Cadeia para o TLS: folha primeiro, depois as intermediárias. A raiz
  // autoassinada não precisa ir (o servidor já a tem) e só aumentaria o handshake.
  const intermediarias = certificados.filter((c) => c !== folha && !autoassinado(c));

  const chavePem = forge.pki.privateKeyToPem(chavePrivada);
  // Confere com o crypto do Node que a chave abre (e é RSA) antes de aceitar.
  const chaveNode = crypto.createPrivateKey(chavePem);
  if (chaveNode.asymmetricKeyType !== 'rsa') throw new Error('a chave não é RSA');

  const certPem = forge.pki.certificateToPem(folha);
  const identidade = lerIdentidade(folha);
  return {
    chavePem,
    certPem,
    cadeiaPem: [certPem, ...intermediarias.map((c) => forge.pki.certificateToPem(c))].join(''),
    // Corpo base64 do DER da folha, para o <X509Certificate> da assinatura.
    certBase64: forge.util.encode64(
      forge.asn1.toDer(forge.pki.certificateToAsn1(folha)).getBytes(),
    ),
    cnpj: identidade.cnpj,
    titular: identidade.titular,
    validoDesde: folha.validity.notBefore,
    validoAte: folha.validity.notAfter,
  };
};

export const diasParaVencer = (validoAte, agora = new Date()) =>
  Math.floor((validoAte.getTime() - agora.getTime()) / MS_POR_DIA);

// Fonte do certificado com releitura: a cada pedido olha o arquivo (stat é barato)
// e só reabre o .pfx quando data de modificação ou tamanho mudam. Assim trocar o
// certificado no EC2 não exige reiniciar o processo.
export const criarFonteDeCertificado = ({ env = process.env } = {}) => {
  let memoria = { assinatura: null, resultado: { estado: 'ausente' } };

  const assinaturaDaOrigem = () => {
    const arquivo = env.FISCAL_CERT_PFX_ARQUIVO;
    if (arquivo) {
      try {
        const info = fs.statSync(arquivo);
        return { tipo: 'arquivo', chave: `arquivo:${arquivo}:${info.mtimeMs}:${info.size}` };
      } catch {
        return { tipo: 'faltando', chave: `faltando:${arquivo}` };
      }
    }
    const base64 = env.FISCAL_CERT_PFX_BASE64;
    if (base64) {
      const resumo = crypto
        .createHash('sha256')
        .update(base64)
        .digest('hex');
      return { tipo: 'base64', chave: `base64:${resumo}` };
    }
    return { tipo: 'nenhum', chave: 'nenhum' };
  };

  const carregar = (origem) => {
    if (origem.tipo === 'nenhum') return { estado: 'ausente' };
    if (origem.tipo === 'faltando') {
      return {
        estado: 'ausente',
        problema: 'FISCAL_CERT_PFX_ARQUIVO aponta para um arquivo que não existe',
      };
    }
    try {
      const bytes =
        origem.tipo === 'arquivo'
          ? fs.readFileSync(env.FISCAL_CERT_PFX_ARQUIVO)
          : Buffer.from(env.FISCAL_CERT_PFX_BASE64, 'base64');
      const certificado = abrirPfx(bytes, env.FISCAL_CERT_SENHA ?? '');
      logFiscal('certificado carregado', { diasParaVencer: diasParaVencer(certificado.validoAte) });
      return { estado: 'ok', certificado };
    } catch {
      // A mensagem do forge não vai para o log nem para a resposta: ela não tem
      // segredo, mas também não ajuda mais do que a frase abaixo.
      avisoFiscal('certificado ilegivel', { erro: 'senha_ou_arquivo' });
      return {
        estado: 'invalido',
        problema: 'não foi possível abrir o certificado (senha errada ou arquivo que não é .pfx)',
      };
    }
  };

  return {
    obter() {
      const origem = assinaturaDaOrigem();
      if (origem.chave !== memoria.assinatura) {
        memoria = { assinatura: origem.chave, resultado: carregar(origem) };
      }
      return memoria.resultado;
    },
  };
};
