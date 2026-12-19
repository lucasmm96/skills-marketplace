/**
 * Leitor de PDF em Node puro.
 *
 * Lê bytes do começo ao fim: streams nunca passam por string. Cobre xref
 * clássica, xref stream (PDF 1.5+), object streams, atualizações incrementais
 * (/Prev), /Length indireto e preditores PNG. PDFs criptografados são
 * recusados. Não é ferramenta de reparo: estrutura inválida é erro.
 *
 * Só decodifica o que precisa: o stream da xref e os object streams. Conteúdo
 * de página, imagens e fontes ficam codificados como estão.
 */

import zlib from 'node:zlib';

import { ErroPdf } from './erros.mjs';
import { bytes, ehDict, nome, palavra, ref, stream, tagDe } from './escrita_pdf.mjs';
import { despreditorar } from './png.mjs';

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);
const HERDADAS = ['MediaBox', 'CropBox', 'Resources', 'Rotate'];
const NUMERO = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const INTEIRO = /^[+-]?\d+$/;

// ------------------------------------------------------------------ lexer

function pularEspaco(buf, pos) {
  while (pos < buf.length) {
    const b = buf[pos];
    if (WS.has(b)) {
      pos += 1;
    } else if (b === 0x25) {
      while (pos < buf.length && buf[pos] !== 0x0a && buf[pos] !== 0x0d) pos += 1;
    } else {
      break;
    }
  }
  return pos;
}

function pularEspacoSimples(buf, pos) {
  while (pos < buf.length && WS.has(buf[pos])) pos += 1;
  return pos;
}

function lerToken(buf, pos) {
  pos = pularEspaco(buf, pos);
  if (pos >= buf.length) return null;
  const inicio = pos;
  while (pos < buf.length && !WS.has(buf[pos]) && !DELIM.has(buf[pos])) pos += 1;
  if (pos === inicio) return null;
  return { token: buf.subarray(inicio, pos).toString('latin1'), pos };
}

function comecarPalavra(buf, pos, palavra) {
  const bytesPalavra = Buffer.from(palavra, 'latin1');
  if (pos + bytesPalavra.length > buf.length) return false;
  if (!buf.subarray(pos, pos + bytesPalavra.length).equals(bytesPalavra)) return false;
  const depois = pos + bytesPalavra.length;
  if (depois >= buf.length) return true;
  return WS.has(buf[depois]) || DELIM.has(buf[depois]);
}

function lerNomeLiteral(buf, pos) {
  // buf[pos] === '/'
  pos += 1;
  const out = [];
  while (pos < buf.length) {
    const b = buf[pos];
    if (WS.has(b) || DELIM.has(b)) break;
    if (b === 0x23 && pos + 2 < buf.length) {
      const hex = buf.subarray(pos + 1, pos + 3).toString('latin1');
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        out.push(parseInt(hex, 16));
        pos += 3;
        continue;
      }
    }
    out.push(b);
    pos += 1;
  }
  return { valor: nome(Buffer.from(out).toString('latin1')), pos };
}

function lerStringLiteral(buf, pos) {
  pos += 1; // '('
  let profundidade = 1;
  const out = [];
  while (pos < buf.length) {
    const b = buf[pos];
    pos += 1;
    if (b === 0x5c) {
      if (pos >= buf.length) break;
      const c = buf[pos];
      pos += 1;
      if (c === 0x6e) out.push(0x0a);
      else if (c === 0x72) out.push(0x0d);
      else if (c === 0x74) out.push(0x09);
      else if (c === 0x62) out.push(0x08);
      else if (c === 0x66) out.push(0x0c);
      else if (c === 0x28 || c === 0x29 || c === 0x5c) out.push(c);
      else if (c === 0x0d) {
        if (buf[pos] === 0x0a) pos += 1;
      } else if (c === 0x0a) {
        // continuação de linha: não emite nada
      } else if (c >= 0x30 && c <= 0x37) {
        let v = c - 0x30;
        for (let k = 0; k < 2 && pos < buf.length && buf[pos] >= 0x30 && buf[pos] <= 0x37; k++) {
          v = v * 8 + (buf[pos] - 0x30);
          pos += 1;
        }
        out.push(v & 0xff);
      } else {
        out.push(c);
      }
    } else if (b === 0x28) {
      profundidade += 1;
      out.push(b);
    } else if (b === 0x29) {
      profundidade -= 1;
      if (profundidade === 0) return { valor: bytes(Buffer.from(out)), pos };
      out.push(b);
    } else {
      out.push(b);
    }
  }
  throw new ErroPdf('PDF_INVALIDO', 'string literal sem parêntese de fechamento');
}

