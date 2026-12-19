import assert from 'node:assert/strict';
import test from 'node:test';

import { ErroPdf, ErroUso } from '../scripts/lib/erros.mjs';
import { tagDe } from '../scripts/lib/escrita_pdf.mjs';
import { decodificarImagem } from '../scripts/lib/imagem.mjs';
import { lerPdf } from '../scripts/lib/leitura_pdf.mjs';
import { juntarPdfsEImagens, mesclarPdfs } from '../scripts/lib/mesclar.mjs';
import { pdfDeImagens } from '../scripts/lib/escrita_pdf.mjs';
import { montarJpeg, montarPng } from './fixtures/sintetico.mjs';
import {
  pdfClassico,
  pdfCriptografado,
  pdfSimples,
  pdfXrefStream,
} from './fixtures/pdf.mjs';

function conteudo(doc, i) {
  const stream = doc.resolverValor(doc.paginas[i].dict.Contents);
  return stream.dados.toString('latin1').trim();
}

function erro(fn, codigo) {
  assert.throws(fn, (e) => e instanceof ErroPdf && e.codigo === codigo);
}

test('mescla na ordem dos argumentos e mantém objetos de documentos diferentes separados', () => {
  const a = pdfSimples({ paginas: 2 });
  const b = pdfSimples({ paginas: 1 });
  const { pdf, paginasPorArquivo, total } = mesclarPdfs([a, b], { nomes: ['a.pdf', 'b.pdf'] });
  assert.equal(total, 3);
  assert.deepEqual(paginasPorArquivo, [2, 1]);

  const doc = lerPdf(pdf);
  assert.equal(doc.paginas.length, 3);
  assert.equal(conteudo(doc, 0), 'BT /F1 12 Tf (pagina 1) Tj ET');
  assert.equal(conteudo(doc, 1), 'BT /F1 12 Tf (pagina 2) Tj ET');
  assert.equal(conteudo(doc, 2), 'BT /F1 12 Tf (pagina 1) Tj ET');
  assert.notEqual(doc.paginas[0].dict.Contents.num, doc.paginas[2].dict.Contents.num);
  for (const pagina of doc.paginas) assert.deepEqual(pagina.dict.MediaBox, [0, 0, 612, 792]);
});

test('mesclar o mesmo arquivo duas vezes duplica páginas com objetos distintos', () => {
  const a = pdfSimples({ paginas: 2 });
  const { pdf } = mesclarPdfs([a, a]);
  const doc = lerPdf(pdf);
  assert.equal(doc.paginas.length, 4);
  assert.deepEqual(
    [0, 1, 2, 3].map((i) => conteudo(doc, i)),
    [1, 2, 1, 2].map((n) => `BT /F1 12 Tf (pagina ${n}) Tj ET`),
  );
  assert.notEqual(doc.paginas[0].ref.num, doc.paginas[2].ref.num);
  assert.notEqual(doc.paginas[0].dict.Contents.num, doc.paginas[2].dict.Contents.num);
});

test('stream com "endstream" falso, filtro desconhecido e bytes binários é copiado intacto', () => {
  const dados = Buffer.concat([
    Buffer.from('q endstream endobj % xref 0 0 BT ', 'latin1'),
    Buffer.from([0x00, 0xff, 0x80, 0x0d, 0x0a]),
  ]);
  const pdf = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 20 20] /Contents 4 0 R >>' },
      {
        num: 4,
        corpo: Buffer.concat([
          Buffer.from(`<< /Length ${dados.length} /Filter /JPXDecode >>\nstream\n`, 'latin1'),
          dados,
          Buffer.from('\nendstream', 'latin1'),
        ]),
      },
    ],
  });
  const { pdf: saida } = mesclarPdfs([pdf]);
  const doc = lerPdf(saida);
  const stream = doc.resolverValor(doc.paginas[0].dict.Contents);
  assert.deepEqual(stream.dados, dados);
  assert.equal(stream.dict.Filter.valor, 'JPXDecode');
});

