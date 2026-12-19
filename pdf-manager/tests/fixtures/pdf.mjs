/**
 * Geradores sintéticos de PDF (xref clássica/stream, object streams, /Prev).
 * Montados byte a byte, independentes do escritor de produção.
 */

import zlib from 'node:zlib';

import { filtrarLinha } from './sintetico.mjs';

// -------------------------------------------------------------------- PDF

export function corpoTexto(corpo) {
  return Buffer.isBuffer(corpo) ? corpo : Buffer.from(corpo, 'latin1');
}

function blocoObjeto(num, gen, corpo) {
  return Buffer.concat([
    Buffer.from(`${num} ${gen} obj\n`, 'latin1'),
    corpoTexto(corpo),
    Buffer.from('\nendobj\n', 'latin1'),
  ]);
}

function cabecalhoPdf(versao) {
  return Buffer.concat([
    Buffer.from(`%PDF-${versao}\n%`, 'latin1'),
    Buffer.from([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]),
  ]);
}

/** PDF com xref clássica. `objetos`: [{num, gen?, corpo}] em qualquer ordem. */
export function pdfClassico(opcoes = {}) {
  const {
    versao = '1.4',
    objetos = [],
    raiz = 1,
    info = null,
    trailerExtra = '',
    deslocarOffsets = 0,
    header = true,
  } = opcoes;

  const pedacos = [];
  let tamanho = 0;
  if (header) {
    const cab = cabecalhoPdf(versao);
    pedacos.push(cab);
    tamanho += cab.length;
  }

  const porNumero = new Map();
  for (const obj of [...objetos].sort((a, b) => a.num - b.num)) {
    porNumero.set(obj.num, { offset: tamanho, gen: obj.gen ?? 0, corpo: obj.corpo });
    const bloco = blocoObjeto(obj.num, obj.gen ?? 0, obj.corpo);
    pedacos.push(bloco);
    tamanho += bloco.length;
  }

  const maior = Math.max(0, raiz, info ?? 0, ...porNumero.keys());
  const linhas = [`xref\n0 ${maior + 1}`, '0000000000 65535 f '];
  for (let n = 1; n <= maior; n++) {
    const entrada = porNumero.get(n);
    if (entrada) {
      const offset = entrada.offset + deslocarOffsets;
      linhas.push(`${String(offset).padStart(10, '0')} ${String(entrada.gen).padStart(5, '0')} n `);
    } else {
      linhas.push('0000000000 65535 f ');
    }
  }
  const inicioXref = tamanho;
  let trailer = `trailer\n<< /Size ${maior + 1} /Root ${raiz} 0 R`;
  if (info !== null) trailer += ` /Info ${info} 0 R`;
  if (trailerExtra) trailer += ` ${trailerExtra}`;
  trailer += ' >>\n';
  const cauda = `${linhas.join('\n')}\n${trailer}startxref\n${inicioXref}\n%%EOF\n`;
  pedacos.push(Buffer.from(cauda, 'latin1'));
  return Buffer.concat(pedacos);
}

