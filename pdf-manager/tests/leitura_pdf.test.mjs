import assert from 'node:assert/strict';
import test from 'node:test';

import { ErroPdf } from '../scripts/lib/erros.mjs';
import { tagDe } from '../scripts/lib/escrita_pdf.mjs';
import { lerPdf, lerValor } from '../scripts/lib/leitura_pdf.mjs';
import {
  pdfClassico,
  pdfCriptografado,
  pdfIncremental,
  pdfSimples,
  pdfXrefStream,
} from './fixtures/pdf.mjs';

function erro(fn, codigo) {
  assert.throws(fn, (e) => e instanceof ErroPdf && e.codigo === codigo);
}

function textoDe(doc, pagina, chave = 'Contents') {
  const stream = doc.resolverValor(pagina.dict[chave]);
  return stream.dados.toString('latin1');
}

test('lerValor lê a sintaxe PDF: strings, hex, nomes, arrays, refs e comentários', () => {
  const fonte =
    '<< /A (x\\(y\\)z\\n\\101) /B <4 1 4 2> /C [1 2 0 R /N#20ame true false null] ' +
    '/D 1.5 %comment\n /E -3 /F [1 2 3] >>';
  const { valor, pos } = lerValor(Buffer.from(fonte, 'latin1'), 0);
  assert.equal(pos, Buffer.byteLength(fonte));
  assert.equal(valor.A.valor.toString('latin1'), 'x(y)z\nA');
  assert.equal(valor.B.valor.toString('hex'), '4142');
  assert.equal(valor.C[0], 1);
  assert.equal(tagDe(valor.C[1]), 'ref');
  assert.equal(valor.C[1].num, 2);
  assert.equal(valor.C[1].gen, 0);
  assert.equal(valor.C[2].valor, 'N ame');
  assert.equal(valor.C[3], true);
  assert.equal(valor.C[4], false);
  assert.equal(valor.C[5], null);
  assert.equal(valor.D, 1.5);
  assert.equal(valor.E, -3);
  assert.deepEqual(valor.F, [1, 2, 3]);

  const continuacao = lerValor(Buffer.from('(a\\\nb)', 'latin1'), 0);
  assert.equal(continuacao.valor.valor.toString('latin1'), 'ab');
  assert.deepEqual(lerValor(Buffer.from('[1 2 3]', 'latin1'), 0).valor, [1, 2, 3]);
});

test('PDF clássico: herança de atributos e stream com /Length indireto e bytes binários', () => {
  const conteudo = Buffer.concat([
    Buffer.from('q BT (endstream endobj % xref 0 0) Tj ET Q\n', 'latin1'),
    Buffer.from([0x00, 0xff, 0x80, 0x0a]),
  ]);
  const objetos = [
    { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
    {
      num: 2,
      corpo:
        '<< /Type /Pages /Kids [3 0 R] /MediaBox [0 0 300 400] ' +
        '/Resources << /Font << /F1 7 0 R >> >> >>',
    },
    { num: 3, corpo: '<< /Type /Pages /Parent 2 0 R /Kids [4 0 R] /CropBox [0 0 200 200] /Rotate 90 >>' },
    { num: 4, corpo: '<< /Type /Page /Parent 3 0 R /Contents 5 0 R >>' },
    {
      num: 5,
      corpo: Buffer.concat([
        Buffer.from(`<< /Length 6 0 R >>\nstream\n`, 'latin1'),
        conteudo,
        Buffer.from('\nendstream', 'latin1'),
      ]),
    },
    { num: 6, corpo: String(conteudo.length) },
    { num: 7, corpo: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
  ];
  const doc = lerPdf(pdfClassico({ objetos }));
  assert.equal(doc.paginas.length, 1);
  const dict = doc.paginas[0].dict;
  assert.deepEqual(dict.MediaBox, [0, 0, 300, 400]);
  assert.deepEqual(dict.CropBox, [0, 0, 200, 200]);
  assert.equal(dict.Rotate, 90);
  const recursos = doc.resolverValor(dict.Resources);
  assert.equal(tagDe(doc.resolverValor(recursos.Font.F1)), undefined);
  assert.equal(doc.resolverValor(recursos.Font.F1).BaseFont.valor, 'Helvetica');
  assert.deepEqual(doc.resolverValor(dict.Contents).dados, conteudo);
});

test('xref stream com object streams, /Index em partes e preditores 12 e 15', () => {
  const objetos = [
    { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 100 100] >>' },
    { num: 5, corpo: '<< /Length 5 >>\nstream\nalpha\nendstream' },
    { num: 12, corpo: '<< /Length 4 >>\nstream\nbeta\nendstream' },
  ];
  const comprimidos = [
    { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>' },
    { num: 4, corpo: '<< /Type /Page /Parent 2 0 R /Contents 12 0 R >>' },
  ];
  for (const preditor of [12, 15, null]) {
    for (const indexEmPartes of [false, true]) {
      const doc = lerPdf(
        pdfXrefStream({ objetos, comprimidos, preditor, indexEmPartes }),
      );
      assert.equal(doc.paginas.length, 2);
      assert.equal(doc.paginas[0].dict.MediaBox[2], 100);
      assert.equal(textoDe(doc, doc.paginas[0]).trim(), 'alpha');
      assert.equal(textoDe(doc, doc.paginas[1]).trim(), 'beta');
      assert.equal(doc.versao, '1.5');
    }
  }
});

test('xref stream com W[0] = 0 usa tipo 1 por padrão', () => {
  const objetos = [
    { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 50 60] >>' },
  ];
  const doc = lerPdf(pdfXrefStream({ objetos, width: [0, 4, 2], preditor: null }));
  assert.equal(doc.paginas.length, 1);
  assert.deepEqual(doc.paginas[0].dict.MediaBox, [0, 0, 50, 60]);
});

test('xref stream com tipo de entrada desconhecido é recusado', () => {
  const objetos = [
    { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 50 60] >>' },
  ];
  const buf = pdfXrefStream({
    objetos,
    preditor: null,
    entradasInvalidas: [{ num: 4, campos: [9, 0, 0] }],
  });
  erro(() => lerPdf(buf), 'PDF_INVALIDO');
});

test('atualização incremental: /Prev, novo conteúdo e tombstone de objeto livre', () => {
  const base = pdfSimples({ paginas: 1 });
  const semAtualizacao = lerPdf(base);
  assert.ok(textoDe(semAtualizacao, semAtualizacao.paginas[0]).includes('pagina 1'));

  const atualizado = pdfIncremental(base, {
    objetos: [{ num: 4, corpo: '<< /Length 8 >>\nstream\npagina 2\nendstream' }],
  });
  const doc = lerPdf(atualizado);
  assert.ok(textoDe(doc, doc.paginas[0]).includes('pagina 2'));

  const comExtra = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] >>' },
      { num: 5, corpo: '(objeto antigo)' },
    ],
  });
  assert.equal(lerPdf(comExtra).obterPorNumero(5).valor.toString('latin1'), 'objeto antigo');
  const apagado = pdfIncremental(comExtra, { livres: [5] });
  const docApagado = lerPdf(apagado);
  assert.throws(() => docApagado.obterPorNumero(5), (e) => e instanceof ErroPdf && e.codigo === 'PDF_INVALIDO');
});

