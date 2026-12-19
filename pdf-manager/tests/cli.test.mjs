import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { lerPdf } from '../scripts/lib/leitura_pdf.mjs';
import { pdfCriptografado, pdfSimples } from './fixtures/pdf.mjs';
import { montarJpeg, montarPng } from './fixtures/sintetico.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(AQUI, '..', 'scripts', 'pdf.mjs');

function rodar(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

async function pastaTemporaria() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'pdf-manager-cli-'));
}

function png(cor = 200) {
  return montarPng({
    largura: 2,
    altura: 2,
    bitDepth: 8,
    tipoCor: 2,
    linhas: [Buffer.from([cor, 0, 0, 0, cor, 0]), Buffer.from([0, 0, cor, cor, cor, cor])],
  });
}

test('imagem: converte PNG e JPEG em um PDF verificado', async () => {
  const dir = await pastaTemporaria();
  try {
    await fs.writeFile(path.join(dir, 'a.png'), png());
    await fs.writeFile(path.join(dir, 'b.jpg'), montarJpeg({ largura: 8, altura: 6 }));
    const r = rodar(['imagem', path.join(dir, 'a.png'), path.join(dir, 'b.jpg'), '-o', path.join(dir, 'saida.pdf')]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Páginas: 2/);
    assert.match(r.stdout, /Verificado: OK/);
    assert.match(r.stdout, /a\.png/);
    assert.match(r.stdout, /b\.jpg/);
    const pdf = await fs.readFile(path.join(dir, 'saida.pdf'));
    const doc = lerPdf(pdf);
    assert.equal(doc.paginas.length, 2);
    assert.deepEqual(doc.paginas[0].dict.MediaBox, [0, 0, 595.276, 841.89]);
    const sobras = (await fs.readdir(dir)).filter((n) => n.endsWith('.tmp'));
    assert.deepEqual(sobras, []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('imagem: extensão não engana (sniff), --natural e --dpi', async () => {
  const dir = await pastaTemporaria();
  try {
    const disfarçado = path.join(dir, 'foto.txt');
    await fs.writeFile(disfarçado, png());
    const r = rodar(['imagem', disfarçado, '-o', path.join(dir, 'nat.pdf'), '--natural', '--dpi', '36']);
    assert.equal(r.status, 0, r.stderr);
    const doc = lerPdf(await fs.readFile(path.join(dir, 'nat.pdf')));
    assert.deepEqual(doc.paginas[0].dict.MediaBox, [0, 0, 4, 4]);
    assert.match(r.stdout, /natural 36 dpi/);

    const r2 = rodar(['imagem', disfarçado, '-o', path.join(dir, 'x.pdf'), '--dpi', '96']);
    assert.equal(r2.status, 3);
    assert.match(r2.stderr, /USO:/);
    const r3 = rodar(['imagem', disfarçado, '-o', path.join(dir, 'y.pdf'), '--margem', '200']);
    assert.equal(r3.status, 3);
    assert.match(r3.stderr, /USO:/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('saída: recusa sobrescrever, preserva o original e só troca com --sobrescrever', async () => {
  const dir = await pastaTemporaria();
  try {
    const imagem = path.join(dir, 'a.png');
    const destino = path.join(dir, 'saida.pdf');
    await fs.writeFile(imagem, png());
    await fs.writeFile(destino, 'SENTINELA');
    const r = rodar(['imagem', imagem, '-o', destino]);
    assert.equal(r.status, 3);
    assert.match(r.stderr, /SAIDA_JA_EXISTE:/);
    assert.equal(await fs.readFile(destino, 'utf8'), 'SENTINELA');

    const r2 = rodar(['imagem', imagem, '-o', destino, '--sobrescrever']);
    assert.equal(r2.status, 0, r2.stderr);
    const gerado = await fs.readFile(destino);
    assert.equal(lerPdf(gerado).paginas.length, 1);

    const outro = path.join(dir, 'outro.pdf');
    const r3 = rodar(['imagem', imagem, '-o', outro]);
    assert.equal(r3.status, 0, r3.stderr);
    assert.deepEqual(await fs.readFile(outro), gerado, 'mesma entrada → mesmos bytes');

    const r4 = rodar(['imagem', imagem, '-o', imagem, '--sobrescrever']);
    assert.equal(r4.status, 3);
    assert.match(r4.stderr, /SAIDA_IGUAL_ENTRADA:/);
    assert.deepEqual(await fs.readFile(imagem), png());
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('erros de arquivo e de conteúdo têm código de saída próprio', async () => {
  const dir = await pastaTemporaria();
  try {
    const r1 = rodar(['imagem', path.join(dir, 'nao-existe.png'), '-o', path.join(dir, 'x.pdf')]);
    assert.equal(r1.status, 3);
    assert.match(r1.stderr, /ARQUIVO_NAO_ENCONTRADO:/);

    const rDir = rodar(['imagem', dir, '-o', path.join(dir, 'x.pdf')]);
    assert.equal(rDir.status, 3);

    const ruim = path.join(dir, 'ruim.bin');
    await fs.writeFile(ruim, 'isto não é imagem');
    const r2 = rodar(['imagem', ruim, '-o', path.join(dir, 'x.pdf')]);
    assert.equal(r2.status, 1);
    assert.match(r2.stderr, /FORMATO_NAO_SUPORTADO:/);
    assert.match(r2.stderr, /ruim\.bin/);

    const r3 = rodar(['imagem', ruim, '-o', path.join(dir, 'x.pdf'), '--exit-zero']);
    assert.equal(r3.status, 0);
    await assert.rejects(fs.access(path.join(dir, 'x.pdf')));

    const r4 = rodar(['--desconhecida']);
    assert.equal(r4.status, 3);
    const r5 = rodar(['voar']);
    assert.equal(r5.status, 3);
    const r6 = rodar(['--help']);
    assert.equal(r6.status, 0);
    assert.match(r6.stdout, /Uso:/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('mesclar: junta PDFs na ordem, verifica e registra o nome em erro de entrada', async () => {
  const dir = await pastaTemporaria();
  try {
    const a = path.join(dir, 'a.pdf');
    const b = path.join(dir, 'b.pdf');
    const saida = path.join(dir, 'junto.pdf');
    await fs.writeFile(a, pdfSimples({ paginas: 1 }));
    await fs.writeFile(b, pdfSimples({ paginas: 2 }));
    const r = rodar(['mesclar', a, b, '-o', saida]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Páginas: 3 \(1 \+ 2\)/);
    assert.match(r.stdout, /Verificado: OK/);
    const doc = lerPdf(await fs.readFile(saida));
    assert.equal(doc.paginas.length, 3);

    const ruim = path.join(dir, 'ruim.pdf');
    await fs.writeFile(ruim, 'não é pdf');
    const r2 = rodar(['mesclar', a, ruim, '-o', path.join(dir, 'x.pdf')]);
    assert.equal(r2.status, 1);
    assert.match(r2.stderr, /PDF_INVALIDO: ruim\.pdf:/);
    await assert.rejects(fs.access(path.join(dir, 'x.pdf')));

    const cripto = path.join(dir, 'cripto.pdf');
    await fs.writeFile(cripto, pdfCriptografado());
    const r3 = rodar(['mesclar', cripto, '-o', path.join(dir, 'x.pdf')]);
    assert.equal(r3.status, 1);
    assert.match(r3.stderr, /PDF_CRIPTOGRAFADO:/);

    const r4 = rodar(['mesclar', a, '-o', path.join(dir, 'z.pdf'), '--natural']);
    assert.equal(r4.status, 3);
    assert.match(r4.stderr, /USO:/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('caminhos com espaço e acento funcionam', async () => {
  const dir = await pastaTemporaria();
  try {
    const sub = path.join(dir, 'pasta com espaço ç');
    await fs.mkdir(sub);
    const img = path.join(sub, 'figura ç.png');
    await fs.writeFile(img, png());
    const out = path.join(sub, 'documento ç.pdf');
    const r = rodar(['imagem', img, '-o', out]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(lerPdf(await fs.readFile(out)).paginas.length, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('doctor passa no auto-teste', () => {
  const r = rodar(['doctor']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Auto-teste: imagem→PDF OK · mesclagem OK/);
  assert.match(r.stdout, /nada a instalar/);
});

test('listar: um caminho absoluto por linha, ordenado, e filtros por conteúdo', async () => {
  const dir = await pastaTemporaria();
  try {
    await fs.writeFile(path.join(dir, 'b.png'), png());
    await fs.writeFile(path.join(dir, 'a.jpg'), montarJpeg({ largura: 8, altura: 6 }));
    await fs.writeFile(path.join(dir, 'c.pdf'), pdfSimples({ paginas: 1 }));
    await fs.writeFile(path.join(dir, 'd.txt'), 'texto');

    const esperado = (nomes) => `${nomes.map((n) => path.join(dir, n)).join('\n')}\n`;

    const r = rodar(['listar', dir]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, esperado(['a.jpg', 'b.png', 'c.pdf', 'd.txt']));

    const rImg = rodar(['listar', dir, '--imagens']);
    assert.equal(rImg.status, 0, rImg.stderr);
    assert.equal(rImg.stdout, esperado(['a.jpg', 'b.png']));

    const rPdf = rodar(['listar', dir, '--pdfs']);
    assert.equal(rPdf.status, 0, rPdf.stderr);
    assert.equal(rPdf.stdout, esperado(['c.pdf']));

    const rTudo = rodar(['listar', dir, '--tudo']);
    assert.equal(rTudo.status, 0, rTudo.stderr);
    assert.equal(rTudo.stdout, r.stdout);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('listar: pasta vazia, erros de uso e opções incompatíveis', async () => {
  const dir = await pastaTemporaria();
  try {
    const rVazia = rodar(['listar', dir]);
    assert.equal(rVazia.status, 0, rVazia.stderr);
    assert.equal(rVazia.stdout, '');

    const rSemPasta = rodar(['listar']);
    assert.equal(rSemPasta.status, 3);
    assert.match(rSemPasta.stderr, /USO:/);

    const rNaoExiste = rodar(['listar', path.join(dir, 'nao-existe')]);
    assert.equal(rNaoExiste.status, 3);
    assert.match(rNaoExiste.stderr, /DIRETORIO_NAO_ENCONTRADO:/);

    const rConflito = rodar(['listar', dir, '--imagens', '--pdfs']);
    assert.equal(rConflito.status, 3);
    assert.match(rConflito.stderr, /USO:/);

    const rOpcao = rodar(['listar', dir, '-o', path.join(dir, 'x.pdf')]);
    assert.equal(rOpcao.status, 3);
    assert.match(rOpcao.stderr, /USO:/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('ordenar: imprime os argumentos em ordem alfabética, um por linha', () => {
  const r = rodar([
    'ordenar',
    'Parcela 10.png',
    'banana.txt',
    'Parcela 02.png',
    'Água.pdf',
    'Parcela 01.png',
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'Água.pdf\nbanana.txt\nParcela 01.png\nParcela 02.png\nParcela 10.png\n');

  const rVazio = rodar(['ordenar']);
  assert.equal(rVazio.status, 3);
  assert.match(rVazio.stderr, /USO:/);

  const rOpcao = rodar(['ordenar', 'b', 'a', '--natural']);
  assert.equal(rOpcao.status, 3);
  assert.match(rOpcao.stderr, /USO:/);
});
