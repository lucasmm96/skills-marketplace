/**
 * Inventário da pasta: casa cada "Parcela N - Boleto" com o "Parcela N -
 * Comprovante" correspondente. O número é normalizado, então 001 e 1 são a
 * mesma parcela.
 *
 * Nada aqui é fatal: arquivo fora do padrão, órfão (boleto sem comprovante ou
 * vice-versa) e duplicado viram avisos, e o par segue para conferência com o
 * lado que existe.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

/** Extensões que sabemos ler. */
const EXTENSOES = /\.(pdf|png|jpe?g|webp|tiff?|bmp|gif)$/i;

/**
 * Padrão de nome aceito por omissão. Grupo 1 = número da parcela,
 * grupo 2 = "Boleto" ou "Comprovante".
 */
export const PADRAO_PADRAO = /^Parcela\s+(\d+)\s*-\s*(Boleto|Comprovante)\.(pdf|png|jpe?g|webp|tiff?|bmp|gif)$/i;

/** "001" e "1" são a mesma parcela; guarda o número e um rótulo de 3 dígitos. */
function normalizarNumero(bruto) {
  const numero = Number(bruto);
  return { numero, rotulo: String(numero).padStart(3, '0') };
}

function tipoDe(nome) {
  return /\.pdf$/i.test(nome) ? 'pdf' : 'imagem';
}

/**
 * @param {string} pasta
 * @param {{padrao?: RegExp}} [opcoes]
 * @returns {Promise<{pasta: string, pares: object[], orfaos: object[],
 *   foraDoPadrao: object[], duplicados: object[], lacunas: string[]}>}
 */
export async function inventariar(pasta, opcoes = {}) {
  const padrao = opcoes.padrao ?? PADRAO_PADRAO;
  const entradas = await fs.readdir(pasta, { withFileTypes: true });

  const porParcela = new Map();
  const orfaos = [];
  const foraDoPadrao = [];
  const duplicados = [];

  for (const entrada of entradas) {
    if (!entrada.isFile()) continue;
    const nome = entrada.name;
    if (nome.startsWith('.')) continue;
    if (nome.toLowerCase() === 'desktop.ini') continue;

    const casado = padrao.exec(nome);
    if (!casado) {
      foraDoPadrao.push({ nome });
      continue;
    }
    if (!EXTENSOES.test(nome)) {
      foraDoPadrao.push({ nome, motivo: 'extensao' });
      continue;
    }

    const { numero, rotulo } = normalizarNumero(casado[1]);
    const papel = casado[2].toLowerCase() === 'boleto' ? 'boleto' : 'comprovante';
    const arquivo = { nome, caminho: path.resolve(pasta, nome), tipo: tipoDe(nome) };

    if (!porParcela.has(numero)) porParcela.set(numero, { numero, rotulo });
    const par = porParcela.get(numero);
    if (par[papel]) {
      duplicados.push({ parcela: rotulo, papel, nomes: [par[papel].nome, nome] });
      continue;
    }
    par[papel] = arquivo;
  }

  const numeros = [...porParcela.keys()].sort((a, b) => a - b);
  const pares = [];
  for (const numero of numeros) {
    const par = porParcela.get(numero);
    if (!par.boleto || !par.comprovante) {
      orfaos.push({
        parcela: par.rotulo,
        falta: par.boleto ? 'comprovante' : 'boleto',
        presente: (par.boleto ?? par.comprovante).nome,
      });
      continue;
    }
    pares.push({ numero, rotulo: par.rotulo, boleto: par.boleto, comprovante: par.comprovante });
  }

  return {
    pasta: path.resolve(pasta),
    pares,
    orfaos,
    foraDoPadrao,
    duplicados,
    lacunas: acharLacunas(numeros),
  };
}

/** Intervalos de numeração ausentes, compactados: 45-172 em vez de 128 linhas. */
function acharLacunas(numeros) {
  if (numeros.length < 2) return [];
  const lacunas = [];
  for (let i = 1; i < numeros.length; i++) {
    const anterior = numeros[i - 1];
    const atual = numeros[i];
    if (atual - anterior <= 1) continue;
    const inicio = anterior + 1;
    const fim = atual - 1;
    lacunas.push(
      inicio === fim
        ? String(inicio).padStart(3, '0')
        : `${String(inicio).padStart(3, '0')}-${String(fim).padStart(3, '0')}`,
    );
  }
  return lacunas;
}
