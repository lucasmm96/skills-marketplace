/**
 * Modelo de valores PDF, serializador e escritor com xref clássica.
 *
 * Valores são JS simples:
 *   - números, booleanos, null
 *   - arrays JS
 *   - dicts: objetos JS { Chave: valor } (a chave vira /Nome)
 *   - nome(valor), bytes(buffer), ref(num, gen), palavra(txt), stream(dict, dados)
 *
 * Tudo é serializado como Buffer para os offsets da xref serem exatos em bytes.
 * Sem datas, sem aleatoriedade: mesmos valores → mesmos bytes.
 */

import zlib from 'node:zlib';

import { ErroPdf, ErroUso } from './erros.mjs';
import { geometriaDaPagina } from './imagem.mjs';

/**
 * Marca interna dos valores PDF com forma própria (nome, bytes, ref, stream,
 * palavra). É um Symbol para nunca colidir com uma chave de dicionário PDF
 * escrita como string (um dicionário pode ter /tipo ou /valor à vontade).
 */
export const TAG = Symbol('valorPdf');
export const tagDe = (v) => (v && typeof v === 'object' ? v[TAG] : undefined);

export const nome = (valor) => ({ [TAG]: 'nome', valor });
export const bytes = (valor) =>
  ({ [TAG]: 'bytes', valor: Buffer.isBuffer(valor) ? valor : Buffer.from(String(valor), 'latin1') });
export const ref = (num, gen = 0) => ({ [TAG]: 'ref', num, gen });
export const palavra = (valor) => ({ [TAG]: 'palavra', valor });
export const stream = (dict, dados) => ({ [TAG]: 'stream', dict, dados });

/** Dicionário PDF comum (objeto JS sem a marca interna). */
export function ehDict(v) {
  return (
    Boolean(v) &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    !Buffer.isBuffer(v) &&
    tagDe(v) === undefined
  );
}

const DELIMITADORES = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%', '#']);

function serializarNome(valor) {
  let saida = '/';
  for (const byte of Buffer.from(valor, 'latin1')) {
    const ch = String.fromCharCode(byte);
    if (byte < 0x21 || byte > 0x7e || DELIMITADORES.has(ch)) {
      saida += `#${byte.toString(16).padStart(2, '0')}`;
    } else {
      saida += ch;
    }
  }
  return saida;
}

export function formatarNumero(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    throw new ErroPdf('PDF_INVALIDO', `número inválido para PDF: ${n}`);
  }
  if (Object.is(n, -0)) return '0';
  if (Number.isInteger(n)) return String(n);
  let s = String(n);
  if (s.includes('e') || s.includes('E')) {
    s = n.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
  }
  return s;
}

/** Serializa um valor PDF. */
export function serializar(valor) {
  if (valor === null || valor === undefined) return Buffer.from('null');
  if (typeof valor === 'number') return Buffer.from(formatarNumero(valor));
  if (typeof valor === 'boolean') return Buffer.from(valor ? 'true' : 'false');
  if (typeof valor === 'string') {
    // String solta não existe no modelo; vira bytes para não escapar nada.
    return serializar(bytes(valor));
  }
  if (Buffer.isBuffer(valor)) return serializar(bytes(valor));
  if (Array.isArray(valor)) {
    const partes = [Buffer.from('[')];
    valor.forEach((item, i) => {
      if (i > 0) partes.push(Buffer.from(' '));
      partes.push(serializar(item));
    });
    partes.push(Buffer.from(']'));
    return Buffer.concat(partes);
  }
  if (typeof valor === 'object') {
    const marca = tagDe(valor);
    if (marca === 'nome') return Buffer.from(serializarNome(valor.valor));
    if (marca === 'bytes') {
      return Buffer.from(`<${valor.valor.toString('hex')}>`);
    }
    if (marca === 'ref') return Buffer.from(`${valor.num} ${valor.gen} R`);
    if (marca === 'palavra') return Buffer.from(String(valor.valor));
    if (marca === 'stream') {
      const dict = { ...valor.dict, Length: valor.dados.length };
      const cabecalho = serializar(dict);
      return Buffer.concat([
        cabecalho,
        Buffer.from('\nstream\n'),
        valor.dados,
        Buffer.from('\nendstream'),
      ]);
    }
    // dict comum
    const partes = [Buffer.from('<<')];
    for (const [chave, item] of Object.entries(valor)) {
      if (item === undefined) continue;
      partes.push(Buffer.from(' '), Buffer.from(serializarNome(chave)), Buffer.from(' '), serializar(item));
    }
    partes.push(Buffer.from(' >>'));
    return Buffer.concat(partes);
  }
  throw new ErroPdf('PDF_INVALIDO', `valor PDF não suportado: ${typeof valor}`);
}

/** Escritor de PDF com xref clássica e objetos numerados a partir de 1. */
export class EscritorPdf {
  constructor({ versao = '1.7' } = {}) {
    this.versao = versao;
    this.objetos = [];
  }

  /** Reserva um número de objeto e devolve a referência. */
  reservar() {
    this.objetos.push(null);
    return ref(this.objetos.length, 0);
  }

