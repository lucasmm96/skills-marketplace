import assert from 'node:assert/strict';
import test from 'node:test';

import { ErroPdf, ErroUso } from '../scripts/lib/erros.mjs';
import {
  A4,
  analisarJpeg,
  decodificarImagem,
  decodificarJpeg,
  decodificarPng,
  dimensoesExibidas,
  geometriaDaPagina,
  identificar,
} from '../scripts/lib/imagem.mjs';
import { empacotarAmostras, montarJpeg, montarPng } from './fixtures/sintetico.mjs';

function erro(fn, codigo) {
  assert.throws(fn, (e) => e instanceof ErroPdf && e.codigo === codigo);
}

// ------------------------------------------------------------------- PNG

test('PNG RGB decodifica igual com os cinco filtros de linha', () => {
  const linhas = [Buffer.from([255, 0, 0, 0, 255, 0]), Buffer.from([0, 0, 255, 255, 255, 255])];
  const esperado = Buffer.from([...linhas[0], ...linhas[1]]);
  for (const filtros of [0, 1, 2, 3, 4, [0, 2], [4, 1], [3, 4]]) {
    const buf = montarPng({ largura: 2, altura: 2, bitDepth: 8, tipoCor: 2, linhas, filtros });
    const img = decodificarPng(buf);
    assert.equal(img.espaco, 'DeviceRGB');
    assert.deepEqual([img.largura, img.altura], [2, 2]);
    assert.deepEqual(img.pixels, esperado);
    assert.equal(img.alpha, null);
    assert.equal(img.formato, 'png');
    assert.equal(img.codificacao, 'FlateDecode');
  }
});

test('PNG com IDAT dividido em vários chunks decodifica igual', () => {
  const linhas = [Buffer.from([1, 2, 3, 4, 5, 6])];
  const buf = montarPng({ largura: 2, altura: 1, tipoCor: 2, linhas, dividirIdat: true });
  assert.deepEqual(decodificarPng(buf).pixels, linhas[0]);
});

test('PNG com paleta e tRNS vira RGB com alpha', () => {
  const buf = montarPng({
    largura: 2,
    altura: 1,
    bitDepth: 8,
    tipoCor: 3,
    linhas: [empacotarAmostras([0, 1], 8)],
    paleta: [
      [10, 20, 30],
      [40, 50, 60],
    ],
    trns: [255, 128],
  });
  const img = decodificarPng(buf);
  assert.equal(img.espaco, 'DeviceRGB');
  assert.deepEqual(img.pixels, Buffer.from([10, 20, 30, 40, 50, 60]));
  assert.deepEqual(img.alpha, Buffer.from([255, 128]));
});

test('PNG de paleta com 1 bit por pixel expande os índices', () => {
  const buf = montarPng({
    largura: 4,
    altura: 1,
    bitDepth: 1,
    tipoCor: 3,
    linhas: [empacotarAmostras([0, 1, 1, 0], 1)],
    paleta: [
      [1, 2, 3],
      [4, 5, 6],
    ],
  });
  const img = decodificarPng(buf);
  assert.deepEqual(img.pixels, Buffer.from([1, 2, 3, 4, 5, 6, 4, 5, 6, 1, 2, 3]));
  assert.equal(img.alpha, null);
});

test('PNG RGBA separa o alpha e o omite quando é todo opaco', () => {
  const comAlpha = montarPng({
    largura: 2,
    altura: 1,
    tipoCor: 6,
    linhas: [Buffer.from([1, 2, 3, 255, 4, 5, 6, 0])],
  });
  const img = decodificarPng(comAlpha);
  assert.deepEqual(img.pixels, Buffer.from([1, 2, 3, 4, 5, 6]));
  assert.deepEqual(img.alpha, Buffer.from([255, 0]));

  const opaco = montarPng({
    largura: 2,
    altura: 1,
    tipoCor: 6,
    linhas: [Buffer.from([1, 2, 3, 255, 4, 5, 6, 255])],
  });
  assert.equal(decodificarPng(opaco).alpha, null);
});

test('PNG cinza 1 bit, 16 bits e cinza com alpha', () => {
  const umBit = montarPng({
    largura: 4,
    altura: 1,
    bitDepth: 1,
    tipoCor: 0,
    linhas: [empacotarAmostras([0, 1, 0, 1], 1)],
  });
  const img1 = decodificarPng(umBit);
  assert.equal(img1.espaco, 'DeviceGray');
  assert.deepEqual(img1.pixels, Buffer.from([0, 255, 0, 255]));

  const dezesseis = montarPng({
    largura: 2,
    altura: 1,
    bitDepth: 16,
    tipoCor: 0,
    linhas: [empacotarAmostras([0x1234, 0xabcd], 16)],
  });
  assert.deepEqual(decodificarPng(dezesseis).pixels, Buffer.from([0x12, 0xab]));

  const cinzaAlpha = montarPng({
    largura: 2,
    altura: 1,
    tipoCor: 4,
    linhas: [Buffer.from([100, 255, 200, 7])],
  });
  const img4 = decodificarPng(cinzaAlpha);
  assert.deepEqual(img4.pixels, Buffer.from([100, 200]));
  assert.deepEqual(img4.alpha, Buffer.from([255, 7]));
});

