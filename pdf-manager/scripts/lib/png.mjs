/**
 * Decodificação de PNG em Node puro — sem dependências além de node:zlib.
 *
 * Cobre PNG não entrelaçado com tipos de cor 0, 2, 3, 4 e 6 e bit depths
 * 1/2/4/8/16 (16 bits vira 8 bits pelo byte alto). Adam7 é recusado. A saída é
 * sempre cinza ou RGB de 8 bits, com o canal alpha separado, pronto para virar
 * uma imagem PDF (o alpha vira /SMask).
 *
 * `desfiltraPng` também é usado pelo leitor de PDF para desfazer os preditores
 * PNG (/Predictor 10..15) de streams xref e object stream.
 */

import zlib from 'node:zlib';

import { ErroPdf } from './erros.mjs';

const ASSINATURA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CANAIS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS_POR_TIPO = {
  0: new Set([1, 2, 4, 8, 16]),
  2: new Set([8, 16]),
  3: new Set([1, 2, 4, 8]),
  4: new Set([8, 16]),
  6: new Set([8, 16]),
};

// ---------------------------------------------------------------- CRC32

const TABELA_CRC = (() => {
  const tabela = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabela[n] = c >>> 0;
  }
  return tabela;
})();

/** CRC-32 padrão (o do PNG). */
export function crc32(dados) {
  let c = 0xffffffff;
  for (let i = 0; i < dados.length; i++) c = TABELA_CRC[(c ^ dados[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ------------------------------------------------------------- filtros

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Desfaz os filtros de linha do PNG.
 *
 * `dados` são linhas filtradas, cada uma com 1 byte de filtro + `linhaBytes`.
 * `filtroFixo` (0..4) ignora o byte de filtro e aplica sempre esse — o modo
 * dos /Predictor 10..14 do PDF. Sem `filtroFixo`, o byte escolhe o filtro
 * (PNG e /Predictor 15).
 *
 * @param {Buffer} dados
 * @param {{linhaBytes: number, bpp: number, filtroFixo?: number|null}} opcoes
 * @returns {Buffer}
 */
export function desfiltraPng(dados, { linhaBytes, bpp, filtroFixo = null }) {
  const passo = linhaBytes + 1;
  if (linhaBytes < 0 || !Number.isInteger(linhaBytes)) {
    throw new ErroPdf('PNG_INVALIDO', 'largura de linha inválida no PNG');
  }
  if (dados.length % passo !== 0) {
    throw new ErroPdf('PNG_INVALIDO', 'dados filtrados do PNG com tamanho inválido');
  }
  const linhas = dados.length / passo;
  const passoBpp = Math.max(1, bpp | 0);
  const saida = Buffer.alloc(linhaBytes * linhas);

  for (let y = 0; y < linhas; y++) {
    const inicio = y * passo;
    const lido = dados[inicio];
    const filtro = filtroFixo ?? lido;
    if (filtro < 0 || filtro > 4) {
      throw new ErroPdf('PNG_INVALIDO', `filtro de linha desconhecido: ${filtro}`);
    }
    const origem = inicio + 1;
    const destino = y * linhaBytes;
    const anterior = destino - linhaBytes;
    const temAnterior = y > 0;

    for (let x = 0; x < linhaBytes; x++) {
      const bruto = dados[origem + x];
      const a = x >= passoBpp ? saida[destino + x - passoBpp] : 0;
      const b = temAnterior ? saida[anterior + x] : 0;
      const c = temAnterior && x >= passoBpp ? saida[anterior + x - passoBpp] : 0;
      let valor;
      switch (filtro) {
        case 0:
          valor = bruto;
          break;
        case 1:
          valor = bruto + a;
          break;
        case 2:
          valor = bruto + b;
          break;
        case 3:
          valor = bruto + ((a + b) >> 1);
          break;
        default:
          valor = bruto + paeth(a, b, c);
          break;
      }
      saida[destino + x] = valor & 0xff;
    }
  }
  return saida;
}

/**
 * Desfaz o preditor de um stream PDF já inflado (FlateDecode + DecodeParms).
 * Só PNG (10..15) e "sem preditor" são aceitos; TIFF (2) é recusado.
 *
 * @param {Buffer} dados
 * @param {number|null|undefined} preditor
 * @param {{colors?: number, bits?: number, columns?: number}} parms
 * @returns {Buffer}
 */
export function despreditorar(dados, preditor, parms = {}) {
  if (preditor === undefined || preditor === null || preditor === 1) return dados;
  if (preditor < 10 || preditor > 15) {
    throw new ErroPdf('PDF_FILTRO_NAO_SUPORTADO', `preditor ${preditor} não é suportado`);
  }
  const colors = parms.colors ?? 1;
  const bits = parms.bits ?? 8;
  const columns = parms.columns ?? 1;
  if (![colors, bits, columns].every((n) => Number.isInteger(n) && n > 0)) {
    throw new ErroPdf('PDF_INVALIDO', 'parâmetros de preditor inválidos');
  }
  const linhaBytes = Math.ceil((colors * bits * columns) / 8);
  const bpp = Math.max(1, Math.ceil((colors * bits) / 8));
  const filtroFixo = preditor === 15 ? null : preditor - 10;
  try {
    return desfiltraPng(dados, { linhaBytes, bpp, filtroFixo });
  } catch (erro) {
    if (erro instanceof ErroPdf && erro.codigo === 'PNG_INVALIDO') {
      throw new ErroPdf('PDF_INVALIDO', `stream com preditor PNG inválido: ${erro.message}`);
    }
    throw erro;
  }
}

// ------------------------------------------------------------ decodificação

function lerU32(buf, pos) {
  return buf.readUInt32BE(pos);
}

function validarChunks(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(ASSINATURA)) {
    throw new ErroPdf('PNG_INVALIDO', 'assinatura PNG ausente ou inválida');
  }
  const chunks = [];
  let pos = 8;
  let viuIend = false;
  while (pos < buf.length) {
    if (pos + 8 > buf.length) throw new ErroPdf('PNG_INVALIDO', 'chunk PNG truncado');
    const tamanho = lerU32(buf, pos);
    const tipo = buf.subarray(pos + 4, pos + 8).toString('latin1');
    const inicioDados = pos + 8;
    const fimDados = inicioDados + tamanho;
    if (fimDados + 4 > buf.length) {
      throw new ErroPdf('PNG_INVALIDO', `chunk ${tipo} truncado`);
    }
    const crcLido = lerU32(buf, fimDados);
    const crcCalc = crc32(buf.subarray(pos + 4, fimDados));
    if (crcLido !== crcCalc) {
      throw new ErroPdf('PNG_INVALIDO', `CRC inválido no chunk ${tipo}`);
    }
    chunks.push({ tipo, dados: buf.subarray(inicioDados, fimDados) });
    pos = fimDados + 4;
    if (tipo === 'IEND') {
      viuIend = true;
      break;
    }
  }
  if (!viuIend) throw new ErroPdf('PNG_INVALIDO', 'PNG sem chunk IEND');
  return chunks;
}

function lerAmostra(linha, indice, bitDepth) {
  if (bitDepth === 8) return linha[indice];
  if (bitDepth === 16) return (linha[indice * 2] << 8) | linha[indice * 2 + 1];
  const bit = indice * bitDepth;
  const byte = linha[bit >> 3];
  const desloc = 8 - bitDepth - (bit & 7);
  return (byte >> desloc) & ((1 << bitDepth) - 1);
}

function escala8(valor, bitDepth) {
  if (bitDepth === 8) return valor;
  if (bitDepth === 16) return valor >> 8;
  const max = (1 << bitDepth) - 1;
  return Math.round((valor * 255) / max);
}

/**
 * @param {Buffer} buf
 * @returns {{largura: number, altura: number, espaco: 'DeviceGray'|'DeviceRGB',
 *            pixels: Buffer, alpha: Buffer|null}}
 */
export function decodificarPng(buf) {
  const chunks = validarChunks(buf);
  if (chunks[0]?.tipo !== 'IHDR' || chunks[0].dados.length !== 13) {
    throw new ErroPdf('PNG_INVALIDO', 'PNG sem IHDR válido no início');
  }
  const ihdr = chunks[0].dados;
  const largura = ihdr.readUInt32BE(0);
  const altura = ihdr.readUInt32BE(4);
  const bitDepth = ihdr[8];
  const tipoCor = ihdr[9];
  const compressao = ihdr[10];
  const filtro = ihdr[11];
  const entrelacado = ihdr[12];

  if (largura === 0 || altura === 0) {
    throw new ErroPdf('IMAGEM_SEM_PIXELS', 'PNG com largura ou altura zero');
  }
  if (entrelacado !== 0) {
    throw new ErroPdf('PNG_INTERLACADO_NAO_SUPORTADO', 'PNG entrelaçado (Adam7) não é suportado');
  }
  if (compressao !== 0 || filtro !== 0) {
    throw new ErroPdf('PNG_INVALIDO', 'método de compressão/filtro do PNG desconhecido');
  }
  if (!DEPTHS_POR_TIPO[tipoCor] || !DEPTHS_POR_TIPO[tipoCor].has(bitDepth)) {
    throw new ErroPdf(
      'PNG_COR_NAO_SUPORTADA',
      `combinação de tipo de cor ${tipoCor} com ${bitDepth} bits não é suportada`,
    );
  }

  let paleta = null;
  let trns = null;
  const pedacos = [];
  for (const chunk of chunks.slice(1)) {
    if (chunk.tipo === 'PLTE') paleta = chunk.dados;
    else if (chunk.tipo === 'tRNS') trns = chunk.dados;
    else if (chunk.tipo === 'IDAT') pedacos.push(chunk.dados);
  }
  if (tipoCor === 3) {
    if (!paleta || paleta.length === 0 || paleta.length % 3 !== 0) {
      throw new ErroPdf('PNG_INVALIDO', 'PNG com paleta ausente ou inválida');
    }
    if (paleta.length / 3 > 256) throw new ErroPdf('PNG_INVALIDO', 'paleta PNG grande demais');
  }
  if (pedacos.length === 0) throw new ErroPdf('PNG_INVALIDO', 'PNG sem dados IDAT');

  const canais = CANAIS[tipoCor];
  const bitsPorPixel = canais * bitDepth;
  const bpp = Math.max(1, Math.ceil(bitsPorPixel / 8));
  const linhaBytes = Math.ceil((largura * bitsPorPixel) / 8);
  const esperado = altura * (linhaBytes + 1);

  let inflado;
  try {
    inflado = zlib.inflateSync(Buffer.concat(pedacos), { maxOutputLength: esperado });
  } catch (erro) {
    throw new ErroPdf('PNG_INVALIDO', `não consegui inflar os dados do PNG: ${erro.message}`);
  }
  if (inflado.length !== esperado) {
    throw new ErroPdf(
      'PNG_INVALIDO',
      `dados do PNG com tamanho inesperado (${inflado.length} bytes, esperava ${esperado})`,
    );
  }
  const cru = desfiltraPng(inflado, { linhaBytes, bpp });

  const ehCinza = tipoCor === 0 || tipoCor === 4;
  const espaco = ehCinza ? 'DeviceGray' : 'DeviceRGB';
  const canaisSaida = ehCinza ? 1 : 3;
  const pixels = Buffer.alloc(largura * altura * canaisSaida);
  const alpha = Buffer.alloc(largura * altura);

  const coresPaleta = paleta ? paleta.length / 3 : 0;
  const alphaPaleta = trns && tipoCor === 3 ? trns : null;
  const chave = trns && (tipoCor === 0 || tipoCor === 2) ? trns : null;
  let chaveValores = null;
  if (chave) {
    if (tipoCor === 0 && chave.length >= 2) chaveValores = [chave.readUInt16BE(0)];
    if (tipoCor === 2 && chave.length >= 6) {
      chaveValores = [chave.readUInt16BE(0), chave.readUInt16BE(2), chave.readUInt16BE(4)];
    }
  }

  let temAlpha = false;
  let destinoPx = 0;
  let destinoAlpha = 0;
  for (let y = 0; y < altura; y++) {
    const linha = cru.subarray(y * linhaBytes, (y + 1) * linhaBytes);
    for (let x = 0; x < largura; x++) {
      if (tipoCor === 0) {
        const v = lerAmostra(linha, x, bitDepth);
        pixels[destinoPx] = escala8(v, bitDepth);
        destinoPx += 1;
        let a = 255;
        if (chaveValores && v === chaveValores[0]) a = 0;
        alpha[destinoAlpha++] = a;
        if (a !== 255) temAlpha = true;
      } else if (tipoCor === 2) {
        const r = lerAmostra(linha, x * 3, bitDepth);
        const g = lerAmostra(linha, x * 3 + 1, bitDepth);
        const b = lerAmostra(linha, x * 3 + 2, bitDepth);
        pixels[destinoPx] = escala8(r, bitDepth);
        pixels[destinoPx + 1] = escala8(g, bitDepth);
        pixels[destinoPx + 2] = escala8(b, bitDepth);
        destinoPx += 3;
        let a = 255;
        if (chaveValores && r === chaveValores[0] && g === chaveValores[1] && b === chaveValores[2]) {
          a = 0;
        }
        alpha[destinoAlpha++] = a;
        if (a !== 255) temAlpha = true;
      } else if (tipoCor === 3) {
        const indice = lerAmostra(linha, x, bitDepth);
        if (indice >= coresPaleta) {
          throw new ErroPdf('PNG_INVALIDO', `índice de paleta fora da faixa: ${indice}`);
        }
        pixels[destinoPx] = paleta[indice * 3];
        pixels[destinoPx + 1] = paleta[indice * 3 + 1];
        pixels[destinoPx + 2] = paleta[indice * 3 + 2];
        destinoPx += 3;
        const a = alphaPaleta && indice < alphaPaleta.length ? alphaPaleta[indice] : 255;
        alpha[destinoAlpha++] = a;
        if (a !== 255) temAlpha = true;
      } else if (tipoCor === 4) {
        const v = lerAmostra(linha, x * 2, bitDepth);
        const a = lerAmostra(linha, x * 2 + 1, bitDepth);
        pixels[destinoPx++] = escala8(v, bitDepth);
        const a8 = escala8(a, bitDepth);
        alpha[destinoAlpha++] = a8;
        if (a8 !== 255) temAlpha = true;
      } else {
        const r = lerAmostra(linha, x * 4, bitDepth);
        const g = lerAmostra(linha, x * 4 + 1, bitDepth);
        const b = lerAmostra(linha, x * 4 + 2, bitDepth);
        const a = lerAmostra(linha, x * 4 + 3, bitDepth);
        pixels[destinoPx++] = escala8(r, bitDepth);
        pixels[destinoPx++] = escala8(g, bitDepth);
        pixels[destinoPx++] = escala8(b, bitDepth);
        const a8 = escala8(a, bitDepth);
        alpha[destinoAlpha++] = a8;
        if (a8 !== 255) temAlpha = true;
      }
    }
  }

  return { largura, altura, espaco, pixels, alpha: temAlpha ? alpha : null };
}
