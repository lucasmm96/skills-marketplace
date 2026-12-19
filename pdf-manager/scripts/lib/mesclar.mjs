/**
 * Mesclagem de PDFs: achata as páginas de cada entrada, na ordem recebida, num
 * PDF novo com xref clássica.
 *
 * Cada documento de origem tem seu próprio mapa de renumeração — o objeto 5 de
 * um PDF não é o objeto 5 de outro. A cópia é transitiva a partir das páginas:
 * conteúdo, recursos, fontes, imagens e aparências de anotações vêm junto.
 *
 * O que fica de fora (documentado no README): catálogo antigo, sumário, anexos,
 * formulários, assinaturas, estrutura de tags e ações. Anotações visuais são
 * mantidas sem interatividade; widgets, anexos, mídia e popups são removidos.
 *
 * Imagens (JPEG/PNG) também entram na mesclagem: `juntarPdfsEImagens` converte
 * cada uma numa página em memória, sem arquivo intermediário.
 */

import { ErroPdf, ErroUso } from './erros.mjs';
import {
  EscritorPdf,
  bytes,
  ehDict,
  nome,
  pdfDeImagens,
  stream,
  tagDe,
} from './escrita_pdf.mjs';
import { decodificarImagem, detectarFormato } from './imagem.mjs';
import { lerPdf } from './leitura_pdf.mjs';

const CHAVES_PAGINA_RETIRADAS = new Set([
  'Parent',
  'StructParents',
  'B',
  'AA',
  'Annots',
  'Metadata',
]);

const CHAVES_ANOTACAO_RETIRADAS = new Set([
  'A',
  'AA',
  'PA',
  'Dest',
  'Popup',
  'IRT',
  'Parent',
  'P',
  'StructParent',
]);

const ANOTACOES_DESCARTADAS = new Set([
  'Widget',
  'Sig',
  'Popup',
  'FileAttachment',
  'Sound',
  'Movie',
  'Screen',
  '3D',
  'RichMedia',
  'Redact',
]);

function definir(dict, chave, valor) {
  Object.defineProperty(dict, chave, { value: valor, enumerable: true, writable: true, configurable: true });
}

function versaoNumerica(v) {
  const [maior, menor] = String(v).split('.').map(Number);
  return (Number.isFinite(maior) ? maior : 1) * 100 + (Number.isFinite(menor) ? menor : 7);
}

function versaoDeSaida(versoes) {
  let melhor = '1.7';
  for (const v of versoes) {
    if (versaoNumerica(v) > versaoNumerica(melhor)) melhor = v;
  }
  return melhor;
}

function copiarValor(ctx, valor, profundidade = 0) {
  if (profundidade > 500) throw new ErroPdf('PDF_INVALIDO', 'estrutura PDF aninhada demais ao mesclar');
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'number' || typeof valor === 'boolean') return valor;
  if (typeof valor === 'string') return valor;
  const marca = tagDe(valor);
  if (marca === 'nome' || marca === 'bytes' || marca === 'palavra') return valor;
  if (marca === 'ref') return copiarRef(ctx, valor);
  if (marca === 'stream') {
    return stream(copiarDict(ctx, valor.dict, profundidade + 1), valor.dados);
  }
  if (Array.isArray(valor)) return valor.map((item) => copiarValor(ctx, item, profundidade + 1));
  if (ehDict(valor)) return copiarDict(ctx, valor, profundidade + 1);
  throw new ErroPdf('PDF_INVALIDO', `valor PDF desconhecido ao mesclar: ${typeof valor}`);
}

function copiarDict(ctx, dict, profundidade = 0) {
  const saida = {};
  for (const [chave, valor] of Object.entries(dict)) {
    if (valor === undefined) continue;
    definir(saida, chave, copiarValor(ctx, valor, profundidade));
  }
  return saida;
}