function escreverCampo(valor, largura) {
  if (largura === 0) return Buffer.alloc(0);
  const out = Buffer.alloc(largura);
  let v = valor;
  for (let i = largura - 1; i >= 0; i--) {
    out[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  if (v !== 0) throw new Error('valor não cabe no campo da xref stream');
  return out;
}

/**
 * PDF com xref stream (PDF 1.5), opcionalmente com object stream.
 * `objetos`: [{num, corpo}] não comprimidos.
 * `comprimidos`: [{num, corpo}] dentro de um /ObjStm.
 */
export function pdfXrefStream(opcoes = {}) {
  const {
    versao = '1.5',
    objetos = [],
    comprimidos = [],
    raiz = 1,
    trailerExtra = '',
    preditor = 12,
    width = [1, 4, 2],
    indexEmPartes = false,
    filtroObjStm = 'FlateDecode',
    entradasInvalidas = [],
  } = opcoes;

  const numerosInvalidos = entradasInvalidas.map((e) => e.num);
  const nums = [...objetos, ...comprimidos].map((o) => o.num).concat(numerosInvalidos);
  const maiorObjeto = Math.max(0, raiz, ...nums);
  const objStmNum = comprimidos.length > 0 ? maiorObjeto + 1 : null;
  const xrefNum = (objStmNum ?? maiorObjeto) + 1;

  const pedacos = [];
  let tamanho = 0;
  const cab = cabecalhoPdf(versao);
  pedacos.push(cab);
  tamanho += cab.length;

  const posicoes = new Map();
  for (const obj of [...objetos].sort((a, b) => a.num - b.num)) {
    posicoes.set(obj.num, { tipo: 1, offset: tamanho, gen: obj.gen ?? 0 });
    const bloco = blocoObjeto(obj.num, obj.gen ?? 0, obj.corpo);
    pedacos.push(bloco);
    tamanho += bloco.length;
  }

  let objStmOffset = null;
  if (comprimidos.length > 0) {
    const pares = [];
    let corpoStm = '';
    for (const comp of comprimidos) {
      pares.push(`${comp.num} ${corpoStm.length}`);
      corpoStm += `${corpoTexto(comp.corpo).toString('latin1')}\n`;
    }
    const headerStm = `${pares.join(' ')} `;
    const First = headerStm.length;
    const dados = Buffer.concat([Buffer.from(headerStm, 'latin1'), Buffer.from(corpoStm, 'latin1')]);

    let streamDados;
    let filtroDict = '';
    if (filtroObjStm === 'FlateDecode') {
      streamDados = zlib.deflateSync(dados);
      filtroDict = '/Filter /FlateDecode ';
    } else if (filtroObjStm === null) {
      streamDados = dados;
    } else {
      streamDados = dados;
      filtroDict = `/Filter /${filtroObjStm} `;
    }
    const dictStm =
      `<< /Type /ObjStm /N ${comprimidos.length} /First ${First} ${filtroDict}/Length ${streamDados.length} >>\n` +
      'stream\n';
    const bloco = Buffer.concat([
      Buffer.from(`${objStmNum} 0 obj\n${dictStm}`, 'latin1'),
      streamDados,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);
    objStmOffset = tamanho;
    posicoes.set(objStmNum, { tipo: 1, offset: objStmOffset, gen: 0 });
    comprimidos.forEach((comp, indice) => {
      posicoes.set(comp.num, { tipo: 2, objStm: objStmNum, indice });
    });
    pedacos.push(bloco);
    tamanho += bloco.length;
  }

  const xrefOffset = tamanho;
  posicoes.set(xrefNum, { tipo: 1, offset: xrefOffset, gen: 0 });

  // Monta as linhas da xref stream.
  const numeros = indexEmPartes
    ? [...new Set([0, ...posicoes.keys()])].sort((a, b) => a - b)
    : Array.from({ length: xrefNum + 1 }, (_, i) => i);
  const larguraLinha = width[0] + width[1] + width[2];
  const invalidas = new Map(entradasInvalidas.map((e) => [e.num, e.campos]));
  const linhasDados = [];
  const index = [];
  for (const num of numeros) {
    const pos = posicoes.get(num);
    let campos;
    if (invalidas.has(num)) {
      campos = invalidas.get(num);
    } else if (num === 0) {
      campos = [0, 0, 65535];
    } else if (pos?.tipo === 1) {
      campos = [1, pos.offset, pos.gen];
    } else if (pos?.tipo === 2) {
      campos = [2, pos.objStm, pos.indice];
    } else {
      campos = [0, 0, 0];
    }
    const linha = Buffer.concat(width.map((w, i) => escreverCampo(campos[i], w)));
    linhasDados.push(linha);
    if (index.length === 0 || index[index.length - 2] + index[index.length - 1] !== num) {
      index.push(num, 1);
    } else {
      index[index.length - 1] += 1;
    }
  }

  let dadosXref = Buffer.concat(linhasDados);
  let decodeParms = '';
  if (preditor !== null && preditor !== undefined) {
    const linhas = [];
    const bpp = 1;
    for (let y = 0; y * larguraLinha < dadosXref.length; y++) {
      const linha = dadosXref.subarray(y * larguraLinha, (y + 1) * larguraLinha);
      const anterior = y > 0 ? dadosXref.subarray((y - 1) * larguraLinha, y * larguraLinha) : null;
      const tipo = preditor === 15 ? y % 5 : preditor - 10;
      linhas.push(filtrarLinha(tipo, linha, anterior, bpp));
    }
    dadosXref = Buffer.concat(linhas);
    decodeParms = `/DecodeParms << /Predictor ${preditor} /Columns ${larguraLinha} >> `;
  }
  const comprimida = zlib.deflateSync(dadosXref);

  let dict = `<< /Type /XRef /Size ${xrefNum + 1} /W [${width.join(' ')}]`;
  if (indexEmPartes) dict += ` /Index [${index.join(' ')}]`;
  dict += ` /Root ${raiz} 0 R`;
  if (trailerExtra) dict += ` ${trailerExtra}`;
  dict += ` /Filter /FlateDecode ${decodeParms}/Length ${comprimida.length} >>`;

  const blocoXref = Buffer.concat([
    Buffer.from(`${xrefNum} 0 obj\n${dict}\nstream\n`, 'latin1'),
    comprimida,
    Buffer.from('\nendstream\nendobj\n', 'latin1'),
  ]);
  pedacos.push(blocoXref);

  const cauda = Buffer.from(`startxref\n${xrefOffset}\n%%EOF\n`, 'latin1');
  pedacos.push(cauda);
  return Buffer.concat(pedacos);
}

export function ultimoStartxref(buf) {
  const texto = buf.toString('latin1');
  const onde = texto.lastIndexOf('startxref');
  if (onde < 0) throw new Error('sem startxref');
  return Number(texto.slice(onde + 9).trim().split(/\s+/)[0]);
}

/**
 * Acrescenta uma seção incremental (xref clássica com /Prev) a um PDF base.
 * `objetos`: [{num, gen?, corpo}] novos/substituídos; `livres`: números que
 * viram entrada livre (tombstone) nesta revisão.
 */
export function pdfIncremental(base, opcoes = {}) {
  const { objetos = [], livres = [], raiz = 1, trailerExtra = '' } = opcoes;
  const prev = ultimoStartxref(base);
  const textoBase = base.toString('latin1');
  const tamanhos = [...textoBase.matchAll(/\/Size\s+(\d+)/g)].map((m) => Number(m[1]));
  const sizeBase = tamanhos.length > 0 ? Math.max(...tamanhos) : 1;

  const pedacos = [base];
  let tamanho = base.length;
  const posicoes = new Map();
  for (const obj of objetos) {
    posicoes.set(obj.num, { offset: tamanho, gen: obj.gen ?? 0, tipo: 'n' });
    const bloco = blocoObjeto(obj.num, obj.gen ?? 0, obj.corpo);
    pedacos.push(bloco);
    tamanho += bloco.length;
  }
  for (const num of livres) posicoes.set(num, { tipo: 'f' });

  const maior = Math.max(sizeBase - 1, raiz, ...posicoes.keys());
  const ordenados = [...posicoes.keys()].sort((a, b) => a - b);
  const linhas = ['xref'];
  let i = 0;
  while (i < ordenados.length) {
    const inicio = ordenados[i];
    let j = i;
    while (j + 1 < ordenados.length && ordenados[j + 1] === ordenados[j] + 1) j += 1;
    linhas.push(`${inicio} ${j - i + 1}`);
    for (let k = i; k <= j; k++) {
      const entrada = posicoes.get(ordenados[k]);
      if (entrada.tipo === 'n') {
        linhas.push(`${String(entrada.offset).padStart(10, '0')} ${String(entrada.gen).padStart(5, '0')} n `);
      } else {
        linhas.push('0000000000 00001 f ');
      }
    }
    i = j + 1;
  }
  const inicioXref = tamanho;
  let trailer = `trailer\n<< /Size ${maior + 1} /Root ${raiz} 0 R /Prev ${prev}`;
  if (trailerExtra) trailer += ` ${trailerExtra}`;
  trailer += ' >>\n';
  const cauda = `${linhas.join('\n')}\n${trailer}startxref\n${inicioXref}\n%%EOF\n`;
  pedacos.push(Buffer.from(cauda, 'latin1'));
  return Buffer.concat(pedacos);
}

// PDFs prontos usados em vários testes.

/** Documento de uma ou mais páginas, cada uma com um stream de conteúdo simples. */
export function pdfSimples({ paginas = 1, raizDentro = false } = {}) {
  const objetos = [];
  const kids = [];
  let proximo = 3;
  const conteudos = [];
  for (let i = 0; i < paginas; i++) {
    const numPagina = proximo++;
    const numConteudo = proximo++;
    kids.push(numPagina);
    conteudos.push({ numPagina, numConteudo, texto: `pagina ${i + 1}` });
    objetos.push({
      num: numConteudo,
      corpo: `<< /Length ${Buffer.byteLength(`BT /F1 12 Tf (${conteudos[i].texto}) Tj ET`)} >>\nstream\nBT /F1 12 Tf (${conteudos[i].texto}) Tj ET\nendstream`,
    });
  }
  for (const { numPagina, numConteudo } of conteudos) {
    objetos.push({
      num: numPagina,
      corpo: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents ${numConteudo} 0 R >>`,
    });
  }
  objetos.push({
    num: 2,
    corpo: `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`,
  });
  objetos.push({ num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' });
  void raizDentro;
  return pdfClassico({ objetos, raiz: 1 });
}

/** PDF mínimo criptografado (só o suficiente para o leitor recusar). */
export function pdfCriptografado() {
  const objetos = [
    { num: 1, corpo: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, corpo: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { num: 3, corpo: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] >>' },
    { num: 4, corpo: '<< /Filter /Standard /V 1 /R 2 >>' },
  ];
  return pdfClassico({ objetos, raiz: 1, trailerExtra: '/Encrypt 4 0 R' });
}