  /** Define o valor de um número de objeto (1-based). */
  definir(numero, valor) {
    if (!Number.isInteger(numero) || numero < 1 || numero > this.objetos.length) {
      throw new ErroPdf('PDF_INVALIDO', `número de objeto inválido: ${numero}`);
    }
    this.objetos[numero - 1] = valor;
  }

  /** Adiciona um objeto e devolve a referência. */
  adicionar(valor) {
    this.objetos.push(valor);
    return ref(this.objetos.length, 0);
  }

  /**
   * Monta o arquivo final.
   * @param {{raiz: object, info?: object|null}} opcoes
   * @returns {Buffer}
   */
  finalizar({ raiz, info = null }) {
    if (this.objetos.some((obj) => obj === null)) {
      throw new ErroPdf('PDF_INVALIDO', 'há objeto reservado e não definido');
    }
    const pedacos = [Buffer.from(`%PDF-${this.versao}\n%`), Buffer.from([0xe2, 0xe3, 0xcf, 0xd3, 0x0a])];
    const offsets = [];
    let tamanho = pedacos[0].length + pedacos[1].length;

    this.objetos.forEach((valor, indice) => {
      const numero = indice + 1;
      const cabecalho = Buffer.from(`${numero} 0 obj\n`);
      const corpo = serializar(valor);
      const rodape = Buffer.from('\nendobj\n');
      offsets.push(tamanho);
      pedacos.push(cabecalho, corpo, rodape);
      tamanho += cabecalho.length + corpo.length + rodape.length;
    });

    const inicioXref = tamanho;
    const linhas = [`xref\n0 ${this.objetos.length + 1}`, '0000000000 65535 f '];
    for (const offset of offsets) linhas.push(`${String(offset).padStart(10, '0')} 00000 n `);
    let trailer = `trailer\n<< /Size ${this.objetos.length + 1} /Root ${raiz.num} ${raiz.gen} R`;
    if (info) trailer += ` /Info ${info.num} ${info.gen} R`;
    trailer += ' >>\n';
    const cauda =
      `${linhas.join('\n')}\n` +
      `${trailer}startxref\n${inicioXref}\n%%EOF\n`;
    pedacos.push(Buffer.from(cauda, 'latin1'));
    return Buffer.concat(pedacos);
  }
}

const PRODUCER = 'pdf-manager';

function comprimir(buf) {
  return zlib.deflateSync(buf);
}

/**
 * Monta um PDF com uma página por imagem, na ordem recebida.
 * @param {Array<object>} imagens decodificadas por ./imagem.mjs
 * @param {{natural?: boolean, dpi?: number, margemMm?: number}} [opcoes]
 * @returns {Buffer}
 */
export function pdfDeImagens(imagens, opcoes = {}) {
  if (!Array.isArray(imagens) || imagens.length === 0) {
    throw new ErroUso('informe ao menos uma imagem');
  }
  const escritor = new EscritorPdf({ versao: '1.7' });
  const catalogo = escritor.reservar();
  const paginas = escritor.reservar();
  const info = escritor.adicionar({ Producer: bytes(PRODUCER) });

  const kids = [];
  for (const imagem of imagens) {
    const { larguraPt, alturaPt, cm } = geometriaDaPagina(imagem, opcoes);

    const dictImagem = {
      Type: nome('XObject'),
      Subtype: nome('Image'),
      Width: imagem.largura,
      Height: imagem.altura,
      ColorSpace: nome(imagem.espaco),
      BitsPerComponent: 8,
      Filter: nome(imagem.codificacao),
    };
    let dadosImagem;
    if (imagem.formato === 'jpeg') {
      dadosImagem = imagem.dados;
    } else {
      dadosImagem = comprimir(imagem.pixels);
      if (imagem.alpha) {
        const mascara = escritor.adicionar(
          stream(
            {
              Type: nome('XObject'),
              Subtype: nome('Image'),
              Width: imagem.largura,
              Height: imagem.altura,
              ColorSpace: nome('DeviceGray'),
              BitsPerComponent: 8,
              Filter: nome('FlateDecode'),
            },
            comprimir(imagem.alpha),
          ),
        );
        dictImagem.SMask = mascara;
      }
    }
    const xobj = escritor.adicionar(stream(dictImagem, dadosImagem));

    const conteudo = escritor.adicionar(
      stream({}, Buffer.from(`q\n${cm.map(formatarNumero).join(' ')} cm\n/Im0 Do\nQ\n`, 'latin1')),
    );

    const pagina = escritor.adicionar({
      Type: nome('Page'),
      Parent: paginas,
      MediaBox: [0, 0, larguraPt, alturaPt],
      Resources: { XObject: { Im0: xobj } },
      Contents: conteudo,
    });
    kids.push(pagina);
  }

  escritor.definir(catalogo.num, { Type: nome('Catalog'), Pages: paginas });
  escritor.definir(paginas.num, { Type: nome('Pages'), Kids: kids, Count: kids.length });

  return escritor.finalizar({ raiz: catalogo, info });
}