function lerStringHex(buf, pos) {
  pos += 1; // '<'
  let hex = '';
  while (pos < buf.length) {
    const b = buf[pos];
    if (b === 0x3e) {
      pos += 1;
      if (hex.length % 2 === 1) hex += '0';
      return { valor: bytes(Buffer.from(hex, 'hex')), pos };
    }
    if (WS.has(b)) {
      pos += 1;
      continue;
    }
    const c = String.fromCharCode(b);
    if (!/[0-9a-fA-F]/.test(c)) {
      throw new ErroPdf('PDF_INVALIDO', `string hexadecimal com caractere inválido na posição ${pos}`);
    }
    hex += c;
    pos += 1;
  }
  throw new ErroPdf('PDF_INVALIDO', 'string hexadecimal sem fechamento');
}

function ehNome(v, valor) {
  return tagDe(v) === 'nome' && (valor === undefined || v.valor === valor);
}

/**
 * Lê um valor PDF a partir de `pos`.
 * @returns {{valor: any, pos: number}}
 */
export function lerValor(buf, pos, profundidade = 0) {
  if (profundidade > 200) throw new ErroPdf('PDF_INVALIDO', 'estrutura PDF aninhada demais');
  pos = pularEspaco(buf, pos);
  if (pos >= buf.length) throw new ErroPdf('PDF_INVALIDO', 'fim inesperado do PDF ao ler um valor');
  const b = buf[pos];

  if (b === 0x2f) return lerNomeLiteral(buf, pos);
  if (b === 0x28) return lerStringLiteral(buf, pos);
  if (b === 0x3c) {
    if (buf[pos + 1] === 0x3c) {
      pos += 2;
      const dict = {};
      for (;;) {
        pos = pularEspaco(buf, pos);
        if (pos + 1 < buf.length && buf[pos] === 0x3e && buf[pos + 1] === 0x3e) {
          return { valor: dict, pos: pos + 2 };
        }
        if (pos >= buf.length) throw new ErroPdf('PDF_INVALIDO', 'dicionário PDF sem fechamento');
        if (buf[pos] !== 0x2f) {
          throw new ErroPdf('PDF_INVALIDO', `chave de dicionário inválida na posição ${pos}`);
        }
        const chave = lerNomeLiteral(buf, pos);
        const lido = lerValor(buf, chave.pos, profundidade + 1);
        Object.defineProperty(dict, chave.valor.valor, {
          value: lido.valor,
          enumerable: true,
          writable: true,
          configurable: true,
        });
        pos = lido.pos;
      }
    }
    return lerStringHex(buf, pos);
  }
  if (b === 0x5b) {
    pos += 1;
    const arr = [];
    for (;;) {
      pos = pularEspaco(buf, pos);
      if (pos >= buf.length) throw new ErroPdf('PDF_INVALIDO', 'array PDF sem fechamento');
      if (buf[pos] === 0x5d) return { valor: arr, pos: pos + 1 };
      const lido = lerValor(buf, pos, profundidade + 1);
      arr.push(lido.valor);
      pos = lido.pos;
    }
  }
  if (b === 0x5d || b === 0x3e || b === 0x29 || b === 0x7b || b === 0x7d) {
    throw new ErroPdf('PDF_INVALIDO', `token inesperado '${String.fromCharCode(b)}' na posição ${pos}`);
  }

  const lido = lerToken(buf, pos);
  if (!lido) throw new ErroPdf('PDF_INVALIDO', `valor PDF inválido na posição ${pos}`);
  const { token } = lido;

  if (token === 'true') return { valor: true, pos: lido.pos };
  if (token === 'false') return { valor: false, pos: lido.pos };
  if (token === 'null') return { valor: null, pos: lido.pos };

  if (NUMERO.test(token)) {
    const numero = Number(token);
    if (!Number.isFinite(numero)) throw new ErroPdf('PDF_INVALIDO', `número inválido: ${token}`);
    if (INTEIRO.test(token) && /^\d+$/.test(token)) {
      // Pode ser o começo de uma referência "n g R".
      const t2 = lerToken(buf, lido.pos);
      if (t2 && /^\d+$/.test(t2.token)) {
        const t3 = lerToken(buf, t2.pos);
        if (t3 && t3.token === 'R') {
          return { valor: ref(numero, Number(t2.token)), pos: t3.pos };
        }
      }
    }
    return { valor: numero, pos: lido.pos };
  }

  // Palavra solta (operadores, delimitadores de objeto): devolve como veio.
  return { valor: palavra(token), pos: lido.pos };
}

