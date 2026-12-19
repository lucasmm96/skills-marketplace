/**
 * Leitura de JPEG e PNG e geometria da página.
 *
 * JPEG não é decodificado: os bytes do SOI ao EOI são incorporados como estão
 * (/DCTDecode). PNG é decodificado em ./png.mjs e vira pixels de 8 bits.
 * A orientação EXIF do JPEG não altera pixels: entra na matriz de desenho.
 */

import { ErroPdf, ErroUso } from './erros.mjs';
import { decodificarPng as decodificarPngBruto } from './png.mjs';

const ASSINATURA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export const A4 = { largura: 595.276, altura: 841.89 };

/** @returns {'jpeg'|'png'|null} Formato reconhecido pelo conteúdo, ou null. */
export function detectarFormato(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(ASSINATURA_PNG)) return 'png';
  return null;
}

/** @returns {'jpeg'|'png'} */
export function identificar(buf) {
  const formato = detectarFormato(buf);
  if (formato) return formato;
  throw new ErroPdf(
    'FORMATO_NAO_SUPORTADO',
    'formato de imagem não suportado: aceito só JPEG e PNG (identificados pelo conteúdo, não pela extensão)',
  );
}

// ------------------------------------------------------------------ JPEG

function lerOrientacaoExif(segmento) {
  // segmento começa depois do marcador+comprimento; deve ser "Exif\0\0"
  if (segmento.length < 14 || segmento.subarray(0, 6).toString('latin1') !== 'Exif\0\0') return 1;
  const tiff = segmento.subarray(6);
  const ordem = tiff.subarray(0, 2).toString('latin1');
  const le = ordem === 'II';
  const be = ordem === 'MM';
  if (!le && !be) return 1;
  const u16 = (p) => (le ? tiff.readUInt16LE(p) : tiff.readUInt16BE(p));
  const u32 = (p) => (le ? tiff.readUInt32LE(p) : tiff.readUInt32BE(p));
  if (tiff.length < 8 || u16(2) !== 42) return 1;
  const desloc = u32(4);
  if (desloc + 2 > tiff.length) return 1;
  const quantidade = u16(desloc);
  for (let i = 0; i < quantidade; i++) {
    const base = desloc + 2 + i * 12;
    if (base + 12 > tiff.length) return 1;
    if (u16(base) === 0x0112) {
      const tipo = u16(base + 2);
      if (tipo !== 3) return 1;
      const valor = u16(base + 8);
      return valor >= 1 && valor <= 8 ? valor : 1;
    }
  }
  return 1;
}

/**
 * Lê a estrutura de marcadores do JPEG, valida o frame e acha o EOI.
 * @returns {{largura: number, altura: number, componentes: number, orientacao: number, fim: number}}
 */
