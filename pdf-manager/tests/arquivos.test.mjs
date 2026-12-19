import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  compararAlfabeticamente,
  listarArquivos,
  ordenarAlfabeticamente,
} from '../scripts/lib/arquivos.mjs';
import { pdfSimples } from './fixtures/pdf.mjs';
import { montarJpeg, montarPng } from './fixtures/sintetico.mjs';

function png(cor = 200) {
  return montarPng({
    largura: 2,
    altura: 2,
    bitDepth: 8,
    tipoCor: 2,
    linhas: [Buffer.from([cor, 0, 0, 0, cor, 0]), Buffer.from([0, 0, cor, cor, cor, cor])],
  });
}

test('ordem alfabética: caixa, acento, números naturais e empate determinístico', () => {
  const entrada = ['Parcela 10.png', 'banana.txt', 'Parcela 02.png', 'Bola.pdf', 'água.pdf', 'Parcela 01.png'];
  assert.deepEqual(ordenarAlfabeticamente(entrada), [
    'água.pdf',
    'banana.txt',
    'Bola.pdf',
    'Parcela 01.png',
    'Parcela 02.png',
    'Parcela 10.png',
  ]);
  assert.equal(entrada[0], 'Parcela 10.png', 'não altera a lista original');
  assert.ok(compararAlfabeticamente('A', 'a') < 0, 'empate de caixa desempata por code unit');
  assert.equal(compararAlfabeticamente('a', 'a'), 0);
});

test('listarArquivos: filtra pelo conteúdo, não pela extensão, e não entra em subpastas', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-manager-arquivos-'));
  try {
    await fs.writeFile(path.join(dir, 'Parcela 10.png'), png());
    await fs.writeFile(path.join(dir, 'Parcela 02.png'), png());
    await fs.writeFile(path.join(dir, 'Parcela 01.png'), png());
    await fs.writeFile(path.join(dir, 'foto.txt'), montarJpeg({ largura: 8, altura: 6 }));
    await fs.writeFile(path.join(dir, 'falsa.png'), 'não é imagem');
    await fs.writeFile(path.join(dir, 'boleto.pdf'), pdfSimples({ paginas: 1 }));
    await fs.writeFile(path.join(dir, 'falso.pdf'), 'não é pdf');
    await fs.writeFile(path.join(dir, 'nota.txt'), 'texto');
    await fs.mkdir(path.join(dir, 'subpasta'));
    await fs.writeFile(path.join(dir, 'subpasta', 'dentro.png'), png());

    const nomes = (lista) => lista.map((p) => path.basename(p));

    const todos = await listarArquivos(dir);
    assert.deepEqual(nomes(todos), [
      'boleto.pdf',
      'falsa.png',
      'falso.pdf',
      'foto.txt',
      'nota.txt',
      'Parcela 01.png',
      'Parcela 02.png',
      'Parcela 10.png',
    ]);
    assert.ok(todos.every((p) => path.isAbsolute(p)));

    const imagens = await listarArquivos(dir, { filtro: 'imagens' });
    assert.deepEqual(nomes(imagens), ['foto.txt', 'Parcela 01.png', 'Parcela 02.png', 'Parcela 10.png']);

    const pdfs = await listarArquivos(dir, { filtro: 'pdfs' });
    assert.deepEqual(nomes(pdfs), ['boleto.pdf']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('listarArquivos: pasta inexistente, arquivo no lugar da pasta e filtro inválido', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-manager-arquivos-'));
  try {
    await assert.rejects(
      listarArquivos(path.join(dir, 'nao-existe')),
      (e) => e.codigo === 'DIRETORIO_NAO_ENCONTRADO',
    );

    const arquivo = path.join(dir, 'a.txt');
    await fs.writeFile(arquivo, 'x');
    await assert.rejects(listarArquivos(arquivo), (e) => e.codigo === 'DIRETORIO_NAO_ENCONTRADO');

    await assert.rejects(listarArquivos(dir, { filtro: 'outro' }), (e) => e.codigo === 'USO');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