// ---------------------------------------------------------------- streams

function nomesDeFiltro(dict) {
  const filtro = dict.Filter;
  if (filtro === undefined || filtro === null) return [];
  if (tagDe(filtro) === 'nome') return [filtro.valor];
  if (Array.isArray(filtro)) {
    return filtro.map((f) => {
      if (tagDe(f) !== 'nome') throw new ErroPdf('PDF_INVALIDO', 'filtro de stream inválido');
      return f.valor;
    });
  }
  throw new ErroPdf('PDF_INVALIDO', 'filtro de stream inválido');
}

function levarNumero(v, padrao) {
  if (v === undefined || v === null) return padrao;
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new ErroPdf('PDF_INVALIDO', 'parâmetro de DecodeParms inválido');
  }
  return v;
}

/**
 * Decodifica um stream que precisa ser lido (xref e object streams).
 * Só FlateDecode e preditores PNG são aceitos; o resto é erro claro.
 */
export function decodificarStream(dict, dados) {
  const filtros = nomesDeFiltro(dict);
  if (filtros.length === 0) return dados;
  if (filtros.length > 1 || filtros[0] !== 'FlateDecode') {
    throw new ErroPdf(
      'PDF_FILTRO_NAO_SUPORTADO',
      `filtro ${filtros.join(' + ')} não é suportado para decodificar stream`,
    );
  }
  let parms = dict.DecodeParms;
  if (Array.isArray(parms)) parms = parms[0];
  if (parms === undefined || parms === null) parms = {};
  if (!ehDict(parms)) throw new ErroPdf('PDF_INVALIDO', 'DecodeParms inválido');

  let inflado;
  try {
    inflado = zlib.inflateSync(dados, { maxOutputLength: 256 * 1024 * 1024 });
  } catch (erro) {
    throw new ErroPdf('PDF_INVALIDO', `não consegui inflar stream FlateDecode: ${erro.message}`);
  }
  const preditor = parms.Predictor;
  if (preditor === undefined || preditor === null || preditor === 1) return inflado;
  return despreditorar(inflado, preditor, {
    colors: levarNumero(parms.Colors, 1),
    bits: levarNumero(parms.BitsPerComponent, 8),
    columns: levarNumero(parms.Columns, 1),
  });
}

// ------------------------------------------------------- objeto no arquivo

function lerCabecalhoObjeto(buf, offset) {
  let pos = pularEspaco(buf, offset);
  const t1 = lerToken(buf, pos);
  const t2 = t1 ? lerToken(buf, t1.pos) : null;
  const t3 = t2 ? lerToken(buf, t2.pos) : null;
  if (!t1 || !t2 || !t3 || !/^\d+$/.test(t1.token) || !/^\d+$/.test(t2.token) || t3.token !== 'obj') {
    throw new ErroPdf('PDF_INVALIDO', `não achei cabeçalho "N G obj" no deslocamento ${offset}`);
  }
  return { numero: Number(t1.token), geracao: Number(t2.token), pos: t3.pos };
}

