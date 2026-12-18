import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { inventariar } from '../scripts/lib/inventario.mjs';

async function pastaTemporaria(nomes) {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'conferir-inventario-'));
  for (const nome of nomes) await fs.writeFile(path.join(pasta, nome), 'x');
  return pasta;
}

test('casa boleto com comprovante e normaliza a numeração', async () => {
  const pasta = await pastaTemporaria([
    'Parcela 001 - Boleto.pdf',
    'Parcela 001 - Comprovante.jpeg',
    'Parcela 1 - Boleto.pdf',
    'Parcela 1 - Comprovante.png',
    'Parcela 007 - Boleto.PDF',
    'Parcela 007 - Comprovante.jpg',
  ]);
  const inventario = await inventariar(pasta);
  assert.deepEqual(
    inventario.pares.map((p) => p.rotulo),
    ['001', '007'],
  );
  assert.equal(inventario.pares[0].boleto.tipo, 'pdf');
  assert.equal(inventario.pares[0].comprovante.tipo, 'imagem');
  // 001 e 1 são a mesma parcela, nos dois papéis.
  assert.equal(inventario.duplicados.length, 2, '001 e 1 são a mesma parcela');
});

test('reporta órfãos, fora do padrão e lacunas', async () => {
  const pasta = await pastaTemporaria([
    'Parcela 001 - Boleto.pdf',
    'Parcela 001 - Comprovante.png',
    'Parcela 003 - Boleto.pdf',
    'Parcela 010 - Comprovante.png',
    'boleto_solto.pdf',
    'Parcela 004 - Boleto.txt',
    'desktop.ini',
  ]);
  const inventario = await inventariar(pasta);
  assert.equal(inventario.pares.length, 1);
  assert.deepEqual(
    inventario.orfaos.map((o) => `${o.parcela}:${o.falta}`),
    ['003:comprovante', '010:boleto'],
  );
  assert.deepEqual(
    inventario.foraDoPadrao.map((f) => f.nome),
    ['boleto_solto.pdf', 'Parcela 004 - Boleto.txt'],
  );
  assert.deepEqual(inventario.lacunas, ['002', '004-009']);
});

test('lacunas longas são compactadas em intervalos', async () => {
  const pasta = await pastaTemporaria([
    'Parcela 001 - Boleto.pdf',
    'Parcela 001 - Comprovante.pdf',
    'Parcela 500 - Boleto.pdf',
    'Parcela 500 - Comprovante.pdf',
  ]);
  const inventario = await inventariar(pasta);
  assert.deepEqual(inventario.lacunas, ['002-499']);
});

test('aceita um padrão de nome alternativo com dois grupos', async () => {
  const pasta = await pastaTemporaria(['p001-boleto.pdf', 'p001-comprovante.png']);
  const inventario = await inventariar(pasta, { padrao: /^p(\d+)-(boleto|comprovante)\.(pdf|png)$/i });
  assert.equal(inventario.pares.length, 1);
  assert.equal(inventario.pares[0].rotulo, '001');
});

test('subpastas e arquivos ocultos ficam de fora', async () => {
  const pasta = await pastaTemporaria(['.oculto', 'Parcela 001 - Boleto.pdf', 'Parcela 001 - Comprovante.pdf']);
  await fs.mkdir(path.join(pasta, 'sub'));
  const inventario = await inventariar(pasta);
  assert.equal(inventario.pares.length, 1);
  assert.deepEqual(inventario.foraDoPadrao, []);
});