function copiarRef(ctx, r) {
  const mapeado = ctx.mapa.get(r.num);
  // Resolve sempre: valida geração/existência mesmo quando já mapeado (páginas
  // são pré-numeradas antes de o conteúdo ser copiado).
  const alvo = ctx.doc.obterObjeto(r);
  if (mapeado) return mapeado;

  const novo = ctx.escritor.reservar();
  ctx.mapa.set(r.num, novo);
  const copiado = copiarValor(ctx, alvo, 0);
  ctx.escritor.definir(novo.num, copiado);
  return novo;
}

function copiarAnotacao(ctx, entrada, paginaNova) {
  const valor = ctx.doc.resolverValor(entrada);
  if (!ehDict(valor)) {
    throw new ErroPdf('PDF_INVALIDO', 'anotação em /Annots não é um dicionário');
  }
  const subtipo = tagDe(valor.Subtype) === 'nome' ? valor.Subtype.valor : '';
  if (ANOTACOES_DESCARTADAS.has(subtipo)) return null;

  const eraRef = tagDe(entrada) === 'ref';
  const existente = eraRef ? ctx.mapa.get(entrada.num) : null;
  if (existente) return existente;

  const novo = ctx.escritor.reservar();
  if (eraRef) ctx.mapa.set(entrada.num, novo);

  const limpo = {};
  for (const [chave, item] of Object.entries(valor)) {
    if (CHAVES_ANOTACAO_RETIRADAS.has(chave) || item === undefined) continue;
    definir(limpo, chave, copiarValor(ctx, item, 0));
  }
  definir(limpo, 'P', paginaNova);
  ctx.escritor.definir(novo.num, limpo);
  return novo;
}

function copiarPagina(ctx, pagina, paginaNova, paginasNovas) {
  const dict = pagina.dict;
  const limpo = {};

  // Anotações primeiro: se alguma chave da página (ou de outra anotação)
  // apontar para elas, já caem na cópia saneada em vez de uma cópia genérica.
  if (dict.Annots !== undefined) {
    const anots = ctx.doc.resolverValor(dict.Annots);
    if (!Array.isArray(anots)) throw new ErroPdf('PDF_INVALIDO', '/Annots da página não é um array');
    const novas = [];
    for (const entrada of anots) {
      const nova = copiarAnotacao(ctx, entrada, paginaNova);
      if (nova) novas.push(nova);
    }
    if (novas.length > 0) definir(limpo, 'Annots', novas);
  }

  for (const [chave, valor] of Object.entries(dict)) {
    if (CHAVES_PAGINA_RETIRADAS.has(chave) || valor === undefined) continue;
    definir(limpo, chave, copiarValor(ctx, valor, 0));
  }
  definir(limpo, 'Type', nome('Page'));
  definir(limpo, 'Parent', paginasNovas);

  return limpo;
}

/**
 * @param {Buffer[]} buffers
 * @param {{nomes?: string[]}} [opcoes] nomes só para contextualizar erros
 * @returns {{pdf: Buffer, paginasPorArquivo: number[], total: number}}
 */
