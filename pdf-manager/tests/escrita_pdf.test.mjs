import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';

import {
  EscritorPdf,
  bytes,
  formatarNumero,
  nome,
  pdfDeImagens,
  ref,
  serializar,
  stream,
  tagDe,
} from '../scripts/lib/escrita_pdf.mjs';
import { decodificarImagem } from '../scripts/lib/imagem.mjs';
import { lerPdf } from '../scripts/lib/leitura_pdf.mjs';
import { montarJpeg, montarPng } from './fixtures/sintetico.mjs';

function pngRgb() {
  const linhas = [Buffer.from([255, 0, 0, 0, 255, 0]), Buffer.from([0, 0, 255, 255, 255, 255])];
  return montarPng({ largura: 2, altura: 2, tipoCor: 2, linhas });
}

function entradasXref(buf) {
  const texto = buf.toString('latin1');
  const onde = texto.lastIndexOf('startxref');
  const inicio = Number(texto.slice(onde + 9).trim().split(/\s+/)[0]);
  assert.equal(texto.slice(inicio, inicio + 4), 'xref');
  const linhas = texto.slice(inicio).split('\n');
  const comeco = Number(linhas[1].split(' ')[1]);
  const entradas = {};
  for (let i = 0; i < comeco; i++) {
    const linha = linhas[2 + i];
    entradas[i] = { offset: Number(linha.slice(0, 10)), flag: linha[17] };
  }
  return entradas;
}

test('serializa valores PDF com escapes, hex e números sem expoente', () => {
  const dict = {
    tipo: 5,
    valor: nome('X'),
    b: bytes(Buffer.from([0, 1, 255])),
    r: ref(3, 0),
  };
  assert.equal(
    serializar(dict).toString('latin1'),
    '<< /tipo 5 /valor /X /b <0001ff> /r 3 0 R >>',
  );
  assert.equal(serializar(nome('A B#')).toString('latin1'), '/A#20B#23');
  assert.equal(serializar([1, true, null]).toString('latin1'), '[1 true null]');
  assert.equal(serializar(stream({ Filtro: nome('X') }, Buffer.from('abc'))).toString('latin1'), '<< /Filtro /X /Length 3 >>\nstream\nabc\nendstream');
  assert.ok(!formatarNumero(1e-7).includes('e'));
  assert.equal(formatarNumero(-0), '0');
  // A marca interna não vaza como chave do dicionário.
  assert.equal(tagDe(dict), undefined);
  assert.equal(tagDe(nome('X')), 'nome');
});

test('EscritorPdf e lerPdf fazem round-trip com xref válida', () => {
  const escritor = new EscritorPdf();
  const raiz = escritor.reservar();
  const paginas = escritor.reservar();
  const pagina = escritor.adicionar({
    Type: nome('Page'),
    Parent: paginas,
    MediaBox: [0, 0, 100, 50],
    Contents: escritor.adicionar(stream({}, Buffer.from('q Q'))),
  });
  escritor.definir(raiz.num, { Type: nome('Catalog'), Pages: paginas });
  escritor.definir(paginas.num, { Type: nome('Pages'), Kids: [pagina], Count: 1 });
  const pdf = escritor.finalizar({ raiz });

  const doc = lerPdf(pdf);
  assert.equal(doc.paginas.length, 1);
  assert.deepEqual(doc.paginas[0].dict.MediaBox, [0, 0, 100, 50]);
  const conteudo = doc.resolverValor(doc.paginas[0].dict.Contents);
  assert.equal(tagDe(conteudo), 'stream');
  assert.equal(conteudo.dados.toString('latin1'), 'q Q');

  const entradas = entradasXref(pdf);
  for (const [num, entrada] of Object.entries(entradas)) {
    if (entrada.flag === 'n') {
      assert.ok(pdf.subarray(entrada.offset).toString('latin1').startsWith(`${num} 0 obj`));
    }
  }
});