test('materializa atributos herdados e preserva recursos compartilhados dentro do mesmo documento', () => {
  const pdf = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      {
        num: 2,
        corpo: '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 /MediaBox [0 0 300 400] /Resources 5 0 R >>',
      },
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>' },
      { num: 4, corpo: '<< /Length 1 >>\nstream\nA\nendstream' },
      { num: 5, corpo: '<< /Font << /F1 7 0 R >> >>' },
      { num: 6, corpo: '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /MediaBox [0 0 50 60] >>' },
      { num: 7, corpo: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
    ],
  });
  const { pdf: saida } = mesclarPdfs([pdf]);
  const doc = lerPdf(saida);
  assert.deepEqual(doc.paginas[0].dict.MediaBox, [0, 0, 300, 400]);
  assert.deepEqual(doc.paginas[1].dict.MediaBox, [0, 0, 50, 60]);
  const r0 = doc.paginas[0].dict.Resources;
  const r1 = doc.paginas[1].dict.Resources;
  assert.equal(tagDe(r0), 'ref');
  assert.equal(r0.num, r1.num);
  assert.equal(doc.resolverValor(doc.resolverValor(r0).Font.F1).BaseFont.valor, 'Helvetica');
});

test('anotações: mantém visuais sem ação, remove widgets/anexos/popups e não deixa referência pendurada', () => {
  const pdf = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      {
        num: 3,
        corpo:
          '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R ' +
          '/Annots [5 0 R 6 0 R 7 0 R 8 0 R 9 0 R] /StructParents 0 /AA << /O 10 0 R >> /Metadata 13 0 R >>',
      },
      { num: 4, corpo: '<< /Length 1 >>\nstream\nA\nendstream' },
      {
        num: 5,
        corpo:
          '<< /Type /Annot /Subtype /Text /Rect [0 0 10 10] /Contents (nota) /P 3 0 R ' +
          '/A 10 0 R /Dest [3 0 R /Fit] /Popup 8 0 R /IRT 8 0 R /AP 11 0 R /Parent 12 0 R >>',
      },
      { num: 6, corpo: '<< /Type /Annot /Subtype /Widget /Rect [0 0 10 10] >>' },
      { num: 7, corpo: '<< /Type /Annot /Subtype /FileAttachment /Rect [0 0 10 10] >>' },
      { num: 8, corpo: '<< /Type /Annot /Subtype /Popup /Rect [0 0 10 10] >>' },
      { num: 9, corpo: '<< /Type /Annot /Subtype /Link /Rect [0 0 5 5] /A 10 0 R /Dest [3 0 R /Fit] >>' },
      { num: 10, corpo: '<< /S /URI /URI (https://example.com) >>' },
      { num: 11, corpo: '<< /Length 3 /Subtype /Form /BBox [0 0 10 10] >>\nstream\nabc\nendstream' },
      { num: 12, corpo: '<< /T (campo) >>' },
      { num: 13, corpo: '<< /Length 2 >>\nstream\n<x\nendstream' },
    ],
  });
  const { pdf: saida } = mesclarPdfs([pdf]);
  const doc = lerPdf(saida);
  const pagina = doc.paginas[0];
  assert.equal(pagina.dict.StructParents, undefined);
  assert.equal(pagina.dict.AA, undefined);
  assert.equal(pagina.dict.Metadata, undefined);

  const anots = pagina.dict.Annots;
  assert.equal(anots.length, 2);
  const texto = doc.resolverValor(anots[0]);
  assert.equal(texto.Subtype.valor, 'Text');
  assert.equal(texto.Contents.valor.toString('latin1'), 'nota');
  for (const chave of ['A', 'Dest', 'Popup', 'IRT', 'Parent']) assert.equal(texto[chave], undefined);
  assert.equal(texto.P.num, pagina.ref.num);
  assert.deepEqual(doc.resolverValor(texto.AP).dados, Buffer.from('abc'));

  const link = doc.resolverValor(anots[1]);
  assert.equal(link.Subtype.valor, 'Link');
  assert.equal(link.A, undefined);
  assert.equal(link.Dest, undefined);

  const bruto = saida.toString('latin1');
  for (const proibido of ['Widget', 'FileAttachment', 'Popup', 'URI', 'campo']) {
    assert.ok(!bruto.includes(proibido), `saída não deveria conter ${proibido}`);
  }
});

test('anotações em array indireto também são filtradas', () => {
  const pdf = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Annots 5 0 R >>' },
      { num: 4, corpo: '<< /Type /Annot /Subtype /Square /Rect [0 0 5 5] >>' },
      { num: 5, corpo: '[4 0 R 6 0 R]' },
      { num: 6, corpo: '<< /Type /Annot /Subtype /Widget /Rect [0 0 5 5] >>' },
    ],
  });
  const doc = lerPdf(mesclarPdfs([pdf]).pdf);
  assert.equal(doc.paginas[0].dict.Annots.length, 1);
  assert.equal(doc.resolverValor(doc.paginas[0].dict.Annots[0]).Subtype.valor, 'Square');
});