test('PNG com transparência por cor (tRNS) no RGB e no cinza', () => {
  const rgb = montarPng({
    largura: 2,
    altura: 1,
    tipoCor: 2,
    linhas: [Buffer.from([255, 0, 0, 0, 255, 0])],
    trns: [0, 255, 0, 0, 0, 0],
  });
  const img = decodificarPng(rgb);
  assert.deepEqual(img.alpha, Buffer.from([0, 255]));

  const cinza = montarPng({
    largura: 2,
    altura: 1,
    tipoCor: 0,
    linhas: [Buffer.from([9, 10])],
    trns: [0, 9],
  });
  assert.deepEqual(decodificarPng(cinza).alpha, Buffer.from([0, 255]));
});

test('PNG inválido ou não suportado dá erro específico', () => {
  const linhas = [Buffer.from([1, 2, 3])];
  erro(
    () => decodificarPng(montarPng({ largura: 1, altura: 1, linhas, quebrarCrc: true })),
    'PNG_INVALIDO',
  );
  erro(
    () => decodificarPng(montarPng({ largura: 1, altura: 1, linhas, entrelacado: 1 })),
    'PNG_INTERLACADO_NAO_SUPORTADO',
  );
  erro(
    () => decodificarPng(montarPng({ largura: 1, altura: 1, linhas, tipoCor: 5 })),
    'PNG_COR_NAO_SUPORTADA',
  );
  erro(
    () => decodificarPng(montarPng({ largura: 1, altura: 1, linhas, bitDepth: 4, tipoCor: 2 })),
    'PNG_COR_NAO_SUPORTADA',
  );
  erro(
    () => decodificarPng(montarPng({ largura: 0, altura: 1, linhas: [] })),
    'IMAGEM_SEM_PIXELS',
  );
  const valido = montarPng({ largura: 1, altura: 1, linhas });
  erro(() => decodificarPng(valido.subarray(0, valido.length - 6)), 'PNG_INVALIDO');

  const paletteFora = montarPng({
    largura: 1,
    altura: 1,
    tipoCor: 3,
    linhas: [empacotarAmostras([2], 8)],
    paleta: [
      [0, 0, 0],
      [1, 1, 1],
    ],
  });
  erro(() => decodificarPng(paletteFora), 'PNG_INVALIDO');
});

// ------------------------------------------------------------------ JPEG

test('JPEG embute os bytes até o EOI e aceita gray, RGB e progressivo', () => {
  const rgb = montarJpeg({ largura: 8, altura: 6, componentes: 3 });
  const img = decodificarJpeg(rgb);
  assert.equal(img.espaco, 'DeviceRGB');
  assert.deepEqual([img.largura, img.altura], [8, 6]);
  assert.equal(img.codificacao, 'DCTDecode');
  assert.deepEqual(img.dados, rgb);

  const cinza = decodificarJpeg(montarJpeg({ componentes: 1 }));
  assert.equal(cinza.espaco, 'DeviceGray');

  const progressivo = montarJpeg({ frame: 0xc2 });
  assert.equal(decodificarJpeg(progressivo).largura, 8);
});

test('JPEG descarta bytes depois do EOI e lê a orientação EXIF 1..8', () => {
  const limpo = montarJpeg({});
  const comLixo = montarJpeg({ lixoDepois: [1, 2, 3, 4, 5] });
  assert.deepEqual(decodificarJpeg(comLixo).dados, limpo);

  for (let o = 1; o <= 8; o++) {
    assert.equal(analisarJpeg(montarJpeg({ orientacao: o })).orientacao, o);
  }
  assert.equal(analisarJpeg(montarJpeg({})).orientacao, 1);
});

test('JPEG recusa CMYK, 12 bits, frame sem perda e estrutura quebrada', () => {
  erro(() => decodificarJpeg(montarJpeg({ componentes: 4 })), 'JPEG_CMYK_NAO_SUPORTADO');
  erro(() => decodificarJpeg(montarJpeg({ precisao: 12 })), 'JPEG_NAO_SUPORTADO');
  erro(() => decodificarJpeg(montarJpeg({ frame: 0xc3 })), 'JPEG_NAO_SUPORTADO');
  erro(() => decodificarJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), 'JPEG_INVALIDO');
  erro(() => decodificarJpeg(montarJpeg({ eoi: false })), 'JPEG_INVALIDO');
  erro(() => decodificarJpeg(Buffer.from([0x00, 0x01, 0x02])), 'JPEG_INVALIDO');
});

test('identificar escolhe pelo conteúdo, não pela extensão', () => {
  assert.equal(identificar(montarJpeg({})), 'jpeg');
  assert.equal(identificar(montarPng({ largura: 1, altura: 1, linhas: [Buffer.from([1, 2, 3])] })), 'png');
  erro(() => identificar(Buffer.from('GIF89a')), 'FORMATO_NAO_SUPORTADO');
  const viaImagem = decodificarImagem(montarJpeg({}));
  assert.equal(viaImagem.formato, 'jpeg');
});

