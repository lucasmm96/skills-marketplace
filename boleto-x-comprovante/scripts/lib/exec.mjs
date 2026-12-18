/** Execução de subprocesso com entrada opcional e saída em UTF-8. */

import { spawn } from 'node:child_process';

/**
 * @param {string} comando
 * @param {string[]} argumentos
 * @param {{entrada?: string|Buffer|null, timeoutMs?: number, ambiente?: object,
 *          binario?: boolean}} [opcoes]
 *   `binario` devolve o stdout como Buffer em vez de string — necessário para
 *   encadear a saída PNG do ImageMagick no tesseract.
 * @returns {Promise<{codigo: number, stdout: string|Buffer, stderr: string}>}
 */
export function executar(comando, argumentos, opcoes = {}) {
  const { entrada = null, timeoutMs = 120000, ambiente = {}, binario = false } = opcoes;
  return new Promise((resolve, reject) => {
    let filho;
    try {
      filho = spawn(comando, argumentos, {
        windowsHide: true,
        env: { ...process.env, ...ambiente },
      });
    } catch (erro) {
      reject(erro);
      return;
    }

    const pedacos = [];
    let stderr = '';
    let estourou = false;
    let temporizador = null;

    if (timeoutMs > 0) {
      temporizador = setTimeout(() => {
        estourou = true;
        filho.kill();
      }, timeoutMs);
    }

    filho.stdout.on('data', (pedaco) => pedacos.push(pedaco));
    filho.stderr.setEncoding('utf8');
    filho.stderr.on('data', (pedaco) => {
      stderr += pedaco;
    });
    filho.on('error', (erro) => {
      if (temporizador) clearTimeout(temporizador);
      reject(erro);
    });
    filho.on('close', (codigo) => {
      if (temporizador) clearTimeout(temporizador);
      if (estourou) {
        reject(new Error(`${comando} excedeu ${timeoutMs} ms`));
        return;
      }
      const bruto = Buffer.concat(pedacos);
      resolve({
        codigo: codigo ?? -1,
        stdout: binario ? bruto : bruto.toString('utf8'),
        stderr,
      });
    });

    if (entrada !== null && entrada !== undefined) filho.stdin.end(entrada);
    else filho.stdin.end();
  });
}

/** Roda `tarefas` com no máximo `limite` em paralelo, preservando a ordem. */
export async function comPool(itens, limite, tarefa) {
  const resultados = new Array(itens.length);
  let proximo = 0;
  const quantos = Math.max(1, Math.min(limite, itens.length));
  const trabalhadores = Array.from({ length: quantos }, async () => {
    for (;;) {
      const indice = proximo;
      proximo += 1;
      if (indice >= itens.length) return;
      resultados[indice] = await tarefa(itens[indice], indice);
    }
  });
  await Promise.all(trabalhadores);
  return resultados;
}
