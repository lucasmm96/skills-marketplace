import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { linhaParaCodigo } from '../scripts/lib/boleto.mjs';
import { imprimirLinha, montarLinha } from './fixtures/sintetico.mjs';

/**
 * Guarda anti-PII: o repositório é possivelmente público, então nenhum arquivo
 * pode carregar dado de pessoa real — CPF, CNPJ, código de barras de banco real
 * (44 ou 47 dígitos, pontuado ou não), e-mail ou caminho de máquina de alguém.
 *
 * Quando a guarda roda dentro do repositório completo (há um
 * .claude-plugin/marketplace.json em algum ancestral), a varredura sobe até a
 * raiz do marketplace e cobre README e manifestos. Instalada como skill avulsa,
 * fica na pasta do skill.
 *
 * As expressões com dígitos são montadas por concatenação e os exemplos do
 * autoteste são construídos em tempo de execução de propósito: escritos
 * literais aqui, eles casariam com o próprio arquivo de teste.
 */

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function raizDoMarketplace(inicio) {
  for (let atual = inicio; ; atual = path.dirname(atual)) {
    const tem = await fs
      .access(path.join(atual, '.claude-plugin', 'marketplace.json'))
      .then(() => true, () => false);
    if (tem) return atual;
    if (path.dirname(atual) === atual) return RAIZ;
  }
}

const RAIZ_VARREDURA = await raizDoMarketplace(path.dirname(RAIZ));