export function mesclarPdfs(buffers, opcoes = {}) {
  if (!Array.isArray(buffers) || buffers.length === 0) {
    throw new ErroUso('informe ao menos um PDF para mesclar');
  }
  const nomes = opcoes.nomes ?? [];
  const docs = buffers.map((buf, i) => {
    try {
      return lerPdf(buf);
    } catch (erro) {
      if (erro instanceof ErroPdf) {
        const prefixo = nomes[i] ? `${nomes[i]}: ` : '';
        throw new ErroPdf(erro.codigo, `${prefixo}${erro.message}`);
      }
      throw erro;
    }
  });
  const escritor = new EscritorPdf({ versao: versaoDeSaida(docs.map((doc) => doc.versao)) });
  const catalogo = escritor.reservar();
  const paginas = escritor.reservar();
  const info = escritor.adicionar({ Producer: bytes('pdf-manager') });

  const kids = [];
  const paginasPorArquivo = [];

  for (const [indiceDoc, doc] of docs.entries()) {
    const ctx = { doc, escritor, mapa: new Map() };

    // Pré-numera todas as páginas do documento antes de copiar qualquer coisa:
    // assim uma referência de volta para a página (anotação, por exemplo) cai
    // na página certa em vez de duplicá-la.
    const novas = doc.paginas.map((pagina) => {
      const novo = escritor.reservar();
      if (pagina.ref) {
        if (ctx.mapa.has(pagina.ref.num)) {
          throw new ErroPdf('PDF_INVALIDO', `página repetida na árvore (objeto ${pagina.ref.num})`);
        }
        ctx.mapa.set(pagina.ref.num, novo);
      }
      return novo;
    });

    try {
      doc.paginas.forEach((pagina, i) => {
        const limpo = copiarPagina(ctx, pagina, novas[i], paginas);
        escritor.definir(novas[i].num, limpo);
        kids.push(novas[i]);
      });
    } catch (erro) {
      if (erro instanceof ErroPdf) {
        const prefixo = nomes[indiceDoc] ? `${nomes[indiceDoc]}: ` : '';
        throw new ErroPdf(erro.codigo, `${prefixo}${erro.message}`);
      }
      throw erro;
    }
    paginasPorArquivo.push(doc.paginas.length);
  }

  escritor.definir(catalogo.num, { Type: nome('Catalog'), Pages: paginas });
  escritor.definir(paginas.num, { Type: nome('Pages'), Kids: kids, Count: kids.length });
  const pdf = escritor.finalizar({ raiz: catalogo, info });

  // Verificação estrutural: re-lê a saída com o próprio leitor.
  const verificado = lerPdf(pdf);
  if (verificado.paginas.length !== kids.length) {
    throw new ErroPdf(
      'PDF_INVALIDO',
      `verificação falhou: saída tem ${verificado.paginas.length} páginas, esperava ${kids.length}`,
    );
  }
  return { pdf, paginasPorArquivo, total: kids.length };
}

/**
 * Mescla PDFs e imagens (JPEG/PNG) na ordem recebida, sem arquivos temporários.
 *
 * A entrada com assinatura de JPEG/PNG vira uma página em memória, com as
 * mesmas regras de página do comando `imagem` (`opcoes.imagens`); o resto é
 * lido como PDF, como em `mesclarPdfs` — por isso entradas só de PDF se
 * comportam exatamente como antes, inclusive nos erros. A assinatura de imagem
 * decide: é a mesma classificação de `listar --com-tipo` e de `pasta`.
 *
 * @param {Buffer[]} buffers
 * @param {{nomes?: string[], imagens?: {natural?: boolean, dpi?: number, margemMm?: number}}} [opcoes]
 *   `nomes` contextualiza erros com o nome do arquivo de origem.
 * @returns {{pdf: Buffer, paginasPorArquivo: number[], total: number,
 *            itens: Array<{tipo: 'pdf'|'imagem', paginas: number,
 *                          imagem?: {formato: string, largura: number,
 *                                   altura: number, orientacao: number}}>}}
 *   `itens[i]` descreve a entrada `i` (uma imagem vira sempre 1 página).
 */
export function juntarPdfsEImagens(buffers, opcoes = {}) {
  if (!Array.isArray(buffers) || buffers.length === 0) {
    throw new ErroUso('informe ao menos um PDF ou imagem para mesclar');
  }
  const nomes = opcoes.nomes ?? [];
  const itens = [];
  const pdfs = buffers.map((buf, i) => {
    if (detectarFormato(buf) === null) {
      itens.push({ tipo: 'pdf', paginas: 0 });
      return buf;
    }
    const prefixo = nomes[i] ? `${nomes[i]}: ` : '';
    let imagem;
    try {
      imagem = decodificarImagem(buf);
    } catch (erro) {
      if (erro instanceof ErroPdf) throw new ErroPdf(erro.codigo, `${prefixo}${erro.message}`);
      throw erro;
    }
    itens.push({ tipo: 'imagem', paginas: 1, imagem });
    return pdfDeImagens([imagem], opcoes.imagens);
  });

  const { pdf, paginasPorArquivo, total } = mesclarPdfs(pdfs, { nomes });
  itens.forEach((item, i) => {
    if (item.tipo === 'pdf') item.paginas = paginasPorArquivo[i];
  });
  return { pdf, paginasPorArquivo, total, itens };
}