test('PDF com xref stream e object streams mescla para xref clássica e é determinístico', () => {
  const comObjetosComprimidos = pdfXrefStream({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 90 90] >>' },
      { num: 5, corpo: '<< /Length 2 >>\nstream\num\nendstream' },
      { num: 6, corpo: '<< /Length 4 >>\nstream\ndois\nendstream' },
    ],
    comprimidos: [
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>' },
      { num: 4, corpo: '<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>' },
    ],
  });
  const a = mesclarPdfs([comObjetosComprimidos, pdfSimples()], { nomes: ['x.pdf', 'y.pdf'] });
  const b = mesclarPdfs([comObjetosComprimidos, pdfSimples()], { nomes: ['x.pdf', 'y.pdf'] });
  assert.deepEqual(a.pdf, b.pdf);
  assert.equal(a.total, 3);
  const doc = lerPdf(a.pdf);
  assert.equal(conteudo(doc, 0), 'um');
  assert.equal(conteudo(doc, 1), 'dois');
  const bruto = a.pdf.toString('latin1');
  assert.ok(bruto.startsWith('%PDF-1.7'));
  assert.ok(!bruto.includes('/Type /XRef'));
  assert.ok(!bruto.includes('x.pdf') && !bruto.includes('y.pdf'));
});

test('entradas criptografadas, corrompidas ou com referência pendente são recusadas com o nome do arquivo', () => {
  erro(() => mesclarPdfs([pdfCriptografado()], { nomes: ['segredo.pdf'] }), 'PDF_CRIPTOGRAFADO');
  assert.throws(
    () => mesclarPdfs([pdfCriptografado()], { nomes: ['segredo.pdf'] }),
    (e) => e.message.startsWith('segredo.pdf:'),
  );
  erro(() => mesclarPdfs([Buffer.from('%PDF-1.4 lixo')], { nomes: ['quebrado.pdf'] }), 'PDF_INVALIDO');

  const pendurada = pdfClassico({
    objetos: [
      { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] /Contents 99 0 R >>' },
    ],
  });
  assert.throws(
    () => mesclarPdfs([pendurada], { nomes: ['ref.pdf'] }),
    (e) => e instanceof ErroPdf && e.codigo === 'PDF_INVALIDO' && e.message.startsWith('ref.pdf:'),
  );

  assert.throws(() => mesclarPdfs([]), ErroUso);
});

// ------------------------------------------------------------- PDFs + imagens

const pngComAlpha = () =>
  montarPng({
    largura: 2,
    altura: 2,
    bitDepth: 8,
    tipoCor: 6,
    linhas: [Buffer.from([200, 0, 0, 128, 0, 200, 0, 255]), Buffer.from([0, 0, 200, 0, 200, 200, 200, 200])],
  });

/** O que define uma página de imagem: caixa, conteúdo, XObject e máscara (sem números de objeto). */
function assinaturaDaPaginaDeImagem(doc, i) {
  const pagina = doc.paginas[i].dict;
  const conteudo = doc.resolverValor(pagina.Contents);
  const imagem = doc.resolverValor(doc.resolverValor(pagina.Resources).XObject.Im0);
  const { SMask, Length, ...dictImagem } = imagem.dict;
  const mascara = SMask ? doc.resolverValor(SMask) : null;
  return {
    mediaBox: pagina.MediaBox,
    conteudo: conteudo.dados,
    imagem: { dict: dictImagem, dados: imagem.dados },
    mascara: mascara ? { dict: { ...mascara.dict, Length: undefined }, dados: mascara.dados } : null,
  };
}