/**
 * Lê um objeto indireto completo (com stream, se houver) no deslocamento.
 * @param {Buffer} buf
 * @param {number} offset
 * @param {{resolverLength?: ((r: object) => number)|null}} [opcoes]
 */
export function lerObjetoEm(buf, offset, opcoes = {}) {
  const cab = lerCabecalhoObjeto(buf, offset);
  const lido = lerValor(buf, cab.pos, 0);
  let valor = lido.valor;
  let pos = lido.pos;

  if (ehDict(valor)) {
    const p = pularEspaco(buf, pos);
    if (comecarPalavra(buf, p, 'stream')) {
      pos = p + 6;
      if (buf[pos] === 0x0d) {
        pos += 1;
        if (buf[pos] === 0x0a) pos += 1;
      } else if (buf[pos] === 0x0a) {
        pos += 1;
      } else {
        throw new ErroPdf('PDF_INVALIDO', 'palavra stream sem fim de linha depois do dicionário');
      }
      let comprimento = valor.Length;
      if (comprimento && tagDe(comprimento) === 'ref') {
        if (!opcoes.resolverLength) {
          throw new ErroPdf('PDF_INVALIDO', 'stream com /Length indireto onde ele precisa ser direto');
        }
        comprimento = opcoes.resolverLength(comprimento);
      }
      if (!Number.isInteger(comprimento) || comprimento < 0) {
        throw new ErroPdf('PDF_INVALIDO', 'stream sem /Length válido');
      }
      if (pos + comprimento > buf.length) {
        throw new ErroPdf('PDF_INVALIDO', 'stream além do fim do arquivo');
      }
      const dados = buf.subarray(pos, pos + comprimento);
      let depois = pularEspacoSimples(buf, pos + comprimento);
      if (!comecarPalavra(buf, depois, 'endstream')) {
        throw new ErroPdf('PDF_INVALIDO', 'stream com /Length incorreto: endstream não encontrado');
      }
      depois += 9;
      valor = stream(valor, dados);
      pos = depois;
    }
  }

  return { numero: cab.numero, geracao: cab.geracao, valor, pos };
}

// ------------------------------------------------------------- documento

const CABECALHO_PDF = Buffer.from('%PDF-');

/**
 * Mesma regra de cabeçalho do leitor: `%PDF-` nos primeiros 1024 bytes.
 * @param {Buffer} buf
 */
export function temCabecalhoPdf(buf) {
  const limite = Math.min(buf.length, 1024);
  return buf.subarray(0, limite).indexOf(CABECALHO_PDF) >= 0;
}

export class DocumentoPdf {
  constructor(buf) {
    this.buf = buf;
    this.versao = '1.7';
    this.xref = new Map();
    this.trailer = null;
    this.cache = new Map();
    this.emResolucao = new Set();
    this.objStmCache = new Map();
    this.paginas = [];
    this.catalogo = null;
  }

  lerCabecalho() {
    const limite = Math.min(this.buf.length, 1024);
    const indice = this.buf.subarray(0, limite).indexOf(CABECALHO_PDF);
    if (indice < 0) throw new ErroPdf('PDF_INVALIDO', 'arquivo sem cabeçalho %PDF-');
    const achado = /^%PDF-(\d\.\d)/.exec(this.buf.subarray(indice, indice + 8).toString('latin1'));
    this.versao = achado ? achado[1] : '1.7';
  }

