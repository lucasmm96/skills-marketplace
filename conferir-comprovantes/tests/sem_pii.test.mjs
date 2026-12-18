import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * Guarda anti-PII: o repositório é possivelmente público, então nenhum arquivo
 * do skill pode carregar dado de pessoa real — CPF, CNPJ ou um código de barras
 * que não seja do banco fictício 999.
 *
 * As expressões são montadas por concatenação de propósito: escritas inteiras
 * aqui, elas casariam com o próprio arquivo de teste.
 */

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SEPARADORES = String.raw`[.\-\s]`;
const RE_CPF = new RegExp(String.raw`\b\d{3}${SEPARADORES}\d{3}${SEPARADORES}\d{3}${SEPARADORES}\d{2}\b`, 'g');
const RE_CNPJ = new RegExp(String.raw`\b\d{2}${SEPARADORES}\d{3}${SEPARADORES}\d{3}\/?\d{4}${SEPARADORES}\d{2}\b`, 'g');
const RE_CODIGO_47 = new RegExp(String.raw`(?<!\d)\d{47}(?!\d)`, 'g');

const BANCO_FICTICIO = '999';

/** Placeholder óbvio (000.000.000-00) não é dado de ninguém. */
function ehPlaceholder(texto) {
  return new Set(texto.replace(/\D/g, '')).size === 1;
}

async function arquivosDeTexto(diretorio) {
  const achados = [];
  for (const entrada of await fs.readdir(diretorio, { withFileTypes: true })) {
    if (entrada.name === '.git' || entrada.name === 'node_modules') continue;
    const completo = path.join(diretorio, entrada.name);
    if (entrada.isDirectory()) {
      achados.push(...(await arquivosDeTexto(completo)));
      continue;
    }
    if (/\.(mjs|js|json|md|ps1|txt|yml|yaml)$/i.test(entrada.name)) achados.push(completo);
  }
  return achados;
}

test('nenhum arquivo do skill carrega CPF, CNPJ ou código de banco real', async () => {
  const arquivos = await arquivosDeTexto(RAIZ);
  assert.ok(arquivos.length > 5, 'a varredura precisa achar os arquivos do skill');

  const problemas = [];
  for (const arquivo of arquivos) {
    const conteudo = await fs.readFile(arquivo, 'utf8');
    const relativo = path.relative(RAIZ, arquivo);
    for (const [nome, re] of [
      ['CPF', RE_CPF],
      ['CNPJ', RE_CNPJ],
    ]) {
      re.lastIndex = 0;
      for (const casado of conteudo.matchAll(re)) {
        if (ehPlaceholder(casado[0])) continue;
        problemas.push(`${relativo}: ${nome} "${casado[0]}"`);
      }
    }
    RE_CODIGO_47.lastIndex = 0;
    for (const casado of conteudo.matchAll(RE_CODIGO_47)) {
      if (!casado[0].startsWith(BANCO_FICTICIO)) {
        problemas.push(`${relativo}: código de 47 dígitos fora do banco ${BANCO_FICTICIO}`);
      }
    }
  }

  assert.deepEqual(problemas, []);
});

test('a guarda reconhece os padrões que deveria pegar', () => {
  // Cópias sem a flag `g`: `test()` com `g` avança lastIndex e o próximo
  // `test()` começaria do meio da string.
  const semG = (re) => new RegExp(re.source);
  const cpf = ['123', '456', '789', '01'].join('.');
  const cnpj = `${['12', '345', '678'].join('.')}/0001-90`;
  const codigo = `237${'9'.repeat(44)}`;

  assert.equal(semG(RE_CPF).test(cpf), true);
  assert.equal(semG(RE_CNPJ).test(cnpj), true);
  assert.equal(semG(RE_CODIGO_47).test(codigo), true);
  assert.equal(ehPlaceholder('000.000.000-00'), true);
  assert.equal(ehPlaceholder(cpf), false);
});
