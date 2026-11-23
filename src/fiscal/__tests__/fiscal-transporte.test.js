// Transporte mTLS da porta fiscal, contra um "governo" local (nada sai da máquina).
//
// O que se prova aqui:
// - a porta apresenta o certificado da Latta, inclusive quando o servidor só o
//   pede por renegociação TLS (como a Sefin faz), e manda o gzip+base64 certo;
// - controle: sem certificado, ou com um certificado de fora da AC, o servidor
//   recusa e a porta devolve TRANSPORTE (nunca uma "resposta do governo");
// - qualquer status HTTP do governo volta como { ok: true, http };
// - tempo esgotado e conexão derrubada voltam como TRANSPORTE.
import net from 'node:net';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirPfx } from '../certificado.js';
import { chamarGoverno, comprimir } from '../transporte.js';
import { gerarAc, gerarCertificadoCliente, subirGovernoFalso } from './ajudantes.js';

const TEMPOS_CURTOS = { conexaoMs: 2000, respostaMs: 3000 };

let ac;
let certificado;
let caExtra;

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  ac = gerarAc();
  const cliente = gerarCertificadoCliente({ ac });
  certificado = abrirPfx(cliente.pfx, cliente.senha);
  caExtra = [ac.certPem];
});

afterAll(() => vi.restoreAllMocks());

describe('mTLS com o governo', () => {
  it.each(['renegociacao', 'inicial'])(
    'apresenta o certificado da Latta (%s) e manda o gzip+base64 do XML',
    async (modo) => {
      const nfse = '<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS1"/></NFSe>';
      const gov = await subirGovernoFalso({
        ac,
        modo,
        responder: () => ({
          status: 201,
          json: { chaveAcesso: '1'.repeat(50), nfseXmlGZipB64: comprimir(nfse) },
        }),
      });
      try {
        const xml = '<?xml version="1.0" encoding="UTF-8"?><DPS>ação</DPS>';
        const resposta = await chamarGoverno({
          url: `${gov.url}/SefinNacional/nfse`,
          metodo: 'POST',
          corpoJson: { dpsXmlGZipB64: comprimir(xml) },
          credenciais: certificado,
          caExtra,
          tempos: TEMPOS_CURTOS,
        });
        expect(resposta.ok).toBe(true);
        expect(resposta.http).toBe(201);
        expect(resposta.xmlNfse).toBe(nfse);
        expect(resposta.corpo.chaveAcesso).toBe('1'.repeat(50));

        const [pedido] = gov.pedidos;
        expect(pedido.metodo).toBe('POST');
        expect(pedido.url).toBe('/SefinNacional/nfse');
        expect(pedido.autorizado).toBe(true);
        expect(pedido.certificadoDoCliente).toBe('LATTA TECNOLOGIA LTDA:12345678000190');
        expect(pedido.cabecalhos['content-type']).toBe('application/json');
        const corpo = JSON.parse(pedido.corpo);
        expect(Object.keys(corpo)).toEqual(['dpsXmlGZipB64']);
        expect(zlib.gunzipSync(Buffer.from(corpo.dpsXmlGZipB64, 'base64')).toString('utf8')).toBe(
          xml,
        );
      } finally {
        await gov.fechar();
      }
    },
  );

  it.each(['renegociacao', 'inicial'])(
    'controle (%s): sem certificado o servidor recusa e a porta diz TRANSPORTE',
    async (modo) => {
      const gov = await subirGovernoFalso({ ac, modo });
      try {
        const resposta = await chamarGoverno({
          url: `${gov.url}/SefinNacional/nfse/${'1'.repeat(50)}`,
          credenciais: null,
          caExtra,
          tempos: TEMPOS_CURTOS,
        });
        expect(resposta.ok).toBe(false);
        expect(resposta.code).toBe('TRANSPORTE');
        expect(gov.pedidos).toHaveLength(0);
      } finally {
        await gov.fechar();
      }
    },
  );

  it('controle: certificado de outra AC também é recusado', async () => {
    const intruso = abrirPfx(
      gerarCertificadoCliente({ ac: gerarAc('AC Intrusa') }).pfx,
      'senha-de-teste-123',
    );
    const gov = await subirGovernoFalso({ ac });
    try {
      const resposta = await chamarGoverno({
        url: `${gov.url}/x`,
        credenciais: intruso,
        caExtra,
        tempos: TEMPOS_CURTOS,
      });
      expect(resposta).toMatchObject({ ok: false, code: 'TRANSPORTE' });
      expect(gov.pedidos).toHaveLength(0);
    } finally {
      await gov.fechar();
    }
  });

  it('o servidor do governo tem de ser verificado: sem a AC dele, nada sai (TRANSPORTE)', async () => {
    const gov = await subirGovernoFalso({ ac });
    try {
      const resposta = await chamarGoverno({
        url: `${gov.url}/x`,
        credenciais: certificado,
        tempos: TEMPOS_CURTOS,
      });
      expect(resposta).toMatchObject({ ok: false, code: 'TRANSPORTE' });
      expect(gov.pedidos).toHaveLength(0);
    } finally {
      await gov.fechar();
    }
  });
});