const SEPARADORES = String.raw`[.\-\s]`;
const RE_CPF = new RegExp(String.raw`\b\d{3}${SEPARADORES}\d{3}${SEPARADORES}\d{3}${SEPARADORES}\d{2}\b`, 'g');
const RE_CNPJ = new RegExp(String.raw`\b\d{2}${SEPARADORES}\d{3}${SEPARADORES}\d{3}\/?\d{4}${SEPARADORES}\d{2}\b`, 'g');
const RE_CODIGO_47 = new RegExp(String.raw`(?<!\d)\d{47}(?!\d)`, 'g');
const RE_CODIGO_44 = new RegExp(String.raw`(?<!\d)\d{44}(?!\d)`, 'g');
// Linha digitável pontuada: 44+ dígitos com ponto, hífen ou espaço entre eles —
// a forma impressa que escapava da regra dos dígitos corridos. Sem \n na classe
// de propósito: a varredura não pode juntar números de linhas diferentes.
const RE_LINHA_PONTUADA = new RegExp(String.raw`(?:\d[.\-\t ]?){44,}`, 'g');
const RE_EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/g;
const RE_CAMINHO_PESSOAL = /[A-Za-z]:[\\/](?:Users|home)[\\/](?=[^\s\\/<>|"'`]*[A-Za-z0-9])[^\s\\/<>|"'`]+|\/home\/(?=[A-Za-z0-9._-]*[A-Za-z0-9])[A-Za-z0-9._-]+/gi;

const BANCO_FICTICIO = '999';
const EMAIL_PERMITIDO = /@(?:anthropic\.com|example\.(?:com|org|br))$/i;

/** Placeholder óbvio (000.000.000-00) não é dado de ninguém. */
function ehPlaceholder(texto) {
  return new Set(texto.replace(/\D/g, '')).size === 1;
}

/** Só os dígitos de um trecho, para saber de que banco "é" uma linha pontuada. */
function soDigitos(texto) {
  return texto.replace(/\D/g, '');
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
    if (/\.(mjs|js|json|md|ps1|sh|txt|yml|yaml)$/i.test(entrada.name)) achados.push(completo);
  }
  return achados;
}

test('nenhum arquivo carrega CPF, CNPJ, código real, e-mail ou caminho pessoal', async () => {
  const arquivos = await arquivosDeTexto(RAIZ_VARREDURA);
  assert.ok(arquivos.length > 5, 'a varredura precisa achar os arquivos');

  const problemas = [];
  const registrar = (relativo, nome, casado) => problemas.push(`${relativo}: ${nome} "${casado}"`);

  for (const arquivo of arquivos) {
    const conteudo = await fs.readFile(arquivo, 'utf8');
    const relativo = path.relative(RAIZ_VARREDURA, arquivo);

    for (const [nome, re] of [
      ['CPF', RE_CPF],
      ['CNPJ', RE_CNPJ],
    ]) {
      re.lastIndex = 0;
      for (const casado of conteudo.matchAll(re)) {
        if (ehPlaceholder(casado[0])) continue;
        registrar(relativo, nome, casado[0]);
      }
    }

    for (const [nome, re] of [
      ['código de 47 dígitos', RE_CODIGO_47],
      ['código de 44 dígitos', RE_CODIGO_44],
    ]) {
      re.lastIndex = 0;
      for (const casado of conteudo.matchAll(re)) {
        if (!casado[0].startsWith(BANCO_FICTICIO)) {
          registrar(relativo, nome, casado[0]);
        }
      }
    }

    RE_LINHA_PONTUADA.lastIndex = 0;
    for (const casado of conteudo.matchAll(RE_LINHA_PONTUADA)) {
      const digitos = soDigitos(casado[0]);
      if (digitos.length >= 44 && !digitos.startsWith(BANCO_FICTICIO)) {
        registrar(relativo, 'linha pontuada fora do banco fictício', digitos);
      }
    }

    RE_EMAIL.lastIndex = 0;
    for (const casado of conteudo.matchAll(RE_EMAIL)) {
      if (EMAIL_PERMITIDO.test(casado[0])) continue;
      registrar(relativo, 'e-mail', casado[0]);
    }

    RE_CAMINHO_PESSOAL.lastIndex = 0;
    for (const casado of conteudo.matchAll(RE_CAMINHO_PESSOAL)) {
      registrar(relativo, 'caminho de máquina real', casado[0]);
    }
  }

  assert.deepEqual(problemas, []);
});

test('a guarda reconhece os padrões que deveria pegar e deixa os sintéticos passar', () => {
  // Cópias sem a flag `g`: `test()` com `g` avança lastIndex e o próximo
  // `test()` começaria do meio da string.
  const semG = (re) => new RegExp(re.source);
  const cpf = ['123', '456', '789', '01'].join('.');
  const cnpj = `${['12', '345', '678'].join('.')}/0001-90`;
  const codigo47 = `237${'9'.repeat(44)}`;
  const codigo44 = linhaParaCodigo(montarLinha({ banco: '237' }));
  const pontuadaDeBancoReal = imprimirLinha(montarLinha({ banco: '237' }));
  const email = ['fulano', 'provedor.com.br'].join('@');
  const caminhoWindows = ['C:', 'Users', 'fulano', 'arquivo.txt'].join('\\');
  const caminhoUnix = ['/home', 'fulano', 'arquivo.txt'].join('/');

  assert.equal(semG(RE_CPF).test(cpf), true);
  assert.equal(semG(RE_CNPJ).test(cnpj), true);
  assert.equal(semG(RE_CODIGO_47).test(codigo47), true);
  assert.equal(semG(RE_CODIGO_44).test(codigo44), true);
  assert.equal(semG(RE_LINHA_PONTUADA).test(pontuadaDeBancoReal), true);
  assert.equal(semG(RE_EMAIL).test(email), true);
  assert.equal(semG(RE_CAMINHO_PESSOAL).test(caminhoWindows), true);
  assert.equal(semG(RE_CAMINHO_PESSOAL).test(caminhoUnix), true);
  assert.equal(ehPlaceholder('000.000.000-00'), true);
  assert.equal(ehPlaceholder(cpf), false);

  // Sintético (banco 999) casa com as regras de forma, mas é permitido pela
  // regra do banco fictício — que é o que a guarda registra.
  assert.equal(montarLinha().startsWith(BANCO_FICTICIO), true);
  assert.equal(linhaParaCodigo(montarLinha()).startsWith(BANCO_FICTICIO), true);
  const pontuadaSintetica = semG(RE_LINHA_PONTUADA).exec(imprimirLinha(montarLinha()))[0];
  assert.equal(soDigitos(pontuadaSintetica).startsWith(BANCO_FICTICIO), true);
});