test('juntarPdfsEImagens: imagens viram páginas iguais às do comando imagem, na ordem recebida', () => {
  const pdf = pdfSimples({ paginas: 2 });
  const jpeg = montarJpeg({ largura: 8, altura: 6, orientacao: 6 });
  const png = pngComAlpha();
  const resultado = juntarPdfsEImagens([pdf, jpeg, png], { nomes: ['a.pdf', 'b.jpg', 'c.png'] });
  assert.equal(resultado.total, 4);
  assert.deepEqual(resultado.paginasPorArquivo, [2, 1, 1]);
  assert.deepEqual(resultado.itens.map((item) => item.tipo), ['pdf', 'imagem', 'imagem']);
  assert.deepEqual(resultado.itens.map((item) => item.paginas), [2, 1, 1]);
  assert.equal(resultado.itens[1].imagem.orientacao, 6, 'EXIF é preservado na geometria');

  const doc = lerPdf(resultado.pdf);
  assert.equal(conteudo(doc, 0), 'BT /F1 12 Tf (pagina 1) Tj ET');
  assert.equal(conteudo(doc, 1), 'BT /F1 12 Tf (pagina 2) Tj ET');

  // A página nascida de uma imagem é a mesma que o comando `imagem` criaria.
  const opcoes = { natural: false, dpi: 72, margemMm: 10 };
  const soJpeg = lerPdf(pdfDeImagens([decodificarImagem(jpeg)], opcoes));
  const soPng = lerPdf(pdfDeImagens([decodificarImagem(png)], opcoes));
  assert.deepEqual(assinaturaDaPaginaDeImagem(doc, 2), assinaturaDaPaginaDeImagem(soJpeg, 0));
  assert.deepEqual(assinaturaDaPaginaDeImagem(doc, 3), assinaturaDaPaginaDeImagem(soPng, 0));
  assert.ok(assinaturaDaPaginaDeImagem(doc, 3).mascara, 'alpha do PNG vira /SMask');
  // Orientação 6 troca os lados: 8×6 é exibida como 6×8, logo página retrato.
  assert.deepEqual(doc.paginas[2].dict.MediaBox, [0, 0, 595.276, 841.89]);

  // Opções de página valem para as imagens e não mexem nas páginas dos PDFs.
  const natural = lerPdf(juntarPdfsEImagens([pdf, jpeg], { imagens: { natural: true, dpi: 72 } }).pdf);
  assert.deepEqual(natural.paginas[2].dict.MediaBox, [0, 0, 6, 8]);
  assert.deepEqual(natural.paginas[0].dict.MediaBox, [0, 0, 612, 792]);

  assert.deepEqual(juntarPdfsEImagens([pdf, jpeg, png]).pdf, resultado.pdf, 'determinístico');
  const bruto = resultado.pdf.toString('latin1');
  for (const nome of ['a.pdf', 'b.jpg', 'c.png']) {
    assert.ok(!bruto.includes(nome), `nome do arquivo não entra no PDF: ${nome}`);
  }
});

test('juntarPdfsEImagens: sem assinatura de imagem é PDF como antes; imagem inválida leva o nome', () => {
  const pdf = pdfSimples();
  // Contrato antigo preservado para entradas que não são imagem.
  erro(
    () => juntarPdfsEImagens([pdf, Buffer.from('não é nada')], { nomes: ['a.pdf', 'lixo.txt'] }),
    'PDF_INVALIDO',
  );
  erro(() => juntarPdfsEImagens([pdfCriptografado()], { nomes: ['segredo.pdf'] }), 'PDF_CRIPTOGRAFADO');
  assert.throws(
    () => juntarPdfsEImagens([pdf, Buffer.from('%PDF-1.4 quebrado')], { nomes: ['a.pdf', 'quebrado.pdf'] }),
    (e) => e instanceof ErroPdf && e.message.startsWith('quebrado.pdf:'),
  );

  // Assinatura de imagem com conteúdo inválido: erro da imagem, com o nome do arquivo.
  const linhas = [Buffer.from([1, 2, 3, 4, 5, 6]), Buffer.from([7, 8, 9, 10, 11, 12])];
  const crcQuebrado = montarPng({ largura: 2, altura: 2, bitDepth: 8, tipoCor: 2, linhas, quebrarCrc: true });
  assert.throws(
    () => juntarPdfsEImagens([pdf, crcQuebrado], { nomes: ['a.pdf', 'quebrada.png'] }),
    (e) => e instanceof ErroPdf && e.codigo === 'PNG_INVALIDO' && e.message.startsWith('quebrada.png:'),
  );
  const entrelacado = montarPng({ largura: 2, altura: 2, bitDepth: 8, tipoCor: 2, linhas, entrelacado: 1 });
  erro(() => juntarPdfsEImagens([pdf, entrelacado], { nomes: ['a.pdf', 'adam7.png'] }), 'PNG_INTERLACADO_NAO_SUPORTADO');

  assert.throws(() => juntarPdfsEImagens([]), ErroUso);
});