  lerEstrutura() {
    this.lerCabecalho();
    const marca = Buffer.from('startxref');
    const onde = this.buf.lastIndexOf(marca);
    if (onde < 0) throw new ErroPdf('PDF_INVALIDO', 'arquivo sem startxref');
    const tok = lerToken(this.buf, onde + marca.length);
    if (!tok || !/^\d+$/.test(tok.token)) {
      throw new ErroPdf('PDF_INVALIDO', 'startxref sem deslocamento numérico');
    }
    let offset = Number(tok.token);
    const visitados = new Set();
    let trailer = null;
    let criptografado = false;

    while (offset !== null && offset !== undefined) {
      if (!Number.isInteger(offset) || offset < 0 || offset >= this.buf.length) {
        throw new ErroPdf('PDF_INVALIDO', `deslocamento de xref fora do arquivo: ${offset}`);
      }
      if (visitados.has(offset)) throw new ErroPdf('PDF_INVALIDO', 'cadeia /Prev da xref em ciclo');
      if (visitados.size > 200) throw new ErroPdf('PDF_INVALIDO', 'cadeia /Prev longa demais');
      visitados.add(offset);

      const secao = this.lerSecaoXref(offset);
      for (const [num, entrada] of secao.entradas) {
        if (!this.xref.has(num)) this.xref.set(num, entrada);
      }
      if (secao.trailer.Encrypt !== undefined) criptografado = true;
      if (!trailer) trailer = { ...secao.trailer };
      else {
        for (const [chave, valor] of Object.entries(secao.trailer)) {
          if (!(chave in trailer)) trailer[chave] = valor;
        }
      }

      // Xref híbrida: a seção clássica aponta uma xref stream com os objetos
      // comprimidos que a tabela não consegue descrever.
      if (secao.xrefStm !== undefined && secao.xrefStm !== null) {
        const extra = this.lerSecaoXrefStream(secao.xrefStm);
        for (const [num, entrada] of extra.entradas) {
          if (!this.xref.has(num)) this.xref.set(num, entrada);
        }
        if (extra.trailer.Encrypt !== undefined) criptografado = true;
      }

      const prev = secao.trailer.Prev;
      if (prev === undefined || prev === null) {
        offset = null;
      } else if (Number.isInteger(prev) && prev >= 0) {
        offset = prev;
      } else {
        throw new ErroPdf('PDF_INVALIDO', '/Prev da xref inválido');
      }
    }

    if (criptografado) {
      throw new ErroPdf(
        'PDF_CRIPTOGRAFADO',
        'PDF protegido/criptografado não é suportado; esta versão só lê PDFs sem criptografia',
      );
    }
    if (!trailer) throw new ErroPdf('PDF_INVALIDO', 'xref sem trailer');
    this.trailer = trailer;
    if (!trailer.Root || tagDe(trailer.Root) !== 'ref') {
      throw new ErroPdf('PDF_INVALIDO', 'trailer sem /Root válido');
    }
  }

  lerSecaoXref(offset) {
    const pos = pularEspaco(this.buf, offset);
    if (comecarPalavra(this.buf, pos, 'xref')) {
      return this.lerSecaoXrefClassica(pos + 4);
    }
    return this.lerSecaoXrefStream(offset);
  }

  lerSecaoXrefClassica(pos) {
    const entradas = new Map();
    for (;;) {
      pos = pularEspaco(this.buf, pos);
      if (comecarPalavra(this.buf, pos, 'trailer')) {
        const lido = lerValor(this.buf, pos + 7, 0);
        if (!ehDict(lido.valor)) throw new ErroPdf('PDF_INVALIDO', 'trailer não é dicionário');
        const trailer = lido.valor;
        return {
          entradas,
          trailer,
          xrefStm: typeof trailer.XRefStm === 'number' ? trailer.XRefStm : undefined,
        };
      }
      const inicioTok = lerToken(this.buf, pos);
      const quantosTok = inicioTok ? lerToken(this.buf, inicioTok.pos) : null;
      if (!inicioTok || !quantosTok || !/^\d+$/.test(inicioTok.token) || !/^\d+$/.test(quantosTok.token)) {
        throw new ErroPdf('PDF_INVALIDO', 'seção xref malformada');
      }
      const inicio = Number(inicioTok.token);
      const quantos = Number(quantosTok.token);
      pos = quantosTok.pos;
      for (let i = 0; i < quantos; i++) {
        const offTok = lerToken(this.buf, pos);
        const genTok = offTok ? lerToken(this.buf, offTok.pos) : null;
        const tipoTok = genTok ? lerToken(this.buf, genTok.pos) : null;
        if (
          !offTok ||
          !genTok ||
          !tipoTok ||
          !/^\d+$/.test(offTok.token) ||
          !/^\d+$/.test(genTok.token) ||
          (tipoTok.token !== 'n' && tipoTok.token !== 'f')
        ) {
          throw new ErroPdf('PDF_INVALIDO', 'entrada de xref clássica malformada');
        }
        pos = tipoTok.pos;
        const numero = inicio + i;
        if (tipoTok.token === 'n') {
          entradas.set(numero, { tipo: 1, offset: Number(offTok.token), gen: Number(genTok.token) });
        } else {
          entradas.set(numero, { tipo: 0 });
        }
      }
    }
  }

