/**
 * Listagem, classificação e ordenação de arquivos para montar comandos sem
 * depender de `ls`/`dir` nem de ordenação feita pelo modelo.
 *
 * A ordem é alfabética em pt-BR: caixa e acento não mudam a comparação
 * principal, números ficam em ordem natural ("2" antes de "10") e o empate é
 * desfeito por code unit para o resultado não depender da ordem de leitura
 * da pasta. A chave é o nome do arquivo original, com a extensão: dois
 * arquivos de mesmo nome-base (`nota.jpg` e `nota.pdf`) são ordenados pela
 * extensão.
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

/** @type {Readonly<Record<'imagens'|'pdfs', 'IMG'|'PDF'>}} */
const TIPO_POR_FILTRO = Object.freeze({ imagens: 'IMG', pdfs: 'PDF' });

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

/**
 * Tipo de um arquivo pelo conteúdo, nunca pela extensão.
 *
 * `IMG`: assinatura de JPEG ou PNG no primeiro byte (a mesma regra que o
 * comando `imagem` aceita). `PDF`: `%PDF-` nos primeiros 1024 bytes sem
 * assinatura de imagem antes (a mesma regra do leitor). `OUTRO`: nenhum dos
 * dois. A assinatura de imagem vale mais que o cabeçalho de PDF — um arquivo
 * que começa como JPEG ou PNG é imagem mesmo que traga `%PDF-` em seguida —,
 * então `--imagens`, `--pdfs`, `mesclar` e `pasta` classificam do mesmo jeito.
 *
 * @param {Buffer} buf começo do arquivo (até 1024 bytes) ou o arquivo inteiro
 * @returns {'IMG'|'PDF'|'OUTRO'}
 */
export function classificarConteudo(buf) {
  if (detectarFormato(buf)) return 'IMG';
  return temCabecalhoPdf(buf) ? 'PDF' : 'OUTRO';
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

async function abrirPasta(pasta) {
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
  return { absoluta, entradas };
}

function ordenarPorCaminho(registros) {
  return [...registros].sort((a, b) => compararAlfabeticamente(a.caminho, b.caminho));
}

/**
 * Lista os arquivos regulares de uma pasta (sem entrar em subpastas), já em
 * ordem alfabética, e as subpastas que ficaram de fora.
 *
 * O tipo vem do conteúdo, não da extensão. Sem `comTipo` e com o filtro padrão
 * `tudo`, nenhum arquivo é aberto; nos outros casos só o começo de cada arquivo
 * (até 1024 bytes) é lido.
 *
 * @param {string} pasta
 * @param {{filtro?: 'tudo'|'imagens'|'pdfs', comTipo?: boolean}} [opcoes]
 *   `comTipo` devolve o tipo de cada arquivo (`classificarConteudo`).
 * @returns {Promise<{
 *   pasta: string,
 *   arquivos: Array<{caminho: string, tipo: 'IMG'|'PDF'|'OUTRO'|null}>,
 *   subpastas: string[],
 * }>} caminhos absolutos
 */
export async function inspecionarPasta(pasta, { filtro = 'tudo', comTipo = false } = {}) {
  if (!FILTROS.includes(filtro)) throw new ErroUso(`filtro desconhecido: ${filtro}`);
  const { absoluta, entradas } = await abrirPasta(pasta);
  const subpastas = ordenarAlfabeticamente(
    entradas.filter((e) => e.isDirectory()).map((e) => path.join(absoluta, e.name)),
  );
  const arquivos = entradas.filter((e) => e.isFile()).map((e) => path.join(absoluta, e.name));

  if (filtro === 'tudo' && !comTipo) {
    const caminhos = ordenarAlfabeticamente(arquivos).map((caminho) => ({ caminho, tipo: null }));
    return { pasta: absoluta, arquivos: caminhos, subpastas };
  }

  const selecionados = [];
  for (const caminho of arquivos) {
    const tipo = classificarConteudo(await lerCabecalho(caminho));
    if (filtro !== 'tudo' && tipo !== TIPO_POR_FILTRO[filtro]) continue;
    selecionados.push({ caminho, tipo });
  }
  return { pasta: absoluta, arquivos: ordenarPorCaminho(selecionados), subpastas };
}

/**
 * Caminhos absolutos dos arquivos regulares de uma pasta (sem entrar em
 * subpastas), em ordem alfabética. Com filtro `imagens`/`pdfs`, só os que têm
 * o conteúdo correspondente (`classificarConteudo`).
 *
 * @param {string} pasta
 * @param {{filtro?: 'tudo'|'imagens'|'pdfs'}} [opcoes]
 * @returns {Promise<string[]>}
 */
export async function listarArquivos(pasta, { filtro = 'tudo' } = {}) {
  const { arquivos } = await inspecionarPasta(pasta, { filtro });
  return arquivos.map(({ caminho }) => caminho);
}
