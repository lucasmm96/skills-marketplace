/**
 * Geradores sintéticos para os testes: PNG, JPEG e PDFs montados byte a byte.
 * Nada aqui usa dado real nem o escritor de produção — os bytes são montados
 * de propósito para poderem ser estranhos (tombstones, /Prev, Length errado,
 * filtros desconhecidos etc.).
 */

import zlib from 'node:zlib';

// ------------------------------------------------------------------ CRC32

const TABELA = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(dados) {
  let c = 0xffffffff;
  for (let i = 0; i < dados.length; i++) c = TABELA[(c ^ dados[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// -------------------------------------------------------------------- PNG

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function filtrarLinha(tipo, linha, anterior, bpp) {
  const out = Buffer.alloc(linha.length + 1);
  out[0] = tipo;
  for (let x = 0; x < linha.length; x++) {
    const a = x >= bpp ? linha[x - bpp] : 0;
    const b = anterior ? anterior[x] : 0;
    const c = anterior && x >= bpp ? anterior[x - bpp] : 0;
    let pred = 0;
    if (tipo === 1) pred = a;
    else if (tipo === 2) pred = b;
    else if (tipo === 3) pred = (a + b) >> 1;
    else if (tipo === 4) pred = paeth(a, b, c);
    out[x + 1] = (linha[x] - pred) & 0xff;
  }
  return out;
}

function chunkPng(tipo, dados, quebrarCrc = false) {
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  const corpo = Buffer.concat([Buffer.from(tipo, 'latin1'), dados]);
  const crc = Buffer.alloc(4);
  let valor = crc32(corpo);
  if (quebrarCrc) valor ^= 0xffffffff;
  crc.writeUInt32BE(valor >>> 0);
  return Buffer.concat([tamanho, corpo, crc]);
}

/** Empacota amostras de uma linha no layout do PNG (MSB primeiro em < 8 bits). */
export function empacotarAmostras(amostras, bitDepth = 8) {
  if (bitDepth === 8) return Buffer.from(amostras.map((v) => v & 0xff));
  if (bitDepth === 16) {
    const b = Buffer.alloc(amostras.length * 2);
    amostras.forEach((v, i) => b.writeUInt16BE(v & 0xffff, i * 2));
    return b;
  }
  const bytes = Buffer.alloc(Math.ceil((amostras.length * bitDepth) / 8));
  amostras.forEach((v, i) => {
    for (let k = 0; k < bitDepth; k++) {
      if ((v >> (bitDepth - 1 - k)) & 1) {
        const bit = i * bitDepth + k;
        bytes[bit >> 3] |= 1 << (7 - (bit & 7));
      }
    }
  });
  return bytes;
}

const ASSINATURA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * @param {{largura: number, altura: number, bitDepth?: number, tipoCor?: number,
 *          linhas: Buffer[], paleta?: number[][]|Buffer|null, trns?: number[]|Buffer|null,
 *          filtros?: number|number[], dividirIdat?: boolean, quebrarCrc?: boolean,
 *          entrelacado?: number, idat?: Buffer}} opcoes
 */
export function montarPng(opcoes) {
  const {
    largura,
    altura,
    bitDepth = 8,
    tipoCor = 2,
    linhas,
    paleta = null,
    trns = null,
    filtros = 0,
    dividirIdat = false,
    quebrarCrc = false,
    entrelacado = 0,
  } = opcoes;

  const canais = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[tipoCor] ?? 1;
  const bpp = Math.max(1, Math.ceil((canais * bitDepth) / 8));
  const filtradas = linhas.map((linha, y) => {
    const tipo = Array.isArray(filtros) ? filtros[y % filtros.length] : filtros;
    return filtrarLinha(tipo, linha, y > 0 ? linhas[y - 1] : null, bpp);
  });
  const comprimido = zlib.deflateSync(Buffer.concat(filtradas));

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(largura, 0);
  ihdr.writeUInt32BE(altura, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = tipoCor;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = entrelacado;

  const chunks = [chunkPng('IHDR', ihdr, quebrarCrc)];
  if (paleta) {
    const dados = Buffer.isBuffer(paleta) ? paleta : Buffer.from(paleta.flat());
    chunks.push(chunkPng('PLTE', dados));
  }
  if (trns) {
    chunks.push(chunkPng('tRNS', Buffer.isBuffer(trns) ? trns : Buffer.from(trns)));
  }
  if (dividirIdat && comprimido.length > 1) {
    const meio = Math.floor(comprimido.length / 2);
    chunks.push(chunkPng('IDAT', comprimido.subarray(0, meio)));
    chunks.push(chunkPng('IDAT', comprimido.subarray(meio)));
  } else {
    chunks.push(chunkPng('IDAT', comprimido));
  }
  chunks.push(chunkPng('IEND', Buffer.alloc(0)));
  return Buffer.concat([ASSINATURA_PNG, ...chunks]);
}

// ------------------------------------------------------------------- JPEG

function segmento(marcador, dados) {
  const cabecalho = Buffer.from([0xff, marcador]);
  const tamanho = Buffer.alloc(2);
  tamanho.writeUInt16BE(dados.length + 2);
  return Buffer.concat([cabecalho, tamanho, dados]);
}

export function montarExif(orientacao) {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientacao, 18);
  tiff.writeUInt32LE(0, 22);
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
}

/**
 * JPEG estrutural: marcadores de verdade, sem entropia decodificável
 * (exceto os testes que usam o JPEG mínimo real).
 */
export function montarJpeg(opcoes = {}) {
  const {
    largura = 8,
    altura = 6,
    componentes = 3,
    precisao = 8,
    orientacao = null,
    frame = 0xc0,
    comSos = true,
    eoi = true,
    lixoDepois = null,
    entropia = [0x11, 0x22, 0xff, 0x00, 0x33, 0xff, 0xd0, 0x44],
  } = opcoes;

  const partes = [Buffer.from([0xff, 0xd8])];
  if (orientacao) partes.push(segmento(0xe1, montarExif(orientacao)));

  const sof = Buffer.alloc(6 + componentes * 3);
  sof[0] = precisao;
  sof.writeUInt16BE(altura, 1);
  sof.writeUInt16BE(largura, 3);
  sof[5] = componentes;
  for (let i = 0; i < componentes; i++) {
    const base = 6 + i * 3;
    sof[base] = i + 1;
    sof[base + 1] = 0x11;
    sof[base + 2] = 0;
  }
  partes.push(segmento(frame, sof));

  if (comSos) {
    const ns = componentes;
    const sos = Buffer.alloc(1 + ns * 2 + 3);
    sos[0] = ns;
    for (let i = 0; i < ns; i++) {
      sos[1 + i * 2] = i + 1;
      sos[2 + i * 2] = 0;
    }
    sos[1 + ns * 2] = 0;
    sos[2 + ns * 2] = 63;
    sos[3 + ns * 2] = 0;
    partes.push(segmento(0xda, sos));
    partes.push(Buffer.from(entropia));
  }
  if (eoi) partes.push(Buffer.from([0xff, 0xd9]));
  if (lixoDepois) partes.push(Buffer.from(lixoDepois));
  return Buffer.concat(partes);
}