  lerSecaoXrefStream(offset) {
    const lido = lerObjetoEm(this.buf, offset, { resolverLength: null });
    if (tagDe(lido.valor) !== 'stream') {
      throw new ErroPdf('PDF_INVALIDO', 'xref stream não é um stream');
    }
    const dict = lido.valor.dict;
    if (dict.Type !== undefined && !ehNome(dict.Type, 'XRef')) {
      throw new ErroPdf('PDF_INVALIDO', 'objeto no lugar da xref stream não é /Type /XRef');
    }
    const W = dict.W;
    if (!Array.isArray(W) || W.length !== 3 || !W.every((n) => Number.isInteger(n) && n >= 0)) {
      throw new ErroPdf('PDF_INVALIDO', 'xref stream sem /W válido');
    }
    const totalCampos = W[0] + W[1] + W[2];
    if (totalCampos <= 0) throw new ErroPdf('PDF_INVALIDO', 'xref stream com /W zerado');
    const dados = decodificarStream(dict, lido.valor.dados);

    let index = dict.Index;
    if (index === undefined || index === null) {
      if (!Number.isInteger(dict.Size)) throw new ErroPdf('PDF_INVALIDO', 'xref stream sem /Size');
      index = [0, dict.Size];
    }
    if (!Array.isArray(index) || index.length % 2 !== 0 || !index.every((n) => Number.isInteger(n) && n >= 0)) {
      throw new ErroPdf('PDF_INVALIDO', 'xref stream com /Index inválido');
    }

    const entradas = new Map();
    let pos = 0;
    const lerCampo = (largura) => {
      let v = 0;
      for (let i = 0; i < largura; i++) v = v * 256 + dados[pos++];
      return v;
    };
    for (let par = 0; par < index.length; par += 2) {
      const inicio = index[par];
      const quantos = index[par + 1];
      for (let i = 0; i < quantos; i++) {
        if (pos + totalCampos > dados.length) {
          throw new ErroPdf('PDF_INVALIDO', 'xref stream truncada');
        }
        const tipo = W[0] === 0 ? 1 : lerCampo(W[0]);
        const campo2 = lerCampo(W[1]);
        const campo3 = lerCampo(W[2]);
        const numero = inicio + i;
        if (tipo === 0) entradas.set(numero, { tipo: 0 });
        else if (tipo === 1) entradas.set(numero, { tipo: 1, offset: campo2, gen: campo3 });
        else if (tipo === 2) entradas.set(numero, { tipo: 2, objStm: campo2, indice: campo3 });
        else throw new ErroPdf('PDF_INVALIDO', `tipo de entrada ${tipo} desconhecido na xref stream`);
      }
    }
    return { entradas, trailer: dict };
  }

  // ---------------------------------------------------------- resolução

  /** Resolve uma referência indireta (ou devolve o próprio valor). */
  resolverValor(valor) {
    if (tagDe(valor) === 'ref') return this.obterObjeto(valor);
    return valor;
  }

  resolverInteiro(valor) {
    const v = this.resolverValor(valor);
    if (!Number.isInteger(v)) throw new ErroPdf('PDF_INVALIDO', 'esperava um inteiro indireto');
    return v;
  }

  obterPorNumero(numero) {
    const entrada = this.xref.get(numero);
    if (!entrada || entrada.tipo === 0) {
      throw new ErroPdf('PDF_INVALIDO', `objeto ${numero} não existe na xref`);
    }
    const gen = entrada.tipo === 1 ? entrada.gen : 0;
    return this.obterObjeto(ref(numero, gen));
  }

