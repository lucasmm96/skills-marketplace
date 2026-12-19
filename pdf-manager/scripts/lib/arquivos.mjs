/**
 * Listagem e ordenação de arquivos para montar comandos sem depender de
 * `ls`/`dir` nem de ordenação feita pelo modelo.
 *
 * A ordem é alfabética em pt-BR: caixa e acento não mudam a comparação
 * principal, números ficam em ordem natural ("2" antes de "10") e o empate é
 * desfeito por code unit para o resultado não depender da ordem de leitura
 * da pasta.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import { ErroUso } from './erros.mjs';
import { detectarFormato } from './imagem.mjs';
import { temCabecalhoPdf } from './leitura_pdf.mjs';

const COLATOR = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
const CABECALHO_BYTES = 1024;

/** @type {readonly string[]} */
export const FILTROS = Object.freeze(['tudo', 'imagens', 'pdfs']);

/** @returns {number} Ordem alfabética pt-BR, com desempate determinístico. */
export function compararAlfabeticamente(a, b) {
  const c = COLATOR.compare(a, b);
  if (c !== 0) return c;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** @param {string[]} lista @returns {string[]} Cópia ordenada. */
export function ordenarAlfabeticamente(lista) {
  return [...lista].sort(compararAlfabeticamente);
}

async function lerCabecalho(caminho) {
  let arquivo;
  try {
    arquivo = await fs.open(caminho, 'r');
    const buf = Buffer.alloc(CABECALHO_BYTES);
    const { bytesRead } = await arquivo.read(buf, 0, CABECALHO_BYTES, 0);
    return buf.subarray(0, bytesRead);
  } catch (erro) {
    throw new ErroUso(`não consegui ler ${caminho}: ${erro.message}`, 'ERRO_IO');
  } finally {
    await arquivo?.close().catch(() => {});
  }
}

/**
 * Lista os arquivos regulares de uma pasta (sem entrar em subpastas), já em
 * ordem alfabética. Com filtro `imagens`/`pdfs`, o tipo vem do conteúdo
 * (mesmas assinaturas que `imagem` e `mesclar` aceitam), não da extensão.
 *
 * @param {string} pasta
 * @param {{filtro?: 'tudo'|'imagens'|'pdfs'}} [opcoes]
 * @returns {Promise<string[]>} caminhos absolutos
 */
export async function listarArquivos(pasta, { filtro = 'tudo' } = {}) {
  if (!FILTROS.includes(filtro)) throw new ErroUso(`filtro desconhecido: ${filtro}`);
  const absoluta = path.resolve(pasta);
  const info = await fs.stat(absoluta).catch(() => null);
  if (!info) {
    throw new ErroUso(`diretório não encontrado: ${absoluta}`, 'DIRETORIO_NAO_ENCONTRADO');
  }
  if (!info.isDirectory()) {
    throw new ErroUso(`não é um diretório: ${absoluta}`, 'DIRETORIO_NAO_ENCONTRADO');
  }

  let entradas;
  try {
    entradas = await fs.readdir(absoluta, { withFileTypes: true });
  } catch (erro) {
    throw new ErroUso(`não consegui ler ${absoluta}: ${erro.message}`, 'ERRO_IO');
  }

  const arquivos = entradas.filter((e) => e.isFile()).map((e) => path.join(absoluta, e.name));
  if (filtro === 'tudo') return ordenarAlfabeticamente(arquivos);

  const selecionados = [];
  for (const caminho of arquivos) {
    const cabecalho = await lerCabecalho(caminho);
    const serve =
      filtro === 'imagens' ? detectarFormato(cabecalho) !== null : temCabecalhoPdf(cabecalho);
    if (serve) selecionados.push(caminho);
  }
  return ordenarAlfabeticamente(selecionados);
}