// --------------------------------------------------------------- geometria

test('dimensões exibidas trocam de lado nas orientações 5 a 8', () => {
  for (let o = 1; o <= 8; o++) {
    const dims = dimensoesExibidas({ largura: 100, altura: 50, orientacao: o });
    const esperado = o >= 5 ? { largura: 50, altura: 100 } : { largura: 100, altura: 50 };
    assert.deepEqual(dims, esperado);
  }
});

test('modo natural usa px * 72 / dpi e a página inteira', () => {
  const img = { largura: 100, altura: 50, orientacao: 1 };
  const g = geometriaDaPagina(img, { natural: true, dpi: 72 });
  assert.deepEqual([g.larguraPt, g.alturaPt], [100, 50]);
  assert.deepEqual(g.cm, [100, 0, 0, 50, 0, 0]);
  const g2 = geometriaDaPagina(img, { natural: true, dpi: 50 });
  assert.deepEqual([g2.larguraPt, g2.alturaPt], [144, 72]);
  assert.deepEqual(g2.cm, [144, 0, 0, 72, 0, 0]);
  assert.throws(() => geometriaDaPagina(img, { natural: true, dpi: 0 }), ErroUso);
});

test('A4 acompanha a orientação, encaixa com margem e centraliza', () => {
  const paisagem = geometriaDaPagina({ largura: 1000, altura: 500, orientacao: 1 }, { margemMm: 10 });
  assert.equal(paisagem.larguraPt, A4.altura);
  assert.equal(paisagem.alturaPt, A4.largura);
  const [a, b, c, d, e, f] = paisagem.cm;
  const larguraDesenho = Math.hypot(a, b);
  const alturaDesenho = Math.hypot(c, d);
  const margemPt = (10 * 72) / 25.4;
  assert.ok(larguraDesenho <= paisagem.larguraPt - 2 * margemPt + 0.01);
  assert.ok(alturaDesenho <= paisagem.alturaPt - 2 * margemPt + 0.01);
  assert.ok(Math.abs(larguraDesenho / alturaDesenho - 2) < 1e-3, 'mantém a proporção');
  assert.ok(Math.abs(e + larguraDesenho / 2 - paisagem.larguraPt / 2) < 0.01, 'centralizado em x');
  assert.ok(Math.abs(f + alturaDesenho / 2 - paisagem.alturaPt / 2) < 0.01, 'centralizado em y');

  const retrato = geometriaDaPagina({ largura: 500, altura: 1000, orientacao: 1 }, { margemMm: 10 });
  assert.equal(retrato.larguraPt, A4.largura);
  assert.equal(retrato.alturaPt, A4.altura);

  assert.throws(() => geometriaDaPagina({ largura: 10, altura: 10, orientacao: 1 }, { margemMm: 200 }), ErroUso);
  assert.throws(() => geometriaDaPagina({ largura: 10, altura: 10, orientacao: 1 }, { margemMm: -1 }), ErroUso);
});

test('cada orientação EXIF leva os cantos da imagem ao canto certo da página', () => {
  // Mapa canto armazenado → canto exibido (y para cima: BL=(0,0), BR=(W,0), TR=(W,H), TL=(0,H)).
  const MAPA = {
    1: { BL: 'BL', BR: 'BR', TR: 'TR', TL: 'TL' },
    2: { BL: 'BR', BR: 'BL', TR: 'TL', TL: 'TR' },
    3: { BL: 'TR', BR: 'TL', TR: 'BL', TL: 'BR' },
    4: { BL: 'TL', BR: 'TR', TR: 'BR', TL: 'BL' },
    5: { BL: 'TR', BR: 'BR', TR: 'BL', TL: 'TL' },
    6: { BL: 'TL', BR: 'BL', TR: 'BR', TL: 'TR' },
    7: { BL: 'BL', BR: 'TL', TR: 'TR', TL: 'BR' },
    8: { BL: 'BR', BR: 'TR', TR: 'TL', TL: 'BL' },
  };
  const CRU = { BL: [0, 0], BR: [1, 0], TR: [1, 1], TL: [0, 1] };

  for (let o = 1; o <= 8; o++) {
    const imagem = { largura: 100, altura: 50, orientacao: o };
    const g = geometriaDaPagina(imagem, { natural: true, dpi: 72 });
    const W = g.larguraPt;
    const H = g.alturaPt;
    const cantos = { BL: [0, 0], BR: [W, 0], TR: [W, H], TL: [0, H] };
    const [a, b, c, d, e, f] = g.cm;
    for (const [cantoCru, [u, v]] of Object.entries(CRU)) {
      const x = a * u + c * v + e;
      const y = b * u + d * v + f;
      const [ex, ey] = cantos[MAPA[o][cantoCru]];
      assert.ok(Math.abs(x - ex) < 1e-6 && Math.abs(y - ey) < 1e-6, `orientação ${o}, canto ${cantoCru}`);
    }
  }
});