  obterObjeto(r) {
    if (tagDe(r) !== 'ref') return r;
    const numero = r.num;
    if (this.cache.has(numero)) return this.cache.get(numero);
    if (this.emResolucao.has(numero)) {
      throw new ErroPdf('PDF_INVALIDO', `referência circular ao objeto ${numero}`);
    }
    const entrada = this.xref.get(numero);
    if (!entrada || entrada.tipo === 0) {
      throw new ErroPdf('PDF_INVALIDO', `referência ao objeto ${numero} que não existe`);
    }
    this.emResolucao.add(numero);
    try {
      let valor;
      if (entrada.tipo === 1) {
        if (r.gen !== undefined && r.gen !== entrada.gen) {
          throw new ErroPdf('PDF_INVALIDO', `geração errada na referência ao objeto ${numero}`);
        }
        const lido = lerObjetoEm(this.buf, entrada.offset, {
          resolverLength: (rr) => this.resolverInteiro(rr),
        });
        if (lido.numero !== numero) {
          throw new ErroPdf('PDF_INVALIDO', `xref aponta ${numero} mas o objeto no deslocamento é ${lido.numero}`);
        }
        if (r.gen !== undefined && lido.geracao !== r.gen) {
          throw new ErroPdf('PDF_INVALIDO', `geração do objeto ${numero} não confere`);
        }
        valor = lido.valor;
      } else {
        if (r.gen !== undefined && r.gen !== 0) {
          throw new ErroPdf('PDF_INVALIDO', `objeto comprimido ${numero} com geração diferente de zero`);
        }
        valor = this.obterDeObjStm(entrada.objStm, numero);
      }
      this.cache.set(numero, valor);
      return valor;
    } finally {
      this.emResolucao.delete(numero);
    }
  }

  lerObjStm(numeroStm) {
    const existente = this.objStmCache.get(numeroStm);
    if (existente) return existente;

    const valor = this.obterPorNumero(numeroStm);
    if (tagDe(valor) !== 'stream') {
      throw new ErroPdf('PDF_INVALIDO', `object stream ${numeroStm} não é um stream`);
    }
    const dict = valor.dict;
    const N = this.resolverInteiro(dict.N);
    const First = this.resolverInteiro(dict.First);
    if (N < 0 || First < 0) {
      throw new ErroPdf('PDF_INVALIDO', `object stream ${numeroStm} sem /N ou /First válidos`);
    }
    if (N > 1_000_000) throw new ErroPdf('PDF_INVALIDO', 'object stream com objetos demais');
    const dados = decodificarStream(dict, valor.dados);
    if (First > dados.length) throw new ErroPdf('PDF_INVALIDO', 'object stream com /First além do stream');

    const cabecalho = dados.subarray(0, First);
    let pos = 0;
    const pares = [];
    for (let i = 0; i < N; i++) {
      const t1 = lerToken(cabecalho, pos);
      const t2 = t1 ? lerToken(cabecalho, t1.pos) : null;
      if (!t1 || !t2 || !/^\d+$/.test(t1.token) || !/^\d+$/.test(t2.token)) {
        throw new ErroPdf('PDF_INVALIDO', `cabeçalho do object stream ${numeroStm} malformado`);
      }
      pos = t2.pos;
      pares.push({ numero: Number(t1.token), offset: Number(t2.token) });
    }
    pares.sort((a, b) => a.offset - b.offset);
    const mapa = new Map();
    for (let i = 0; i < pares.length; i++) {
      const inicio = First + pares[i].offset;
      const fim = i + 1 < pares.length ? First + pares[i + 1].offset : dados.length;
      if (inicio < First || inicio > dados.length || fim < inicio || fim > dados.length) {
        throw new ErroPdf('PDF_INVALIDO', `offset de objeto fora do object stream ${numeroStm}`);
      }
      const trecho = dados.subarray(inicio, fim);
      const lido = lerValor(trecho, 0, 0);
      const resto = pularEspaco(trecho, lido.pos);
      if (resto !== trecho.length) {
        throw new ErroPdf('PDF_INVALIDO', `objeto ${pares[i].numero} com sobra no object stream ${numeroStm}`);
      }
      if (mapa.has(pares[i].numero)) {
        throw new ErroPdf('PDF_INVALIDO', `objeto ${pares[i].numero} repetido no object stream ${numeroStm}`);
      }
      mapa.set(pares[i].numero, lido.valor);
    }
    this.objStmCache.set(numeroStm, mapa);
    return mapa;
  }

