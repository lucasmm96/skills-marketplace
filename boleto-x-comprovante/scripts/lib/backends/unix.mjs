/**
 * Backend de Linux/macOS: `pdftotext` para PDFs (camada de texto, exata) e
 * `tesseract` para imagens. `pdftoppm` entra só quando o PDF não tem camada de
 * texto, e o ImageMagick é opcional (só ajuda em captura pequena).
 *
 * Status: experimental. O comportamento do tesseract nestas capturas ainda não
 * foi medido — ver o spike descrito no README antes de confiar nele.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { executar, comPool } from '../exec.mjs';

export const nome = 'unix';

/** Idiomas pedidos ao tesseract; o primeiro que existir vale. */
const IDIOMAS = 'por+eng';

/** Texto com menos dígitos que isto vindo do pdftotext dispara o OCR. */
const MINIMO_DIGITOS_TEXTO = 20;

const INSTALACAO = {
  linux: 'sudo apt install poppler-utils tesseract-ocr tesseract-ocr-por',
  darwin: 'brew install poppler tesseract tesseract-lang',
};

export function descrever() {
  return 'pdftotext + tesseract (poppler-utils, tesseract-ocr com o idioma português)';
}

export function requerInstalacao() {
  const comando = INSTALACAO[process.platform] ?? 'instale poppler-utils e tesseract-ocr';
  return [comando, '(opcional) ImageMagick, para ampliar capturas pequenas'];
}

async function existe(comando) {
  try {
    await executar(comando, ['--version'], { timeoutMs: 15000 });
    return true;
  } catch (erro) {
    if (erro && erro.code === 'ENOENT') return false;
    // Achou o binário mas ele não gostou do argumento: existe.
    return true;
  }
}

/** Quais ferramentas externas estão disponíveis nesta máquina. */
export async function ferramentas() {
  const nomes = ['pdftotext', 'pdftoppm', 'tesseract', 'magick', 'convert'];
  const achadas = {};
  await Promise.all(
    nomes.map(async (comando) => {
      achadas[comando] = await existe(comando);
    }),
  );
  achadas.imagem = achadas.magick ? 'magick' : achadas.convert ? 'convert' : null;
  return achadas;
}

export async function disponivel() {
  if (process.platform === 'win32') return false;
  const t = await ferramentas();
  return Boolean(t.pdftotext || t.tesseract);
}

function psmDaTentativa(tentativa) {
  if (tentativa <= 1) return '3';
  if (tentativa === 2) return '6';
  return '11';
}

function dpiDaTentativa(tentativa) {
  if (tentativa <= 1) return 200;
  if (tentativa === 2) return 250;
  return 300;
}

/** Amplia e realça o contraste com o ImageMagick, se ele existir. */
async function preprocessar(comando, caminho, tentativa) {
  if (!comando || tentativa <= 1) return null;
  const escala = tentativa >= 3 ? '300%' : '200%';
  const { codigo, stdout } = await executar(
    comando,
    [caminho, '-colorspace', 'Gray', '-resize', escala, '-contrast-stretch', '1%x1%', 'png:-'],
    { binario: true, timeoutMs: 120000 },
  );
  if (codigo !== 0 || stdout.length === 0) return null;
  return stdout;
}

async function ocrImagem(caminho, tentativa, ferramentaImagem) {
  const argumentos = ['stdin', 'stdout', '-l', IDIOMAS, '--psm', psmDaTentativa(tentativa)];
  const preprocessado = await preprocessar(ferramentaImagem, caminho, tentativa);
  if (preprocessado) {
    const { stdout } = await executar('tesseract', argumentos, {
      entrada: preprocessado,
      timeoutMs: 180000,
    });
    return stdout;
  }
  const { stdout } = await executar('tesseract', [caminho, 'stdout', '-l', IDIOMAS, '--psm', psmDaTentativa(tentativa)], {
    timeoutMs: 180000,
  });
  return stdout;
}

