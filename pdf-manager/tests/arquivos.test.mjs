import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  classificarConteudo,
  compararAlfabeticamente,
  inspecionarPasta,
  listarArquivos,
  ordenarAlfabeticamente,
} from '../scripts/lib/arquivos.mjs';
import { temCabecalhoPdf } from '../scripts/lib/leitura_pdf.mjs';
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

test('ordem alfabética: mesmo nome-base é desempatado pelo nome do arquivo original', () => {
  // A chave é o nome completo: com o nome-base igual, a extensão decide.
  assert.deepEqual(ordenarAlfabeticamente(['nota.pdf', 'nota.jpg', 'nota.png']), [
    'nota.jpg',
    'nota.pdf',
    'nota.png',
  ]);
  // Nomes que só diferem em caixa caem no desempate por code unit (maiúsculas antes).
  assert.deepEqual(ordenarAlfabeticamente(['nota.JPG', 'nota.jpg']), ['nota.JPG', 'nota.jpg']);
  // Números naturais valem também na extensão.
  assert.deepEqual(ordenarAlfabeticamente(['IMG_10.jpg', 'IMG_9.jpg']), ['IMG_9.jpg', 'IMG_10.jpg']);
});

test('classificarConteudo: o tipo vem do conteúdo e a assinatura de imagem vale mais que o cabeçalho de PDF', () => {
  assert.equal(classificarConteudo(png()), 'IMG');
  assert.equal(classificarConteudo(montarJpeg()), 'IMG');
  assert.equal(classificarConteudo(pdfSimples()), 'PDF');
  assert.equal(classificarConteudo(Buffer.from('%PDF-1.7\n%lixo')), 'PDF', 'só o cabeçalho basta');
  assert.equal(classificarConteudo(Buffer.from('texto comum')), 'OUTRO');
  assert.equal(classificarConteudo(Buffer.alloc(0)), 'OUTRO');
  assert.equal(classificarConteudo(Buffer.from('%PDF')), 'OUTRO', 'cabeçalho incompleto');

  // Poliglota: PNG válido com "%PDF-" nos primeiros bytes é imagem, não PDF.
  const poliglota = Buffer.concat([png(), Buffer.from('%PDF-1.4')]);
  assert.equal(temCabecalhoPdf(poliglota), true);
  assert.equal(classificarConteudo(poliglota), 'IMG');
  // Lixo antes do cabeçalho continua sendo PDF (regra do leitor).
  assert.equal(classificarConteudo(Buffer.concat([Buffer.from('  '), Buffer.from('%PDF-1.4')])), 'PDF');
});

async function pastaMista() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-manager-arquivos-'));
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
  return dir;
}

const nomesDe = (lista) => lista.map((p) => path.basename(p));

test('listarArquivos: filtra pelo conteúdo, não pela extensão, e não entra em subpastas', async () => {
  const dir = await pastaMista();
  try {
    const todos = await listarArquivos(dir);
    assert.deepEqual(nomesDe(todos), [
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
    assert.deepEqual(nomesDe(imagens), ['foto.txt', 'Parcela 01.png', 'Parcela 02.png', 'Parcela 10.png']);

    const pdfs = await listarArquivos(dir, { filtro: 'pdfs' });
    assert.deepEqual(nomesDe(pdfs), ['boleto.pdf']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('inspecionarPasta: devolve o tipo de cada arquivo e as subpastas que ficaram de fora', async () => {
  const dir = await pastaMista();
  try {
    await fs.mkdir(path.join(dir, 'ano-novo'));

    // Sem pedido de tipo e sem filtro, nenhum arquivo é aberto e o tipo fica vazio.
    const rapido = await inspecionarPasta(dir);
    assert.equal(rapido.pasta, path.resolve(dir));
    assert.ok(rapido.arquivos.every((a) => a.tipo === null));
    assert.deepEqual(
      rapido.arquivos.map((a) => a.caminho),
      await listarArquivos(dir),
    );
    assert.deepEqual(rapido.subpastas, [path.join(dir, 'ano-novo'), path.join(dir, 'subpasta')]);

    const comTipo = await inspecionarPasta(dir, { comTipo: true });
    assert.deepEqual(
      comTipo.arquivos.map((a) => [path.basename(a.caminho), a.tipo]),
      [
        ['boleto.pdf', 'PDF'],
        ['falsa.png', 'OUTRO'],
        ['falso.pdf', 'OUTRO'],
        ['foto.txt', 'IMG'],
        ['nota.txt', 'OUTRO'],
        ['Parcela 01.png', 'IMG'],
        ['Parcela 02.png', 'IMG'],
        ['Parcela 10.png', 'IMG'],
      ],
    );

    // Os filtros usam a mesma classificação: o poliglota é imagem e não entra em --pdfs.
    await fs.writeFile(path.join(dir, 'poliglota.png'), Buffer.concat([png(), Buffer.from('%PDF-1.4')]));
    const imagens = await inspecionarPasta(dir, { filtro: 'imagens' });
    const pdfs = await inspecionarPasta(dir, { filtro: 'pdfs', comTipo: true });
    assert.deepEqual(nomesDe(imagens.arquivos.map((a) => a.caminho)), [
      'foto.txt',
      'Parcela 01.png',
      'Parcela 02.png',
      'Parcela 10.png',
      'poliglota.png',
    ]);
    assert.deepEqual(nomesDe(pdfs.arquivos.map((a) => a.caminho)), ['boleto.pdf']);
    assert.ok(pdfs.arquivos.every((a) => a.tipo === 'PDF'));

    // Pasta que só tem subpasta: nenhuma entrada, mas as subpastas são reportadas.
    for (const nome of await fs.readdir(dir)) {
      if (path.extname(nome) !== '') await fs.rm(path.join(dir, nome), { force: true });
    }
    const soSubpastas = await inspecionarPasta(dir, { comTipo: true });
    assert.deepEqual(soSubpastas.arquivos, []);
    assert.equal(soSubpastas.subpastas.length, 2);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('inspecionarPasta: pasta inexistente, arquivo no lugar da pasta e filtro inválido', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-manager-arquivos-'));
  try {
    await assert.rejects(
      inspecionarPasta(path.join(dir, 'nao-existe')),
      (e) => e.codigo === 'DIRETORIO_NAO_ENCONTRADO',
    );

    const arquivo = path.join(dir, 'a.txt');
    await fs.writeFile(arquivo, 'x');
    await assert.rejects(inspecionarPasta(arquivo), (e) => e.codigo === 'DIRETORIO_NAO_ENCONTRADO');

    await assert.rejects(inspecionarPasta(dir, { filtro: 'outro' }), (e) => e.codigo === 'USO');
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
