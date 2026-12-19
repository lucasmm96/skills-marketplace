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

// ---------------------------------------------------------- pasta e mistura

/** Pasta temporária já com os arquivos pedidos ({nome: conteúdo}). */
async function pastaCom(arquivos) {
  const dir = await pastaTemporaria();
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    await fs.writeFile(path.join(dir, nome), conteudo);
  }
  return dir;
}

const caixasDe = (doc) => doc.paginas.map((p) => p.dict.MediaBox.join('x'));

test('pasta: junta imagens e PDFs da pasta em ordem alfabética, intercalados pelo nome', async () => {
  const dir = await pastaCom({
    '03 print.png': png(100),
    '01 foto.jpg': montarJpeg({ largura: 8, altura: 6 }),
    '02 recibo.pdf': pdfSimples({ paginas: 2 }),
  });
  try {
    // A saída fica dentro da própria pasta e ainda não existe: nada conflita.
    const saida = path.join(dir, 'junto.pdf');
    const r = rodar(['pasta', dir, '-o', saida]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    const linhas = r.stdout.trimEnd().split('\n');
    assert.equal(linhas[0], `PDF criado: ${path.resolve(saida)}`);
    assert.equal(linhas[1], `Pasta: ${path.resolve(dir)} · Arquivos: 3 (1 PDF + 2 imagens)`);
    assert.equal(linhas[2], 'Páginas: 4 (1 + 2 + 1)');
    assert.deepEqual(linhas.slice(3, 6), [
      '  1. 01 foto.jpg — JPEG 8×6 — A4 paisagem',
      '  2. 02 recibo.pdf — 2 páginas',
      '  3. 03 print.png — PNG 2×2 — A4 retrato',
    ]);
    assert.match(linhas.at(-1), /^Tamanho: .* · Verificado: OK$/);

    // Ordem conferida no PDF: imagem (A4), duas páginas do PDF, imagem (A4).
    const doc = lerPdf(await fs.readFile(saida));
    assert.deepEqual(caixasDe(doc), ['0x0x841.89x595.276', '0x0x612x792', '0x0x612x792', '0x0x595.276x841.89']);
    // A pasta de origem fica intacta e não sobra temporário.
    assert.deepEqual((await fs.readdir(dir)).sort(), ['01 foto.jpg', '02 recibo.pdf', '03 print.png', 'junto.pdf']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('pasta: só imagens e só PDFs também resolvem em uma chamada', async () => {
  const soImagens = await pastaCom({ 'b.png': png(50), 'a.jpg': montarJpeg() });
  const soPdfs = await pastaCom({ 'b.pdf': pdfSimples({ paginas: 2 }), 'a.pdf': pdfSimples({ paginas: 1 }) });
  try {
    const rImg = rodar(['pasta', soImagens, '-o', path.join(soImagens, 'tudo.pdf')]);
    assert.equal(rImg.status, 0, rImg.stderr);
    assert.match(rImg.stdout, /^Páginas: 2 \(1 \+ 1\)$/m);
    assert.match(rImg.stdout, /Arquivos: 2 \(2 imagens\)/);

    const rPdf = rodar(['pasta', soPdfs, '-o', path.join(soPdfs, 'tudo.pdf')]);
    assert.equal(rPdf.status, 0, rPdf.stderr);
    assert.match(rPdf.stdout, /^Páginas: 3 \(1 \+ 2\)$/m, 'ordem alfabética: a.pdf antes de b.pdf');
    assert.match(rPdf.stdout, /Arquivos: 2 \(2 PDFs\)/);
  } finally {
    await fs.rm(soImagens, { recursive: true, force: true });
    await fs.rm(soPdfs, { recursive: true, force: true });
  }
});

test('pasta: três pastas independentes saem com uma chamada cada (2, 10 e 2 páginas)', async () => {
  const dir = await pastaTemporaria();
  const raiz = path.join(dir, 'documentos');
  const saida = path.join(dir, 'saida');
  await fs.mkdir(path.join(raiz, 'ano-a'), { recursive: true });
  await fs.mkdir(path.join(raiz, 'ano-b'), { recursive: true });
  await fs.mkdir(path.join(raiz, 'ano-c'), { recursive: true });
  await fs.mkdir(saida);
  try {
    // ano-a: 2 imagens · ano-b: 1 PDF de 3 páginas + 7 imagens · ano-c: 1 PDF + 1 PNG
    await fs.writeFile(path.join(raiz, 'ano-a', 'folha 1.jpg'), montarJpeg({ largura: 8, altura: 6 }));
    await fs.writeFile(path.join(raiz, 'ano-a', 'folha 2.jpg'), montarJpeg({ largura: 6, altura: 8 }));
    await fs.writeFile(path.join(raiz, 'ano-b', '01 impresso.pdf'), pdfSimples({ paginas: 3 }));
    for (const n of ['02', '03', '04', '05', '06', '07', '08']) {
      await fs.writeFile(path.join(raiz, 'ano-b', `foto ${n}.jpg`), montarJpeg({ largura: 8, altura: 6 }));
    }
    await fs.writeFile(path.join(raiz, 'ano-c', 'guia.pdf'), pdfSimples({ paginas: 1 }));
    await fs.writeFile(path.join(raiz, 'ano-c', 'print.png'), png());

    const esperado = [
      ['ano-a', /^Páginas: 2 \(1 \+ 1\)$/m],
      ['ano-b', /^Páginas: 10 \(3 \+ 1 \+ 1 \+ 1 \+ 1 \+ 1 \+ 1 \+ 1\)$/m],
      ['ano-c', /^Páginas: 2 \(1 \+ 1\)$/m],
    ];
    for (const [nome, padrao] of esperado) {
      const r = rodar(['pasta', path.join(raiz, nome), '-o', path.join(saida, `${nome}.pdf`)]);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, padrao);
      assert.match(r.stdout, /Verificado: OK\n$/);
      assert.equal(lerPdf(await fs.readFile(path.join(saida, `${nome}.pdf`))).paginas.length, Number(padrao.source.match(/\d+/)[0]));
    }
    assert.match(rodar(['pasta', raiz + '/ano-b', '-o', path.join(saida, 'repetido.pdf')]).stdout, / 1\. 01 impresso\.pdf — 3 páginas\n  2\. foto 02\.jpg — JPEG/m);
    assert.deepEqual((await fs.readdir(saida)).sort(), ['ano-a.pdf', 'ano-b.pdf', 'ano-c.pdf', 'repetido.pdf']);
    // Nada foi criado dentro das pastas de origem.
    assert.deepEqual((await fs.readdir(path.join(raiz, 'ano-b'))).length, 8);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('pasta: arquivo que não é imagem nem PDF é erro com a lista; --ignorar-outros dispensa e avisa', async () => {
  const dir = await pastaCom({
    'foto.jpg': montarJpeg(),
    'nota.txt': 'texto',
    'banco.db': Buffer.from([0, 1, 2, 3]),
  });
  try {
    const saida = path.join(dir, 'x.pdf');
    const r = rodar(['pasta', dir, '-o', saida]);
    assert.equal(r.status, 1);
    assert.equal(
      r.stderr,
      'ARQUIVO_NAO_SUPORTADO: 2 arquivos da pasta não são imagem (JPEG/PNG) nem PDF: banco.db, nota.txt (use --ignorar-outros para dispensá-los)\n',
    );
    await assert.rejects(fs.access(saida), 'nada é escrito em erro');

    const rExit = rodar(['pasta', dir, '-o', saida, '--exit-zero']);
    assert.equal(rExit.status, 0, '--exit-zero só muda o código de saída');
    await assert.rejects(fs.access(saida));

    const rOk = rodar(['pasta', dir, '-o', saida, '--ignorar-outros']);
    assert.equal(rOk.status, 0, rOk.stderr);
    assert.match(rOk.stdout, /^Páginas: 1 \(1\)$/m);
    assert.match(rOk.stdout, /\nIgnorados \(não são imagem nem PDF\): banco\.db, nota\.txt\n/);
    assert.equal(lerPdf(await fs.readFile(saida)).paginas.length, 1);
    // Os dispensados continuam onde estavam.
    assert.deepEqual((await fs.readdir(dir)).sort(), ['banco.db', 'foto.jpg', 'nota.txt', 'x.pdf']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('pasta: pasta vazia, imagem quebrada, saída existente e saída igual à entrada', async () => {
  const dir = await pastaTemporaria();
  const fora = await pastaTemporaria();
  try {
    const saida = path.join(dir, 'x.pdf');
    const rVazia = rodar(['pasta', dir, '-o', saida]);
    assert.equal(rVazia.status, 3);
    assert.match(rVazia.stderr, /^USO: a pasta não tem imagem \(JPEG\/PNG\) nem PDF: /);

    // Só há arquivo dispensado: com --ignorar-outros não sobra nada para juntar.
    await fs.writeFile(path.join(dir, 'nota.txt'), 'texto');
    const rDispensado = rodar(['pasta', dir, '-o', saida, '--ignorar-outros']);
    assert.equal(rDispensado.status, 3);
    assert.match(rDispensado.stderr, /^USO:/);

    // Assinatura de imagem com corpo quebrado não é "outro": é erro com o nome.
    const linhas = [Buffer.from([1, 2, 3, 4, 5, 6]), Buffer.from([7, 8, 9, 10, 11, 12])];
    await fs.writeFile(
      path.join(dir, 'quebrada.png'),
      montarPng({ largura: 2, altura: 2, bitDepth: 8, tipoCor: 2, linhas, quebrarCrc: true }),
    );
    const rQuebrada = rodar(['pasta', dir, '-o', saida, '--ignorar-outros']);
    assert.equal(rQuebrada.status, 1);
    assert.match(rQuebrada.stderr, /^PNG_INVALIDO: quebrada\.png: /);

    // Saída que já existe dentro da pasta conta como entrada: é recusada antes de
    // qualquer coisa, mesmo com --sobrescrever, e o arquivo fica intacto.
    await fs.rm(path.join(dir, 'quebrada.png'));
    await fs.writeFile(path.join(dir, 'foto.jpg'), montarJpeg());
    await fs.writeFile(saida, pdfSimples({ paginas: 1 }));
    const rIgual = rodar(['pasta', dir, '-o', saida, '--ignorar-outros', '--sobrescrever']);
    assert.equal(rIgual.status, 3);
    assert.match(rIgual.stderr, /^SAIDA_IGUAL_ENTRADA:/);
    assert.equal(lerPdf(await fs.readFile(saida)).paginas.length, 1, 'arquivo intacto');

    // Saída existente fora da pasta: recusada e intacta sem --sobrescrever.
    const externa = path.join(fora, 'final.pdf');
    await fs.writeFile(externa, 'ANTIGO');
    const rExiste = rodar(['pasta', dir, '-o', externa, '--ignorar-outros']);
    assert.equal(rExiste.status, 3);
    assert.match(rExiste.stderr, /^SAIDA_JA_EXISTE:/);
    assert.equal(await fs.readFile(externa, 'utf8'), 'ANTIGO');

    // Com --sobrescrever ela é substituída.
    const rTroca = rodar(['pasta', dir, '-o', externa, '--ignorar-outros', '--sobrescrever']);
    assert.equal(rTroca.status, 0, rTroca.stderr);
    // A pasta tem foto.jpg e o x.pdf de uma página: a saída junta os dois.
    assert.equal(lerPdf(await fs.readFile(externa)).paginas.length, 2);
    assert.deepEqual((await fs.readdir(fora)).sort(), ['final.pdf'], 'temporário da gravação é apagado');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(fora, { recursive: true, force: true });
  }
});

test('pasta: avisa em stderr sobre subpastas e aplica as opções de imagem só às imagens', async () => {
  const dir = await pastaCom({ 'foto.jpg': montarJpeg({ largura: 8, altura: 6 }), 'recibo.pdf': pdfSimples() });
  const destino = await pastaTemporaria();
  try {
    await fs.mkdir(path.join(dir, 'pasta antiga'));
    await fs.writeFile(path.join(dir, 'pasta antiga', 'dentro.jpg'), montarJpeg());

    const r = rodar(['pasta', dir, '-o', path.join(destino, 'a.pdf')]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^Páginas: 2 \(1 \+ 1\)$/m, 'subpasta não entra');
    assert.equal(
      r.stderr,
      `Aviso: 1 subpasta ignorada em ${path.resolve(dir)} (o comando não entra em subpastas): pasta antiga\n`,
    );
    const padrao = lerPdf(await fs.readFile(path.join(destino, 'a.pdf')));

    // --natural vale para a página da imagem e não muda a página do PDF.
    const rNat = rodar(['pasta', dir, '-o', path.join(destino, 'b.pdf'), '--natural']);
    assert.equal(rNat.status, 0, rNat.stderr);
    assert.match(rNat.stdout, /  1\. foto\.jpg — JPEG 8×6 — natural 72 dpi\n {2}2\. recibo\.pdf — 1 página\n/);
    const natural = lerPdf(await fs.readFile(path.join(destino, 'b.pdf')));
    assert.deepEqual(caixasDe(natural), ['0x0x8x6', '0x0x612x792']);

    // --margem muda o desenho da imagem e não toca no conteúdo do PDF.
    const rMargem = rodar(['pasta', dir, '-o', path.join(destino, 'c.pdf'), '--margem', '0']);
    assert.equal(rMargem.status, 0, rMargem.stderr);
    const margem = lerPdf(await fs.readFile(path.join(destino, 'c.pdf')));
    assert.deepEqual(caixasDe(margem), caixasDe(padrao), 'caixa A4 continua a mesma');
    const conteudo = (doc, i) => doc.resolverValor(doc.paginas[i].dict.Contents).dados;
    assert.notDeepEqual(conteudo(margem, 0), conteudo(padrao, 0), 'imagem desenhada com outra margem');
    assert.deepEqual(conteudo(margem, 1), conteudo(padrao, 1), 'página do PDF não muda');

    // Opções de imagem sem nenhuma imagem: erro de uso, não opção ignorada.
    const soPdf = await pastaCom({ 'a.pdf': pdfSimples() });
    const rSemImagem = rodar(['pasta', soPdf, '-o', path.join(destino, 'd.pdf'), '--margem', '5']);
    assert.equal(rSemImagem.status, 3);
    assert.equal(
      rSemImagem.stderr,
      'USO: --margem só aplica a imagens (JPEG/PNG), e a pasta não tem nenhuma imagem\n',
    );
    await assert.rejects(fs.access(path.join(destino, 'd.pdf')));

    // Erros de uso e de caminho. (O aviso da subpasta vem antes da linha de erro em stderr.)
    const x = path.join(destino, 'x.pdf');
    const casos = [
      [['pasta', dir, '-o', x, '--dpi', '96'], /^USO: --dpi só faz sentido junto com --natural$/],
      [['pasta', dir, '-o', x, '--natural', '--margem', '5'], /^USO: --margem só faz sentido no modo A4 \(sem --natural\)$/],
      [['pasta', dir, '-o', x, '--imagens'], /^USO: pasta não aceita --tudo\/--imagens\/--pdfs$/],
      [['pasta', dir, '--com-tipo', '-o', x, '--pdfs'], /^USO: pasta não aceita --tudo\/--imagens\/--pdfs, --com-tipo$/],
      [['pasta', dir], /^USO: informe o caminho de saída com -o ARQ$/],
      [['pasta', dir, dir, '-o', x], /^USO: informe exatamente uma pasta: pdf\.mjs pasta <pasta> -o saida\.pdf \[--ignorar-outros\]$/],
      [['pasta', path.join(dir, 'nao-existe'), '-o', x], /^DIRETORIO_NAO_ENCONTRADO: diretório não encontrado: /],
      [['pasta', path.join(dir, 'foto.jpg'), '-o', x], /^DIRETORIO_NAO_ENCONTRADO: não é um diretório: /],
      [['pasta', dir, '-o', path.join(destino, 'falta', 'x.pdf')], /^DIRETORIO_NAO_ENCONTRADO: diretório de saída não encontrado: /],
    ];
    for (const [args, padraoErro] of casos) {
      const rCaso = rodar(args);
      assert.equal(rCaso.status, 3, `${args.join(' ')} → ${rCaso.stderr}`);
      assert.match(rCaso.stderr.trimEnd().split('\n').at(-1), padraoErro);
    }
    await fs.rm(soPdf, { recursive: true, force: true });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(destino, { recursive: true, force: true });
  }
});

test('mesclar: aceita imagens junto com PDFs, sem temporários, e mantém o contrato das entradas só-PDF', async () => {
  const linhas = [Buffer.from([1, 2, 3, 4, 5, 6]), Buffer.from([7, 8, 9, 10, 11, 12])];
  const dir = await pastaCom({
    'a.pdf': pdfSimples({ paginas: 2 }),
    'b.jpg': montarJpeg({ largura: 8, altura: 6 }),
    'c.png': png(),
    'quebrado.txt': 'não é nada',
    'quebrada.png': montarPng({ largura: 2, altura: 2, bitDepth: 8, tipoCor: 2, linhas, quebrarCrc: true }),
  });
  try {
    const [a, b, c, quebrado, quebrada] = ['a.pdf', 'b.jpg', 'c.png', 'quebrado.txt', 'quebrada.png'].map((n) =>
      path.join(dir, n),
    );
    const saida = path.join(dir, 'junto.pdf');
    const r = rodar(['mesclar', b, a, c, '-o', saida]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^Páginas: 4 \(1 \+ 2 \+ 1\)$/m, 'ordem dos argumentos, não alfabética');
    assert.match(r.stdout, /  1\. b\.jpg — JPEG 8×6 — A4 paisagem\n {2}2\. a\.pdf — 2 páginas\n {2}3\. c\.png — PNG 2×2 — A4 retrato\n/);
    assert.match(r.stdout, /Verificado: OK\n$/);
    assert.deepEqual(caixasDe(lerPdf(await fs.readFile(saida))), [
      '0x0x841.89x595.276',
      '0x0x612x792',
      '0x0x612x792',
      '0x0x595.276x841.89',
    ]);
    assert.deepEqual((await fs.readdir(dir)).filter((n) => n.endsWith('.tmp')), [], 'sem temporários');

    // Sem assinatura de imagem continua sendo lido como PDF (comportamento anterior).
    const rLixo = rodar(['mesclar', a, quebrado, '-o', path.join(dir, 'x.pdf')]);
    assert.equal(rLixo.status, 1);
    assert.match(rLixo.stderr, /^PDF_INVALIDO: quebrado\.txt: /);
    // Assinatura de imagem com corpo quebrado: erro da imagem, com o nome.
    const rQuebrada = rodar(['mesclar', a, quebrada, '-o', path.join(dir, 'x.pdf')]);
    assert.equal(rQuebrada.status, 1);
    assert.match(rQuebrada.stderr, /^PNG_INVALIDO: quebrada\.png: /);
    await assert.rejects(fs.access(path.join(dir, 'x.pdf')));

    // Só PDF: as opções de imagem continuam sendo erro de uso.
    const rNat = rodar(['mesclar', a, '-o', path.join(dir, 'nat.pdf'), '--natural']);
    assert.equal(rNat.status, 3);
    assert.equal(
      rNat.stderr,
      'USO: --natural só aplica a imagens (JPEG/PNG), e nenhuma das entradas é imagem\n',
    );
    const rFiltro = rodar(['mesclar', a, '-o', path.join(dir, 'y.pdf'), '--pdfs']);
    assert.equal(rFiltro.status, 3);
    assert.equal(rFiltro.stderr, 'USO: mesclar não aceita --tudo/--imagens/--pdfs\n');

    // Com imagem: --natural e --dpi valem para a página da imagem.
    const rNatOk = rodar(['mesclar', a, b, '-o', path.join(dir, 'nat.pdf'), '--natural', '--dpi', '36']);
    assert.equal(rNatOk.status, 0, rNatOk.stderr);
    assert.match(rNatOk.stdout, / {2}2\. b\.jpg — JPEG 8×6 — natural 36 dpi\n/);
    assert.deepEqual(caixasDe(lerPdf(await fs.readFile(path.join(dir, 'nat.pdf')))), [
      '0x0x612x792',
      '0x0x612x792',
      '0x0x16x12',
    ]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('listar: --com-tipo acrescenta o tipo, várias pastas vêm com cabeçalho e subpasta gera aviso em stderr', async () => {
  const dir = await pastaCom({ 'a.jpg': montarJpeg(), 'b.pdf': pdfSimples(), 'c.txt': 'texto' });
  const outra = await pastaCom({ 'z.png': png() });
  const vazia = await pastaTemporaria();
  try {
    const [a, b, c] = ['a.jpg', 'b.pdf', 'c.txt'].map((n) => path.join(dir, n));
    const r = rodar(['listar', dir, '--com-tipo']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `IMG ${a}\nPDF ${b}\nOUTRO ${c}\n`);
    assert.equal(r.stderr, '');
    const rImg = rodar(['listar', dir, '--imagens', '--com-tipo']);
    assert.equal(rImg.stdout, `IMG ${a}\n`);
    // A saída padrão é a mesma de sempre.
    assert.equal(rodar(['listar', dir]).stdout, `${a}\n${b}\n${c}\n`);

    // Mais de uma pasta: cabeçalho por pasta, inclusive a vazia.
    const rVarias = rodar(['listar', dir, outra, vazia]);
    assert.equal(rVarias.status, 0, rVarias.stderr);
    const esperadoVarias =
      `## ${dir}\n${a}\n${b}\n${c}\n` + `## ${outra}\n${path.join(outra, 'z.png')}\n` + `## ${vazia}\n`;
    assert.equal(rVarias.stdout, esperadoVarias);

    // Subpasta não entra, mas é avisada em stderr; stdout não muda.
    await fs.mkdir(path.join(dir, 'subpasta'));
    const rAviso = rodar(['listar', dir]);
    assert.equal(rAviso.status, 0);
    assert.equal(rAviso.stdout, `${a}\n${b}\n${c}\n`);
    assert.equal(
      rAviso.stderr,
      `Aviso: 1 subpasta ignorada em ${dir} (o comando não entra em subpastas): subpasta\n`,
    );
    assert.equal(rodar(['listar', vazia]).stderr, '');

    // Uso
    const rProibida = rodar(['listar', dir, '--ignorar-outros']);
    assert.equal(rProibida.status, 3);
    assert.equal(rProibida.stderr, 'USO: listar não aceita --ignorar-outros\n');
    const rFalha = rodar(['listar', dir, path.join(dir, 'nao-existe')]);
    assert.equal(rFalha.status, 3);
    assert.equal(rFalha.stdout, '', 'falha numa das pastas não imprime lista parcial');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(outra, { recursive: true, force: true });
    await fs.rm(vazia, { recursive: true, force: true });
  }
});

test('ajuda lista o comando pasta e as opções novas', () => {
  const r = rodar(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /pdf\.mjs pasta <pasta> -o saida\.pdf \[--ignorar-outros\]/);
  assert.match(r.stdout, /--com-tipo/);
  const rDesconhecida = rodar(['pasta', 'x', '--flag-nova']);
  assert.equal(rDesconhecida.status, 3);
  assert.equal(rDesconhecida.stderr, 'USO: opção desconhecida: --flag-nova\n');
});