export function analisarJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    throw new ErroPdf('JPEG_INVALIDO', 'assinatura JPEG (SOI) ausente');
  }
  let pos = 2;
  let frame = null;
  let orientacao = 1;
  let fim = -1;

  while (pos < buf.length) {
    if (buf[pos] !== 0xff) {
      if (frame) {
        // Dentro deu erro de estado: não estamos mais em cabeçalho.
        break;
      }
      throw new ErroPdf('JPEG_INVALIDO', `esperava um marcador JPEG na posição ${pos}`);
    }
    while (pos < buf.length && buf[pos] === 0xff) pos += 1;
    if (pos >= buf.length) break;
    const marcador = buf[pos];
    pos += 1;

    if (marcador === 0xd9) {
      fim = pos;
      break;
    }
    if (marcador === 0x00 || marcador === 0x01 || (marcador >= 0xd0 && marcador <= 0xd8)) {
      // 0x00 não é marcador de verdade; 0x01 e RST/SOI são standalone.
      if (marcador === 0x00) throw new ErroPdf('JPEG_INVALIDO', 'byte de preenchimento 0xFF 0x00 fora de scan');
      continue;
    }
    if (pos + 2 > buf.length) throw new ErroPdf('JPEG_INVALIDO', 'segmento JPEG truncado');
    const comprimento = buf.readUInt16BE(pos);
    if (comprimento < 2 || pos + comprimento > buf.length) {
      throw new ErroPdf('JPEG_INVALIDO', 'segmento JPEG com comprimento inválido');
    }
    const segmento = buf.subarray(pos + 2, pos + comprimento);
    pos += comprimento;

    if (marcador === 0xe1 && orientacao === 1) {
      try {
        orientacao = lerOrientacaoExif(segmento);
      } catch {
        orientacao = 1;
      }
    } else if (marcador === 0xc0 || marcador === 0xc1 || marcador === 0xc2) {
      if (segmento.length < 6) throw new ErroPdf('JPEG_INVALIDO', 'cabeçalho de frame JPEG truncado');
      const precisao = segmento[0];
      const altura = segmento.readUInt16BE(1);
      const largura = segmento.readUInt16BE(3);
      const componentes = segmento[5];
      if (precisao !== 8) {
        throw new ErroPdf('JPEG_NAO_SUPORTADO', `JPEG com ${precisao} bits por componente não é suportado`);
      }
      if (largura === 0 || altura === 0) {
        throw new ErroPdf('IMAGEM_SEM_PIXELS', 'JPEG com largura ou altura zero');
      }
      if (componentes === 4) {
        throw new ErroPdf('JPEG_CMYK_NAO_SUPORTADO', 'JPEG CMYK/YCCK não é suportado');
      }
      if (componentes !== 1 && componentes !== 3) {
        throw new ErroPdf('JPEG_NAO_SUPORTADO', `JPEG com ${componentes} componentes não é suportado`);
      }
      frame = { largura, altura, componentes };
    } else if (
      (marcador >= 0xc3 && marcador <= 0xcf && marcador !== 0xc4 && marcador !== 0xc8 && marcador !== 0xcc)
    ) {
      throw new ErroPdf('JPEG_NAO_SUPORTADO', 'JPEG sem perda/aritmético/hierárquico não é suportado');
    } else if (marcador === 0xda) {
      if (!frame) throw new ErroPdf('JPEG_INVALIDO', 'scan JPEG antes do cabeçalho de frame');
      // Dados de entrada do scan: terminam no próximo marcador que não seja
      // RST nem FF 00 (byte stuffing).
      let p = pos;
      let achou = false;
      while (p + 1 < buf.length) {
        if (buf[p] !== 0xff) {
          p += 1;
          continue;
        }
        const seguinte = buf[p + 1];
        if (seguinte === 0x00 || (seguinte >= 0xd0 && seguinte <= 0xd7)) {
          p += 2;
          continue;
        }
        if (seguinte === 0xff) {
          p += 1;
          continue;
        }
        pos = p;
        achou = true;
        break;
      }
      if (!achou) throw new ErroPdf('JPEG_INVALIDO', 'scan JPEG sem marcador de fim');
    }
  }

  if (!frame) throw new ErroPdf('JPEG_INVALIDO', 'JPEG sem cabeçalho de frame (SOF)');
  if (fim < 0) throw new ErroPdf('JPEG_INVALIDO', 'JPEG sem marcador EOI (0xFFD9)');

  return { ...frame, orientacao, fim };
}

/**
 * @param {Buffer} buf
 * @returns {{formato: 'jpeg', largura: number, altura: number,
 *            espaco: 'DeviceGray'|'DeviceRGB', dados: Buffer,
 *            orientacao: number, codificacao: 'DCTDecode'}}
 */
export function decodificarJpeg(buf) {
  const info = analisarJpeg(buf);
  return {
    formato: 'jpeg',
    largura: info.largura,
    altura: info.altura,
    espaco: info.componentes === 1 ? 'DeviceGray' : 'DeviceRGB',
    dados: buf.subarray(0, info.fim),
    orientacao: info.orientacao,
    codificacao: 'DCTDecode',
  };
}

// ------------------------------------------------------------------- PNG

/**
 * @param {Buffer} buf
 * @returns {{formato: 'png', largura: number, altura: number,
 *            espaco: 'DeviceGray'|'DeviceRGB', pixels: Buffer,
 *            alpha: Buffer|null, orientacao: number, codificacao: 'FlateDecode'}}
 */
export function decodificarPng(buf) {
  const img = decodificarPngBruto(buf);
  return { formato: 'png', ...img, orientacao: 1, codificacao: 'FlateDecode' };
}