  obterDeObjStm(numeroStm, numero) {
    const mapa = this.lerObjStm(numeroStm);
    if (!mapa.has(numero)) {
      throw new ErroPdf('PDF_INVALIDO', `objeto ${numero} não está no object stream ${numeroStm}`);
    }
    return mapa.get(numero);
  }

  // --------------------------------------------------------- árvore de páginas

  lerPaginas() {
    const raiz = this.resolverValor(this.trailer.Root);
    if (!ehDict(raiz)) throw new ErroPdf('PDF_INVALIDO', 'catálogo (/Root) não é dicionário');
    const paginasRaiz = raiz.Pages;
    if (!paginasRaiz) throw new ErroPdf('PDF_INVALIDO', 'catálogo sem /Pages');
    this.catalogo = raiz;

    const paginas = [];
    const vistos = new Set();

    const validarCaixa = (valor, rotulo) => {
      const arr = this.resolverValor(valor);
      if (!Array.isArray(arr) || arr.length < 4 || !arr.slice(0, 4).every((n) => typeof n === 'number' && Number.isFinite(n))) {
        throw new ErroPdf('PDF_INVALIDO', `${rotulo} da página inválido`);
      }
    };

    const percorrer = (no, herdados, profundidade) => {
      if (profundidade > 256) throw new ErroPdf('PDF_INVALIDO', 'árvore de páginas profunda demais');
      let refNo = null;
      if (tagDe(no) === 'ref') {
        refNo = no;
        if (vistos.has(no.num)) {
          throw new ErroPdf('PDF_INVALIDO', `ciclo ou nó repetido na árvore de páginas (objeto ${no.num})`);
        }
        vistos.add(no.num);
        no = this.obterObjeto(no);
      }
      if (!ehDict(no)) throw new ErroPdf('PDF_INVALIDO', 'nó da árvore de páginas não é dicionário');

      const herdadosAqui = { ...herdados };
      for (const chave of HERDADAS) {
        if (no[chave] !== undefined) herdadosAqui[chave] = no[chave];
      }

      if (no.Kids !== undefined) {
        const kids = this.resolverValor(no.Kids);
        if (!Array.isArray(kids)) throw new ErroPdf('PDF_INVALIDO', '/Kids não é um array');
        for (const kid of kids) percorrer(kid, herdadosAqui, profundidade + 1);
        return;
      }
      if (ehNome(no.Type, 'Pages')) {
        throw new ErroPdf('PDF_INVALIDO', 'nó /Pages sem /Kids');
      }

      const efetivo = { ...no };
      for (const chave of HERDADAS) {
        if (efetivo[chave] === undefined && herdadosAqui[chave] !== undefined) {
          efetivo[chave] = herdadosAqui[chave];
        }
      }
      if (efetivo.MediaBox === undefined) {
        throw new ErroPdf('PDF_INVALIDO', 'página sem /MediaBox');
      }
      validarCaixa(efetivo.MediaBox, 'MediaBox');
      if (efetivo.CropBox !== undefined) validarCaixa(efetivo.CropBox, 'CropBox');
      paginas.push({ ref: refNo, dict: efetivo });
    };

    percorrer(paginasRaiz, {}, 0);
    if (paginas.length === 0) throw new ErroPdf('PDF_SEM_PAGINAS', 'PDF sem páginas');
    this.paginas = paginas;
  }
}

/**
 * Lê um PDF do buffer e devolve o documento com a árvore de páginas carregada.
 * @param {Buffer} buf
 * @returns {DocumentoPdf}
 */
export function lerPdf(buf) {
  if (!Buffer.isBuffer(buf)) throw new ErroPdf('PDF_INVALIDO', 'entrada não é um Buffer');
  const doc = new DocumentoPdf(buf);
  doc.lerEstrutura();
  doc.lerPaginas();
  return doc;
}