test('criptografia é recusada em qualquer revisão, mesmo com senha vazia', () => {
  erro(() => lerPdf(pdfCriptografado()), 'PDF_CRIPTOGRAFADO');

  const baseCriptografada = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] >>' },
      { num: 5, corpo: '<< /Filter /Standard /V 1 /R 2 >>' },
    ],
    trailerExtra: '/Encrypt 5 0 R',
  });
  const atualizado = pdfIncremental(baseCriptografada, {
    objetos: [{ num: 6, corpo: '<< /Length 1 >>\nstream\nx\nendstream' }],
  });
  erro(() => lerPdf(atualizado), 'PDF_CRIPTOGRAFADO');
});

test('streams com filtros desconhecidos passam; object streams com filtro desconhecido não', () => {
  const comJpx = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] /Contents 4 0 R >>' },
      { num: 4, corpo: '<< /Length 3 /Filter /JPXDecode >>\nstream\nabc\nendstream' },
    ],
  });
  const doc = lerPdf(comJpx);
  assert.equal(doc.resolverValor(doc.paginas[0].dict.Contents).dados.toString('latin1'), 'abc');

  const comStmRuim = pdfXrefStream({
    objetos: [{ num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' }],
    comprimidos: [{ num: 2, corpo: '<< /Type /Pages /Kids [] /Count 0 >>' }],
    filtroObjStm: 'LZWDecode',
    preditor: null,
  });
  erro(() => lerPdf(comStmRuim), 'PDF_FILTRO_NAO_SUPORTADO');
});

test('estrutura inválida dá erro específico', () => {
  const objetos = [
    { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] >>' },
  ];
  erro(() => lerPdf(pdfClassico({ objetos, deslocarOffsets: 1 })), 'PDF_INVALIDO');
  erro(() => lerPdf(Buffer.from('%PDF-1.4\nsem xref\n')), 'PDF_INVALIDO');
  erro(() => lerPdf(Buffer.from('isto não é um pdf')), 'PDF_INVALIDO');

  const vazio = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [] /Count 0 >>' },
    ],
  });
  erro(() => lerPdf(vazio), 'PDF_SEM_PAGINAS');

  const semMediaBox = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R >>' },
    ],
  });
  erro(() => lerPdf(semMediaBox), 'PDF_INVALIDO');

  const ciclo = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [2 0 R] /Count 1 >>' },
    ],
  });
  erro(() => lerPdf(ciclo), 'PDF_INVALIDO');

  const comprimentoCircular = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] /Contents 4 0 R >>' },
      { num: 4, corpo: '<< /Length 5 0 R >>\nstream\nabc\nendstream' },
      { num: 5, corpo: '<< /Length 5 0 R >>\nstream\nabc\nendstream' },
    ],
  });
  const docCircular = lerPdf(comprimentoCircular);
  assert.throws(
    () => docCircular.resolverValor(docCircular.paginas[0].dict.Contents),
    (e) => e instanceof ErroPdf && e.codigo === 'PDF_INVALIDO',
  );

  const refQuebrada = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] /Contents 99 0 R >>' },
    ],
  });
  const doc = lerPdf(refQuebrada);
  assert.throws(() => doc.resolverValor(doc.paginas[0].dict.Contents), ErroPdf);
});