test('pdfDeImagens gera uma página por imagem, na ordem, com bytes fiéis', () => {
  const png = pngRgb();
  const jpeg = montarJpeg({ largura: 8, altura: 6, componentes: 3 });
  const imgPng = decodificarImagem(png);
  const imgJpeg = decodificarImagem(jpeg);

  const pdf = pdfDeImagens([imgPng, imgJpeg], { natural: false, dpi: 72, margemMm: 10 });
  const doc = lerPdf(pdf);
  assert.equal(doc.paginas.length, 2);

  // Paisagem: 2x2 é quadrada → retrato por regra (largura > altura é paisagem).
  assert.equal(doc.paginas[0].dict.MediaBox[2], 595.276);
  assert.equal(doc.paginas[0].dict.MediaBox[3], 841.89);

  const recursos0 = doc.resolverValor(doc.paginas[0].dict.Resources);
  const xobj0 = doc.resolverValor(recursos0.XObject.Im0);
  assert.equal(xobj0.dict.Filter.valor, 'FlateDecode');
  assert.equal(xobj0.dict.ColorSpace.valor, 'DeviceRGB');
  assert.deepEqual(zlib.inflateSync(xobj0.dados), imgPng.pixels);

  const recursos1 = doc.resolverValor(doc.paginas[1].dict.Resources);
  const xobj1 = doc.resolverValor(recursos1.XObject.Im0);
  assert.equal(xobj1.dict.Filter.valor, 'DCTDecode');
  assert.deepEqual(xobj1.dados, imgJpeg.dados);
  assert.equal(xobj1.dict.Width, 8);
  assert.equal(xobj1.dict.Height, 6);

  const conteudo = doc.resolverValor(doc.paginas[0].dict.Contents);
  assert.ok(conteudo.dados.toString('latin1').includes('/Im0 Do'));
});

test('PNG com alpha vira /SMask; sem alpha não vira', () => {
  const comAlpha = decodificarImagem(
    montarPng({ largura: 1, altura: 1, tipoCor: 6, linhas: [Buffer.from([1, 2, 3, 42])] }),
  );
  const doc = lerPdf(pdfDeImagens([comAlpha]));
  const recursos = doc.resolverValor(doc.paginas[0].dict.Resources);
  const xobj = doc.resolverValor(recursos.XObject.Im0);
  assert.equal(tagDe(xobj.dict.SMask), 'ref');
  const mascara = doc.resolverValor(xobj.dict.SMask);
  assert.equal(mascara.dict.ColorSpace.valor, 'DeviceGray');
  assert.deepEqual(zlib.inflateSync(mascara.dados), Buffer.from([42]));

  const semAlpha = decodificarImagem(pngRgb());
  const doc2 = lerPdf(pdfDeImagens([semAlpha]));
  const recursos2 = doc2.resolverValor(doc2.paginas[0].dict.Resources);
  const xobj2 = doc2.resolverValor(recursos2.XObject.Im0);
  assert.equal(xobj2.dict.SMask, undefined);
});

test('pdfDeImagens é determinístico e não grava nome de arquivo nem data', () => {
  const img = decodificarImagem(pngRgb());
  const a = pdfDeImagens([img], { natural: true, dpi: 72 });
  const b = pdfDeImagens([img], { natural: true, dpi: 72 });
  assert.deepEqual(a, b);
  const texto = a.toString('latin1');
  assert.ok(!texto.includes('2026'));
  assert.ok(!/[A-Za-z]:\\/.test(texto));
});

test('modo natural respeita dpi e o MediaBox é o da imagem', () => {
  const img = decodificarImagem(
    montarPng({ largura: 2, altura: 1, tipoCor: 2, linhas: [Buffer.from([1, 2, 3, 4, 5, 6])] }),
  );
  const doc = lerPdf(pdfDeImagens([img], { natural: true, dpi: 36 }));
  assert.deepEqual(doc.paginas[0].dict.MediaBox, [0, 0, 4, 2]);
});