/** Detecta e decodifica qualquer imagem aceita. */
export function decodificarImagem(buf) {
  const formato = identificar(buf);
  return formato === 'jpeg' ? decodificarJpeg(buf) : decodificarPng(buf);
}

// --------------------------------------------------------------- geometria

// Matriz PDF [a b c d e f] que leva o quadrado unitário da imagem (u,v) para
// o quadrado unitário exibido (x,y) conforme cada orientação EXIF.
// x' = a*u + c*v + e ; y' = b*u + d*v + f.
const MATRIZES_ORIENTACAO = {
  1: [1, 0, 0, 1, 0, 0],
  2: [-1, 0, 0, 1, 1, 0],
  3: [-1, 0, 0, -1, 1, 1],
  4: [1, 0, 0, -1, 0, 1],
  5: [0, -1, -1, 0, 1, 1],
  6: [0, -1, 1, 0, 0, 1],
  7: [0, 1, 1, 0, 0, 0],
  8: [0, 1, -1, 0, 1, 0],
};

export function orientacoesTrocamLados(orientacao) {
  return orientacao >= 5 && orientacao <= 8;
}

/** Dimensões exibidas (px) depois de aplicar a orientação EXIF. */
export function dimensoesExibidas(imagem) {
  return orientacoesTrocamLados(imagem.orientacao)
    ? { largura: imagem.altura, altura: imagem.largura }
    : { largura: imagem.largura, altura: imagem.altura };
}

function arredondar(n) {
  return Math.round(n * 10000) / 10000;
}

/**
 * Calcula a página e a matriz cm que desenha a imagem inteira.
 *
 * Modo padrão (A4): a página acompanha a orientação da imagem (paisagem se a
 * imagem exibida é mais larga), imagem encaixada sem recorte, centralizada,
 * com margem em mm. `--natural`: página do tamanho da imagem em pontos
 * (px * 72 / dpi).
 *
 * @returns {{larguraPt: number, alturaPt: number, cm: number[]}}
 */
export function geometriaDaPagina(imagem, { natural = false, dpi = 72, margemMm = 10 } = {}) {
  const { largura: dispW, altura: dispH } = dimensoesExibidas(imagem);
  let larguraPt;
  let alturaPt;
  let x0;
  let y0;
  let desenhoW;
  let desenhoH;

  if (natural) {
    if (!Number.isFinite(dpi) || dpi <= 0) throw new ErroUso('--dpi precisa ser um número positivo');
    larguraPt = arredondar((dispW * 72) / dpi);
    alturaPt = arredondar((dispH * 72) / dpi);
    x0 = 0;
    y0 = 0;
    desenhoW = larguraPt;
    desenhoH = alturaPt;
  } else {
    if (!Number.isFinite(margemMm) || margemMm < 0) throw new ErroUso('--margem precisa ser um número ≥ 0');
    const margemPt = (margemMm * 72) / 25.4;
    if (margemPt * 2 >= Math.min(A4.largura, A4.altura)) {
      throw new ErroUso('--margem grande demais para a página A4');
    }
    const paisagem = dispW > dispH;
    larguraPt = paisagem ? A4.altura : A4.largura;
    alturaPt = paisagem ? A4.largura : A4.altura;
    const utilW = larguraPt - margemPt * 2;
    const utilH = alturaPt - margemPt * 2;
    const escala = Math.min(utilW / dispW, utilH / dispH);
    desenhoW = arredondar(dispW * escala);
    desenhoH = arredondar(dispH * escala);
    x0 = arredondar((larguraPt - desenhoW) / 2);
    y0 = arredondar((alturaPt - desenhoH) / 2);
  }

  const [ta, tb, tc, td, te, tf] = MATRIZES_ORIENTACAO[imagem.orientacao] ?? MATRIZES_ORIENTACAO[1];
  const cm = [
    arredondar(desenhoW * ta),
    arredondar(desenhoH * tb),
    arredondar(desenhoW * tc),
    arredondar(desenhoH * td),
    arredondar(x0 + desenhoW * te),
    arredondar(y0 + desenhoH * tf),
  ];
  return { larguraPt, alturaPt, cm };
}