/**
 * PDF sem camada de texto: renderiza cada página em PNG e passa pelo tesseract.
 * O render vai para um diretório temporário privado, fora da pasta de dados, e
 * é apagado antes de voltar.
 */
async function ocrPdf(caminho, tentativa, ferramentaImagem) {
  const dpi = dpiDaTentativa(tentativa);
  const temporario = await fs.mkdtemp(path.join(os.tmpdir(), 'conferir-'));
  try {
    const prefixo = path.join(temporario, 'pagina');
    const { codigo, stderr } = await executar(
      'pdftoppm',
      ['-r', String(dpi), '-png', caminho, prefixo],
      { timeoutMs: 300000 },
    );
    if (codigo !== 0) throw new Error(`pdftoppm falhou: ${stderr.trim() || `código ${codigo}`}`);

    const arquivos = (await fs.readdir(temporario))
      .filter((nome) => nome.endsWith('.png'))
      .sort();
    const textos = [];
    for (const arquivo of arquivos) {
      const preprocessado = await preprocessar(ferramentaImagem, path.join(temporario, arquivo), tentativa);
      if (preprocessado) {
        const { stdout } = await executar(
          'tesseract',
          ['stdin', 'stdout', '-l', IDIOMAS, '--psm', psmDaTentativa(tentativa)],
          { entrada: preprocessado, timeoutMs: 180000 },
        );
        textos.push(stdout);
      } else {
        const { stdout } = await executar(
          'tesseract',
          [path.join(temporario, arquivo), 'stdout', '-l', IDIOMAS, '--psm', psmDaTentativa(tentativa)],
          { timeoutMs: 180000 },
        );
        textos.push(stdout);
      }
    }
    return { texto: textos.join('\n'), paginas: arquivos.length };
  } finally {
    await fs.rm(temporario, { recursive: true, force: true }).catch(() => {});
  }
}

async function lerItem(item, tentativa, ferramenta) {
  const base = {
    id: item.id,
    texto: '',
    largura: 0,
    altura: 0,
    paginas: 0,
    tentativa,
    erro: null,
  };

  try {
    if (item.tipo === 'pdf') {
      if (tentativa <= 1 && ferramenta.pdftotext) {
        const { stdout, codigo, stderr } = await executar(
          'pdftotext',
          ['-layout', '-enc', 'UTF-8', item.caminho, '-'],
          { timeoutMs: 120000 },
        );
        if (codigo !== 0) throw new Error(`pdftotext falhou: ${stderr.trim() || `código ${codigo}`}`);
        const digitos = stdout.replace(/\D/g, '').length;
        if (digitos >= MINIMO_DIGITOS_TEXTO) return { ...base, texto: stdout };
        if (!ferramenta.pdftoppm || !ferramenta.tesseract) return { ...base, texto: stdout };
      }
      if (!ferramenta.pdftoppm || !ferramenta.tesseract) {
        throw new Error('pdftoppm e tesseract são necessários para PDF sem camada de texto');
      }
      const { texto, paginas } = await ocrPdf(item.caminho, tentativa, ferramenta.imagem);
      return { ...base, texto, paginas };
    }

    if (!ferramenta.tesseract) throw new Error('tesseract não está instalado');
    const texto = await ocrImagem(item.caminho, tentativa, ferramenta.imagem);
    return { ...base, texto, paginas: 1 };
  } catch (erro) {
    return { ...base, erro: erro.message };
  }
}

/**
 * @param {Array<{id: string, caminho: string, tipo: 'pdf'|'imagem'}>} itens
 * @param {{tentativa?: number, concorrencia?: number}} [opcoes]
 * @returns {Promise<Map<string, object>>}
 */
export async function ler(itens, opcoes = {}) {
  const { tentativa = 1, concorrencia = 4 } = opcoes;
  if (itens.length === 0) return new Map();

  const ferramenta = await ferramentas();
  const resultados = await comPool(itens, concorrencia, (item) => lerItem(item, tentativa, ferramenta));

  const mapa = new Map();
  for (const resultado of resultados) mapa.set(resultado.id, resultado);
  return mapa;
}
