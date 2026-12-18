/**
 * Backend do Windows: renderiza PDF e lê imagem com as APIs do próprio
 * sistema, via a ponte `ocr_windows.ps1` (Windows.Data.Pdf + Windows.Media.Ocr).
 * Não depende de nada instalado além do Node.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { executar, comPool } from '../exec.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PONTE = path.resolve(AQUI, '..', '..', 'ocr_windows.ps1');

export const nome = 'windows';

export function descrever() {
  return 'Windows.Data.Pdf + Windows.Media.Ocr via PowerShell 5.1 (nada a instalar)';
}

export function requerInstalacao() {
  return [];
}

/** A ponte roda em powershell.exe 5.1; o PowerShell 7 não tem WinRT. */
export async function disponivel() {
  if (process.platform !== 'win32') return false;
  try {
    const { codigo } = await executar('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '$PSVersionTable.PSVersion.Major',
    ]);
    return codigo === 0;
  } catch {
    return false;
  }
}

function converter(resultado, tentativa) {
  return {
    id: resultado.id,
    texto: resultado.text ?? '',
    largura: resultado.width ?? 0,
    altura: resultado.height ?? 0,
    paginas: resultado.pages ?? 0,
    tentativa: resultado.attempt ?? tentativa,
    erro: resultado.ok ? null : (resultado.error ?? 'erro desconhecido na ponte'),
  };
}

async function rodarLote(itens, tentativa, lang) {
  const carga = JSON.stringify({
    lang,
    jobs: itens.map((item) => ({
      id: item.id,
      // GetFileFromPathAsync exige caminho Win32 com barras invertidas.
      path: path.win32.normalize(item.caminho),
      kind: item.tipo,
      attempt: tentativa,
    })),
  });

  const { codigo, stdout, stderr } = await executar(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PONTE],
    { entrada: carga, timeoutMs: 600000 },
  );

  let json;
  try {
    json = JSON.parse(stdout);
  } catch {
    throw new Error(
      `ponte ocr_windows.ps1 devolveu saída ilegível (código ${codigo}): ` +
        (stderr.trim() || stdout.slice(0, 400) || 'sem saída'),
    );
  }
  if (!json.ok) throw new Error(json.error ?? 'ponte ocr_windows.ps1 falhou');
  return (json.results ?? []).map((r) => converter(r, tentativa));
}

function repartir(itens, partes) {
  const grupos = Array.from({ length: partes }, () => []);
  itens.forEach((item, indice) => grupos[indice % partes].push(item));
  return grupos.filter((grupo) => grupo.length > 0);
}

/**
 * @param {Array<{id: string, caminho: string, tipo: 'pdf'|'imagem'}>} itens
 * @param {{tentativa?: number, concorrencia?: number, lang?: string}} [opcoes]
 * @returns {Promise<Map<string, object>>}
 */
export async function ler(itens, opcoes = {}) {
  const { tentativa = 1, concorrencia = 4, lang = 'pt-BR' } = opcoes;
  if (itens.length === 0) return new Map();

  const partes = repartir(itens, Math.max(1, Math.min(concorrencia, itens.length)));
  const lotes = await comPool(partes, partes.length, (parte) => rodarLote(parte, tentativa, lang));

  const mapa = new Map();
  for (const lote of lotes) {
    for (const resultado of lote) mapa.set(resultado.id, resultado);
  }
  // Qualquer item que a ponte não devolveu conta como falha, não como sucesso mudo.
  for (const item of itens) {
    if (!mapa.has(item.id)) {
      mapa.set(item.id, {
        id: item.id,
        texto: '',
        largura: 0,
        altura: 0,
        paginas: 0,
        tentativa,
        erro: 'a ponte não devolveu resultado para este arquivo',
      });
    }
  }
  return mapa;
}
