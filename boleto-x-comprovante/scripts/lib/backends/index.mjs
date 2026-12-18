/**
 * Escolha do backend. O padrão é `auto`: no Windows usa as APIs do sistema, no
 * resto usa poppler + tesseract. Nunca escolhe em silêncio — quem chama recebe
 * o nome do backend e o relatório mostra qual foi usado.
 */

import * as unix from './unix.mjs';
import * as windows from './windows.mjs';

export const BACKENDS = { windows, unix };

export const NOMES = Object.keys(BACKENDS);

/**
 * @param {'auto'|'windows'|'unix'} preferencia
 * @returns {Promise<object|null>} o módulo do backend, ou null se nenhum serve
 */
export async function escolher(preferencia = 'auto') {
  if (preferencia !== 'auto') {
    const backend = BACKENDS[preferencia];
    if (!backend) {
      throw new Error(`backend desconhecido: ${preferencia} (use ${NOMES.join(', ')} ou auto)`);
    }
    if (!(await backend.disponivel())) {
      throw new Error(
        `o backend "${preferencia}" não está disponível nesta máquina. ` +
          `Rode "doctor" para ver o que falta instalar.`,
      );
    }
    return backend;
  }

  const preferido = process.platform === 'win32' ? windows : unix;
  if (await preferido.disponivel()) return preferido;

  for (const backend of Object.values(BACKENDS)) {
    if (backend === preferido) continue;
    if (await backend.disponivel()) return backend;
  }
  return null;
}

/** Estado de cada backend, para o comando `doctor`. */
export async function diagnostico() {
  const linhas = [];
  for (const [nome, backend] of Object.entries(BACKENDS)) {
    const ok = await backend.disponivel();
    linhas.push({
      nome,
      disponivel: ok,
      descricao: backend.descrever(),
      instalacao: ok ? [] : backend.requerInstalacao(),
    });
  }
  return linhas;
}