describe('resposta do governo x falha de transporte', () => {
  it.each([400, 403, 404, 500, 503])(
    'HTTP %i do governo volta como { ok: true, http }',
    async (status) => {
      const erro = { erros: [{ Codigo: 'E0014', Descricao: 'DPS duplicada' }] };
      const gov = await subirGovernoFalso({ ac, responder: () => ({ status, json: erro }) });
      try {
        const resposta = await chamarGoverno({
          url: `${gov.url}/SefinNacional/nfse`,
          metodo: 'POST',
          corpoJson: { dpsXmlGZipB64: comprimir('<DPS/>') },
          credenciais: certificado,
          caExtra,
          tempos: TEMPOS_CURTOS,
        });
        expect(resposta).toEqual({ ok: true, http: status, corpo: erro });
      } finally {
        await gov.fechar();
      }
    },
  );

  it('página HTML de erro vira texto; PDF vira pdfBase64; evento vira xmlEvento', async () => {
    const pdf = Buffer.from('%PDF-1.4 conteudo');
    const evento = '<evento xmlns="http://www.sped.fazenda.gov.br/nfse"/>';
    const gov = await subirGovernoFalso({
      ac,
      responder: (p) => {
        if (p.url === '/html')
          return { status: 403, tipo: 'text/html', bytes: Buffer.from('<html>403</html>') };
        if (p.url === '/pdf') return { status: 200, tipo: 'application/pdf', bytes: pdf };
        return { status: 201, json: { eventoXmlGZipB64: comprimir(evento) } };
      },
    });
    const chamar = (caminho) =>
      chamarGoverno({
        url: `${gov.url}${caminho}`,
        credenciais: certificado,
        caExtra,
        tempos: TEMPOS_CURTOS,
      });
    try {
      expect(await chamar('/html')).toEqual({
        ok: true,
        http: 403,
        corpo: { texto: '<html>403</html>' },
      });
      expect(await chamar('/pdf')).toEqual({
        ok: true,
        http: 200,
        corpo: { pdfBase64: pdf.toString('base64') },
      });
      const ev = await chamar('/evento');
      expect(ev.xmlEvento).toBe(evento);
    } finally {
      await gov.fechar();
    }
  });

  it('governo que não responde: TRANSPORTE por tempo de resposta', async () => {
    const gov = await subirGovernoFalso({ ac, responder: () => null });
    try {
      const inicio = Date.now();
      const resposta = await chamarGoverno({
        url: `${gov.url}/SefinNacional/nfse`,
        metodo: 'POST',
        corpoJson: { dpsXmlGZipB64: comprimir('<DPS/>') },
        credenciais: certificado,
        caExtra,
        tempos: { conexaoMs: 2000, respostaMs: 400 },
      });
      expect(resposta).toMatchObject({ ok: false, code: 'TRANSPORTE', detalhe: 'TEMPO_RESPOSTA' });
      expect(Date.now() - inicio).toBeLessThan(2500);
      // Chegou ao governo, e mesmo assim é "não sabemos": é isso que obriga a consulta.
      expect(gov.pedidos).toHaveLength(1);
    } finally {
      await gov.fechar();
    }
  });

  it('conexão derrubada pelo governo (reset): TRANSPORTE', async () => {
    const gov = await subirGovernoFalso({
      ac,
      responder: (_p, req) => {
        req.socket.destroy();
        return null;
      },
    });
    try {
      const resposta = await chamarGoverno({
        url: `${gov.url}/SefinNacional/nfse`,
        metodo: 'POST',
        corpoJson: { dpsXmlGZipB64: comprimir('<DPS/>') },
        credenciais: certificado,
        caExtra,
        tempos: TEMPOS_CURTOS,
      });
      expect(resposta).toMatchObject({ ok: false, code: 'TRANSPORTE' });
    } finally {
      await gov.fechar();
    }
  });

  it('servidor que aceita TCP e nunca fala TLS: TRANSPORTE por tempo de conexão', async () => {
    const soquetes = [];
    const mudo = net.createServer((s) => soquetes.push(s));
    await new Promise((r) => {
      mudo.listen(0, '127.0.0.1', r);
    });
    try {
      const resposta = await chamarGoverno({
        url: `https://127.0.0.1:${mudo.address().port}/x`,
        credenciais: certificado,
        caExtra,
        tempos: { conexaoMs: 300, respostaMs: 5000 },
      });
      expect(resposta).toMatchObject({ ok: false, code: 'TRANSPORTE', detalhe: 'TEMPO_CONEXAO' });
    } finally {
      soquetes.forEach((s) => s.destroy());
      await new Promise((r) => {
        mudo.close(r);
      });
    }
  });

  it('porta fechada / nome que não existe: TRANSPORTE', async () => {
    const livre = net.createServer();
    await new Promise((r) => {
      livre.listen(0, '127.0.0.1', r);
    });
    const { port } = livre.address();
    await new Promise((r) => {
      livre.close(r);
    });
    const recusada = await chamarGoverno({
      url: `https://127.0.0.1:${port}/x`,
      credenciais: certificado,
      caExtra,
      tempos: TEMPOS_CURTOS,
    });
    expect(recusada).toMatchObject({ ok: false, code: 'TRANSPORTE', detalhe: 'ECONNREFUSED' });
    // .invalid é reservado (RFC 2606): nunca resolve, sem depender de rede de fora.
    const semDns = await chamarGoverno({
      url: 'https://porta-fiscal.invalid/x',
      credenciais: certificado,
      caExtra,
      tempos: TEMPOS_CURTOS,
    });
    expect(semDns).toMatchObject({ ok: false, code: 'TRANSPORTE' });
  });
});
