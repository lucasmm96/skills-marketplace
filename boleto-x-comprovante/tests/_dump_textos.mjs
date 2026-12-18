// Ferramenta de apoio (não é teste): roda o backend uma vez e guarda os textos
// em JSON, para iterar nas regras sem repetir o OCR.
//   node tests/_dump_textos.mjs <pasta-dados> <saida.json>
import fs from 'node:fs/promises';
import path from 'node:path';

import { escolher } from '../scripts/lib/backends/index.mjs';
import { inventariar } from '../scripts/lib/inventario.mjs';

const pasta = path.resolve(process.argv[2]);
const saida = path.resolve(process.argv[3]);

const inventario = await inventariar(pasta);
const backend = await escolher('auto');

const alvos = [];
for (const par of inventario.pares) {
  alvos.push({ id: `b:${par.rotulo}`, caminho: par.boleto.caminho, tipo: par.boleto.tipo });
  alvos.push({ id: `c:${par.rotulo}`, caminho: par.comprovante.caminho, tipo: par.comprovante.tipo });
}

const inicio = Date.now();
const leituras = await backend.ler(alvos, { tentativa: 1, concorrencia: 4 });
console.log(`${alvos.length} arquivos em ${((Date.now() - inicio) / 1000).toFixed(1)} s`);

const obj = {};
for (const [id, valor] of leituras) {
  obj[id] = { texto: valor.texto, erro: valor.erro, tentativa: valor.tentativa };
}
await fs.writeFile(saida, JSON.stringify(obj, null, 1), 'utf8');
console.log(`escrito ${saida}`);
