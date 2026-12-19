#!/usr/bin/env node
/**
 * pdf.mjs — utilitários de PDF com scripts determinísticos.
 *
 *   node pdf.mjs imagem <img1> [img2...] -o saida.pdf
 *        [--natural] [--margem MM] [--dpi N] [--sobrescrever] [--exit-zero]
 *   node pdf.mjs mesclar <a.pdf> <img.jpg> [...] -o saida.pdf
 *        [--natural] [--margem MM] [--dpi N] [--sobrescrever] [--exit-zero]
 *   node pdf.mjs pasta <pasta> -o saida.pdf
 *        [--ignorar-outros] [--natural] [--margem MM] [--dpi N] [--sobrescrever] [--exit-zero]
 *   node pdf.mjs listar <pasta> [outra pasta...] [--tudo | --imagens | --pdfs] [--com-tipo]
 *   node pdf.mjs ordenar <arq1> [arq2...]
 *   node pdf.mjs doctor
 *
 * O script decide; o modelo só monta o comando e relata a saída. Só lê as
 * entradas e escreve o arquivo de saída (temporário no mesmo diretório, rename
 * por último). Imagem misturada com PDF vira página em memória: `mesclar` e
 * `pasta` não criam intermediários para nomear nem apagar. Sem rede, sem cache.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import zlib from 'node:zlib';

import { ErroPdf, ErroUso } from './lib/erros.mjs';
import { inspecionarPasta, ordenarAlfabeticamente } from './lib/arquivos.mjs';
import { decodificarImagem, detectarFormato, dimensoesExibidas } from './lib/imagem.mjs';
import { crc32 } from './lib/png.mjs';
import { pdfDeImagens } from './lib/escrita_pdf.mjs';
import { lerPdf } from './lib/leitura_pdf.mjs';
import { juntarPdfsEImagens, mesclarPdfs } from './lib/mesclar.mjs';

/** Códigos de saída: 0 sucesso · 1 entrada inválida/não suportada · 3 uso/ambiente. */
const SAIDA = { OK: 0, INVALIDA: 1, ERRO: 3 };

const AJUDA = `Uso:
  pdf.mjs imagem <img1> [img2...] -o saida.pdf [--natural] [--margem MM] [--dpi N] [--sobrescrever] [--exit-zero]
  pdf.mjs mesclar <a.pdf> <img.jpg> [...] -o saida.pdf [--natural] [--margem MM] [--dpi N] [--sobrescrever] [--exit-zero]
  pdf.mjs pasta <pasta> -o saida.pdf [--ignorar-outros] [--natural] [--margem MM] [--dpi N] [--sobrescrever] [--exit-zero]
  pdf.mjs listar <pasta> [outra pasta...] [--tudo | --imagens | --pdfs] [--com-tipo]
  pdf.mjs ordenar <arq1> [arq2...]
  pdf.mjs doctor

Imagem (JPEG e PNG; uma página por imagem, na ordem dos argumentos):
  sem --natural: página A4 (retrato ou paisagem conforme a imagem), imagem encaixada e centralizada, margem padrão 10 mm
  --natural: página do tamanho da imagem (1 px = 1 pt; use --dpi N para outra escala)

Mesclar e pasta (imagens entram como páginas, sem arquivos temporários):
  mesclar junta PDFs e imagens (JPEG/PNG) na ordem dos argumentos; --natural, --margem e --dpi só valem para as imagens
  pasta junta, em ordem alfabética, as imagens e os PDFs que estão na pasta indicada (sem entrar em subpastas)
  arquivo que não é imagem nem PDF é erro; --ignorar-outros o deixa de fora e o lista na saída

Listar e ordenar (não alteram arquivos):
  listar imprime um caminho absoluto por linha, em ordem alfabética; filtro padrão --tudo,
  --imagens (JPEG/PNG pelo conteúdo) ou --pdfs (cabeçalho %PDF-); com --com-tipo cada linha
  começa com IMG, PDF ou OUTRO; com mais de uma pasta, cada grupo vem sob o cabeçalho ## <pasta>
  ordenar imprime os argumentos em ordem alfabética, um por linha

Saída: 0 sucesso · 1 entrada inválida/não suportada · 3 erro de uso ou ambiente.`;

// JPEG mínimo (1x1, cinza) válido, para o auto-teste do doctor.
const JPEG_MINIMO_B64 =
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

function analisarArgumentos(argv) {
  const posicionais = [];
  const opcoes = {
    saida: null,
    natural: false,
    margem: null,
    dpi: null,
    sobrescrever: false,
    exitZero: false,
    filtro: null,
    comTipo: false,
    ignorarOutros: false,
    ajuda: false,
  };
  const comValor = { '-o': 'saida', '--saida': 'saida', '--margem': 'margem', '--dpi': 'dpi' };
  const filtrosPorOpcao = { '--tudo': 'tudo', '--imagens': 'imagens', '--pdfs': 'pdfs' };
  let fimDeOpcoes = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (fimDeOpcoes) {
      posicionais.push(arg);
      continue;
    }
    if (arg === '--') {
      fimDeOpcoes = true;
    } else if (filtrosPorOpcao[arg]) {
      const filtro = filtrosPorOpcao[arg];
      if (opcoes.filtro && opcoes.filtro !== filtro) {
        throw new ErroUso('escolha só um filtro: --tudo, --imagens ou --pdfs');
      }
      opcoes.filtro = filtro;
    } else if (arg === '--natural') {
      opcoes.natural = true;
    } else if (arg === '--sobrescrever') {
      opcoes.sobrescrever = true;
    } else if (arg === '--exit-zero') {
      opcoes.exitZero = true;
    } else if (arg === '--com-tipo') {
      opcoes.comTipo = true;
    } else if (arg === '--ignorar-outros') {
      opcoes.ignorarOutros = true;
    } else if (arg === '--help' || arg === '-h') {
      opcoes.ajuda = true;
    } else if (comValor[arg]) {
      const valor = argv[i + 1];
      if (valor === undefined) throw new ErroUso(`falta o valor de ${arg}`);
      opcoes[comValor[arg]] = valor;
      i += 1;
    } else if (arg.startsWith('-') && arg !== '-') {
      throw new ErroUso(`opção desconhecida: ${arg}`);
    } else {
      posicionais.push(arg);
    }
  }

  if (opcoes.margem !== null) {
    const n = Number(String(opcoes.margem).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) throw new ErroUso('--margem precisa ser um número ≥ 0 (em mm)');
    opcoes.margem = n;
  }
  if (opcoes.dpi !== null) {
    const n = Number(String(opcoes.dpi).replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) throw new ErroUso('--dpi precisa ser um número positivo');
    opcoes.dpi = n;
  }
  return { posicionais, opcoes };
}

// ------------------------------------------------------------------ caminhos

function chaveCaminho(caminho) {
  const resolvido = path.resolve(caminho);
  return process.platform === 'win32' ? resolvido.toLowerCase() : resolvido;
}

async function lerEntrada(caminho) {
  const absoluto = path.resolve(caminho);
  const info = await fs.stat(absoluto).catch(() => null);
  if (!info) throw new ErroUso(`arquivo não encontrado: ${absoluto}`, 'ARQUIVO_NAO_ENCONTRADO');
  if (!info.isFile()) throw new ErroUso(`não é um arquivo: ${absoluto}`, 'ARQUIVO_NAO_ENCONTRADO');
  try {
    return await fs.readFile(absoluto);
  } catch (erro) {
    throw new ErroUso(`não consegui ler ${absoluto}: ${erro.message}`, 'ERRO_IO');
  }
}

async function prepararSaida(caminhoSaida, entradas, sobrescrever) {
  if (!caminhoSaida) throw new ErroUso('informe o caminho de saída com -o ARQ');
  const destino = path.resolve(caminhoSaida);
  const chaves = new Set(entradas.map((p) => chaveCaminho(p)));
  if (chaves.has(chaveCaminho(destino))) {
    throw new ErroUso(`a saída não pode ser uma das entradas: ${destino}`, 'SAIDA_IGUAL_ENTRADA');
  }
  const dir = path.dirname(destino);
  const infoDir = await fs.stat(dir).catch(() => null);
  if (!infoDir || !infoDir.isDirectory()) {
    throw new ErroUso(`diretório de saída não encontrado: ${dir}`, 'DIRETORIO_NAO_ENCONTRADO');
  }
  const info = await fs.stat(destino).catch(() => null);
  if (info) {
    if (info.isDirectory()) throw new ErroUso(`a saída é um diretório: ${destino}`, 'SAIDA_JA_EXISTE');
    if (!sobrescrever) {
      throw new ErroUso(
        `a saída já existe: ${destino} (use --sobrescrever para substituir)`,
        'SAIDA_JA_EXISTE',
      );
    }
  }
  return destino;
}

async function gravarAtomico(destino, dados, sobrescrever) {
  const dir = path.dirname(destino);
  const base = path.basename(destino);
  const temporario = path.join(dir, `.${base}.${process.pid}.${Date.now().toString(36)}.tmp`);
  try {
    await fs.writeFile(temporario, dados, { flag: 'wx' });
    if (!sobrescrever) {
      const existe = await fs
        .stat(destino)
        .then(() => true, () => false);
      if (existe) {
        throw new ErroUso(
          `a saída já existe: ${destino} (use --sobrescrever para substituir)`,
          'SAIDA_JA_EXISTE',
        );
      }
    }
    await fs.rename(temporario, destino);
  } catch (erro) {
    await fs.rm(temporario, { force: true }).catch(() => {});
    if (erro instanceof ErroUso) throw erro;
    throw new ErroUso(`não consegui gravar ${destino}: ${erro.message}`, 'ERRO_IO');
  }
}

function verificar(pdf, paginasEsperadas) {
  try {
    const doc = lerPdf(pdf);
    if (doc.paginas.length !== paginasEsperadas) {
      throw new Error(`saída tem ${doc.paginas.length} páginas, esperava ${paginasEsperadas}`);
    }
  } catch (erro) {
    throw new ErroUso(`verificação da saída falhou: ${erro.message}`, 'VERIFICACAO_FALHOU');
  }
}

function formatarBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function comArquivo(nome, fn) {
  try {
    return fn();
  } catch (erro) {
    if (erro instanceof ErroPdf) {
      throw new ErroPdf(erro.codigo, `${nome}: ${erro.message}`);
    }
    throw erro;
  }
}

// -------------------------------------------------------- opções por comando

/** Opções que só afetam as páginas criadas a partir de imagens. */
const OPCOES_DE_IMAGEM = Object.freeze(['natural', 'dpi', 'margem']);

const ROTULO_DA_OPCAO = Object.freeze({
  saida: '-o/--saida',
  natural: '--natural',
  dpi: '--dpi',
  margem: '--margem',
  sobrescrever: '--sobrescrever',
  filtro: '--tudo/--imagens/--pdfs',
  comTipo: '--com-tipo',
  ignorarOutros: '--ignorar-outros',
});

/** Opções que cada comando aceita; qualquer outra é erro de uso. */
const ACEITAS = Object.freeze({
  imagem: Object.freeze(['saida', ...OPCOES_DE_IMAGEM, 'sobrescrever']),
  mesclar: Object.freeze(['saida', ...OPCOES_DE_IMAGEM, 'sobrescrever']),
  pasta: Object.freeze(['saida', ...OPCOES_DE_IMAGEM, 'sobrescrever', 'ignorarOutros']),
  listar: Object.freeze(['filtro', 'comTipo']),
  ordenar: Object.freeze([]),
});

function recusarOpcoesProibidas(comando, opcoes, aceitas) {
  const proibidas = Object.keys(ROTULO_DA_OPCAO)
    .filter((chave) => !aceitas.includes(chave) && opcoes[chave] !== null && opcoes[chave] !== false)
    .map((chave) => ROTULO_DA_OPCAO[chave]);
  if (proibidas.length > 0) {
    throw new ErroUso(`${comando} não aceita ${proibidas.join(', ')}`);
  }
}

function validarOpcoesDeImagem(opcoes) {
  if (opcoes.dpi !== null && !opcoes.natural) {
    throw new ErroUso('--dpi só faz sentido junto com --natural');
  }
  if (opcoes.margem !== null && opcoes.natural) {
    throw new ErroUso('--margem só faz sentido no modo A4 (sem --natural)');
  }
}

/** `--natural`, `--dpi` ou `--margem` sem nenhuma imagem é erro, não opção ignorada. */
function recusarOpcoesSemImagem(opcoes, oQueFalta) {
  const usadas = [
    ...(opcoes.natural ? ['--natural'] : []),
    ...(opcoes.dpi !== null ? ['--dpi'] : []),
    ...(opcoes.margem !== null ? ['--margem'] : []),
  ];
  if (usadas.length > 0) {
    const verbo = usadas.length === 1 ? 'aplica' : 'aplicam';
    throw new ErroUso(`${usadas.join(', ')} só ${verbo} a imagens (JPEG/PNG), e ${oQueFalta}`);
  }
}

function opcoesDeImagem(opcoes) {
  return { natural: opcoes.natural, dpi: opcoes.dpi ?? 72, margemMm: opcoes.margem ?? 10 };
}

// ------------------------------------------------------------------- relatos

/** Quantos nomes listar em avisos e erros antes de resumir o resto. */
const LIMITE_DE_NOMES = 20;

/** A lista inteira quando é curta; senão os primeiros nomes e a conta do resto. */
function resumirLista(lista, limite = LIMITE_DE_NOMES) {
  if (lista.length <= limite) return lista.join(', ');
  return `${lista.slice(0, limite).join(', ')} … e mais ${lista.length - limite}`;
}

function modoDaImagem(imagem, opcoes) {
  const disp = dimensoesExibidas(imagem);
  return opcoes.natural
    ? `natural ${opcoes.dpi ?? 72} dpi`
    : `A4 ${disp.largura > disp.altura ? 'paisagem' : 'retrato'}`;
}

/** Aviso em stderr: há subpastas, mas o comando não entra nelas. */
function avisarSubpastas(pasta, subpastas) {
  if (subpastas.length === 0) return;
  const rotulo = subpastas.length === 1 ? 'subpasta ignorada' : 'subpastas ignoradas';
  const nomes = subpastas.map((s) => path.basename(s));
  process.stderr.write(
    `Aviso: ${subpastas.length} ${rotulo} em ${pasta} (o comando não entra em subpastas): ${resumirLista(nomes)}\n`,
  );
}

/** Uma linha por entrada, na ordem em que viraram páginas, com o nome original. */
function linhasDeItens(itens, nomes, opcoes) {
  return itens.map((item, i) => {
    const numero = String(i + 1).padStart(2);
    if (item.tipo === 'pdf') {
      return ` ${numero}. ${nomes[i]} — ${item.paginas} ${item.paginas === 1 ? 'página' : 'páginas'}`;
    }
    const { formato, largura, altura } = item.imagem;
    const formatoTxt = formato === 'jpeg' ? 'JPEG' : 'PNG';
    return ` ${numero}. ${nomes[i]} — ${formatoTxt} ${largura}×${altura} — ${modoDaImagem(item.imagem, opcoes)}`;
  });
}

function descreverArquivos(itens) {
  const imagens = itens.filter((item) => item.tipo === 'imagem').length;
  const pdfs = itens.length - imagens;
  const partes = [];
  if (pdfs > 0) partes.push(`${pdfs} ${pdfs === 1 ? 'PDF' : 'PDFs'}`);
  if (imagens > 0) partes.push(`${imagens} ${imagens === 1 ? 'imagem' : 'imagens'}`);
  return `${itens.length} (${partes.join(' + ')})`;
}

// ----------------------------------------------------------------- comandos

async function comandoImagem(posicionais, opcoes) {
  if (posicionais.length === 0) throw new ErroUso('informe ao menos uma imagem');
  recusarOpcoesProibidas('imagem', opcoes, ACEITAS.imagem);
  if (!opcoes.saida) throw new ErroUso('informe o caminho de saída com -o ARQ');
  validarOpcoesDeImagem(opcoes);
  const destino = await prepararSaida(opcoes.saida, posicionais, opcoes.sobrescrever);

  const imagens = [];
  for (const caminho of posicionais) {
    const buf = await lerEntrada(caminho);
    const nome = path.basename(caminho);
    imagens.push(comArquivo(nome, () => decodificarImagem(buf)));
  }

  const pdf = pdfDeImagens(imagens, opcoesDeImagem(opcoes));
  verificar(pdf, imagens.length);
  await gravarAtomico(destino, pdf, opcoes.sobrescrever);

  const linhas = [`PDF criado: ${destino}`, `Páginas: ${imagens.length}`];
  imagens.forEach((imagem, i) => {
    const formato = imagem.formato === 'jpeg' ? 'JPEG' : 'PNG';
    linhas.push(` ${String(i + 1).padStart(2)}. ${path.basename(posicionais[i])} — ${formato} ${imagem.largura}×${imagem.altura} — ${modoDaImagem(imagem, opcoes)}`);
  });
  linhas.push(`Tamanho: ${formatarBytes(pdf.length)} · Verificado: OK`);
  process.stdout.write(`${linhas.join('\n')}\n`);
  return SAIDA.OK;
}

async function comandoMesclar(posicionais, opcoes) {
  if (posicionais.length === 0) throw new ErroUso('informe ao menos um PDF ou imagem (JPEG/PNG)');
  recusarOpcoesProibidas('mesclar', opcoes, ACEITAS.mesclar);
  if (!opcoes.saida) throw new ErroUso('informe o caminho de saída com -o ARQ');
  validarOpcoesDeImagem(opcoes);
  const destino = await prepararSaida(opcoes.saida, posicionais, opcoes.sobrescrever);

  const buffers = [];
  for (const caminho of posicionais) buffers.push(await lerEntrada(caminho));
  const nomes = posicionais.map((p) => path.basename(p));
  // Opções de imagem só têm efeito quando há imagem entre as entradas.
  if (!buffers.some((buf) => detectarFormato(buf) !== null)) {
    recusarOpcoesSemImagem(opcoes, 'nenhuma das entradas é imagem');
  }
  const { pdf, paginasPorArquivo, total, itens } = juntarPdfsEImagens(buffers, {
    nomes,
    imagens: opcoesDeImagem(opcoes),
  });

  await gravarAtomico(destino, pdf, opcoes.sobrescrever);

  const linhas = [
    `PDF criado: ${destino}`,
    `Páginas: ${total} (${paginasPorArquivo.join(' + ')})`,
    ...linhasDeItens(itens, nomes, opcoes),
    `Tamanho: ${formatarBytes(pdf.length)} · Verificado: OK`,
  ];
  process.stdout.write(`${linhas.join('\n')}\n`);
  return SAIDA.OK;
}

async function comandoPasta(posicionais, opcoes) {
  if (posicionais.length !== 1) {
    throw new ErroUso('informe exatamente uma pasta: pdf.mjs pasta <pasta> -o saida.pdf [--ignorar-outros]');
  }
  recusarOpcoesProibidas('pasta', opcoes, ACEITAS.pasta);
  if (!opcoes.saida) throw new ErroUso('informe o caminho de saída com -o ARQ');
  validarOpcoesDeImagem(opcoes);

  const { pasta, arquivos, subpastas } = await inspecionarPasta(posicionais[0], { comTipo: true });
  avisarSubpastas(pasta, subpastas);
  // A pasta inteira conta como entrada: uma saída que já existe dentro dela é
  // recusada como saída igual à entrada, mesmo com --sobrescrever.
  const destino = await prepararSaida(opcoes.saida, arquivos.map((a) => a.caminho), opcoes.sobrescrever);

  const outros = arquivos.filter((a) => a.tipo === 'OUTRO');
  if (outros.length > 0 && !opcoes.ignorarOutros) {
    const nomes = outros.map((a) => path.basename(a.caminho));
    const sujeito = outros.length === 1 ? '1 arquivo da pasta não é' : `${outros.length} arquivos da pasta não são`;
    const pronome = outros.length === 1 ? 'dispensá-lo' : 'dispensá-los';
    throw new ErroPdf(
      'ARQUIVO_NAO_SUPORTADO',
      `${sujeito} imagem (JPEG/PNG) nem PDF: ${resumirLista(nomes)} (use --ignorar-outros para ${pronome})`,
    );
  }
  const usados = arquivos.filter((a) => a.tipo !== 'OUTRO');
  if (usados.length === 0) throw new ErroUso(`a pasta não tem imagem (JPEG/PNG) nem PDF: ${pasta}`);
  if (!usados.some((a) => a.tipo === 'IMG')) {
    recusarOpcoesSemImagem(opcoes, 'a pasta não tem nenhuma imagem');
  }

  const buffers = [];
  for (const { caminho } of usados) buffers.push(await lerEntrada(caminho));
  const nomes = usados.map(({ caminho }) => path.basename(caminho));
  const { pdf, paginasPorArquivo, total, itens } = juntarPdfsEImagens(buffers, {
    nomes,
    imagens: opcoesDeImagem(opcoes),
  });
  verificar(pdf, total);
  await gravarAtomico(destino, pdf, opcoes.sobrescrever);

  const linhas = [
    `PDF criado: ${destino}`,
    `Pasta: ${pasta} · Arquivos: ${descreverArquivos(itens)}`,
    `Páginas: ${total} (${paginasPorArquivo.join(' + ')})`,
    ...linhasDeItens(itens, nomes, opcoes),
  ];
  if (outros.length > 0) {
    const rotulo = outros.length === 1 ? 'Ignorado (não é imagem nem PDF)' : 'Ignorados (não são imagem nem PDF)';
    linhas.push(`${rotulo}: ${resumirLista(outros.map((a) => path.basename(a.caminho)))}`);
  }
  linhas.push(`Tamanho: ${formatarBytes(pdf.length)} · Verificado: OK`);
  process.stdout.write(`${linhas.join('\n')}\n`);
  return SAIDA.OK;
}

async function comandoListar(posicionais, opcoes) {
  if (posicionais.length === 0) {
    throw new ErroUso(
      'informe ao menos uma pasta: pdf.mjs listar <pasta> [outra pasta...] [--tudo | --imagens | --pdfs] [--com-tipo]',
    );
  }
  recusarOpcoesProibidas('listar', opcoes, ACEITAS.listar);
  const varias = posicionais.length > 1;
  let saida = '';
  for (const pasta of posicionais) {
    const { pasta: absoluta, arquivos, subpastas } = await inspecionarPasta(pasta, {
      filtro: opcoes.filtro ?? 'tudo',
      comTipo: opcoes.comTipo,
    });
    avisarSubpastas(absoluta, subpastas);
    const linhas = arquivos.map(({ caminho, tipo }) => (opcoes.comTipo ? `${tipo} ${caminho}` : caminho));
    // Com uma pasta só a saída é só a lista (como sempre foi); com várias,
    // cada grupo vem sob um cabeçalho que não pode ser confundido com caminho.
    if (varias) saida += `## ${absoluta}\n`;
    if (linhas.length > 0) saida += `${linhas.join('\n')}\n`;
  }
  if (saida) process.stdout.write(saida);
  return SAIDA.OK;
}

function comandoOrdenar(posicionais, opcoes) {
  if (posicionais.length === 0) {
    throw new ErroUso('informe ao menos um arquivo: pdf.mjs ordenar <arq1> [arq2...]');
  }
  recusarOpcoesProibidas('ordenar', opcoes, ACEITAS.ordenar);
  process.stdout.write(`${ordenarAlfabeticamente(posicionais).join('\n')}\n`);
  return SAIDA.OK;
}

function pngMinimo(largura = 2, altura = 2) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (tipo, dados) => {
    const tamanho = Buffer.alloc(4);
    tamanho.writeUInt32BE(dados.length);
    const corpo = Buffer.concat([Buffer.from(tipo, 'latin1'), dados]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(corpo));
    return Buffer.concat([tamanho, corpo, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(largura, 0);
  ihdr.writeUInt32BE(altura, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const linhas = [];
  for (let y = 0; y < altura; y++) {
    linhas.push(Buffer.from([0]));
    const linha = Buffer.alloc(largura * 3);
    for (let x = 0; x < linha.length; x++) linha[x] = 200;
    linhas.push(linha);
  }
  const idat = zlib.deflateSync(Buffer.concat(linhas));
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

async function comandoDoctor() {
  const linhas = [`SO: ${process.platform} ${process.arch} — Node ${process.versions.node}`];
  const nodeMaior = Number(process.versions.node.split('.')[0]);
  let falhou = false;
  if (nodeMaior < 18) {
    linhas.push('PROBLEMA: este script exige Node 18 ou mais novo.');
    falhou = true;
  }
  linhas.push('Backend: nativo (Node + zlib) — nada a instalar');
  linhas.push('Formatos: JPEG (DCTDecode sem recomprimir) e PNG (FlateDecode)');

  const temporario = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-manager-doctor-'));
  try {
    const png = path.join(temporario, 'teste.png');
    const jpg = path.join(temporario, 'teste.jpg');
    await fs.writeFile(png, pngMinimo());
    await fs.writeFile(jpg, Buffer.from(JPEG_MINIMO_B64, 'base64'));

    const imgPng = decodificarImagem(await fs.readFile(png));
    const imgJpg = decodificarImagem(await fs.readFile(jpg));
    const pdf1 = pdfDeImagens([imgPng, imgJpg], { natural: false, dpi: 72, margemMm: 10 });
    if (lerPdf(pdf1).paginas.length !== 2) throw new Error('imagem→PDF devolveu contagem errada');
    const pdf2 = pdfDeImagens([imgJpg], { natural: true, dpi: 72 });
    const { pdf } = mesclarPdfs([pdf1, pdf2]);
    if (lerPdf(pdf).paginas.length !== 3) throw new Error('mesclagem devolveu contagem errada');

    await fs.writeFile(path.join(temporario, 'teste.pdf'), pdf1);
    await fs.writeFile(path.join(temporario, 'nota.txt'), 'texto');
    const todos = await inspecionarPasta(temporario);
    const imagens = await inspecionarPasta(temporario, { filtro: 'imagens' });
    const pdfs = await inspecionarPasta(temporario, { filtro: 'pdfs' });
    if (todos.arquivos.length !== 4 || imagens.arquivos.length !== 2 || pdfs.arquivos.length !== 1) {
      throw new Error('listagem devolveu resultado errado');
    }
    if (ordenarAlfabeticamente(['b', 'a', 'c']).join('') !== 'abc') {
      throw new Error('ordenação devolveu resultado errado');
    }

    // Pasta→PDF: o mesmo caminho do comando `pasta` — classifica pelo conteúdo,
    // dispensa o que não é imagem nem PDF e junta o resto em memória.
    const comTipo = await inspecionarPasta(temporario, { comTipo: true });
    if (comTipo.arquivos.map((a) => a.tipo).join(',') !== 'OUTRO,IMG,PDF,IMG') {
      throw new Error('classificação por conteúdo devolveu resultado errado');
    }
    const usados = comTipo.arquivos.filter((a) => a.tipo !== 'OUTRO');
    const mistura = juntarPdfsEImagens(
      await Promise.all(usados.map((a) => fs.readFile(a.caminho))),
      { nomes: usados.map((a) => path.basename(a.caminho)) },
    );
    if (mistura.total !== 4 || mistura.itens.map((item) => item.tipo).join(',') !== 'imagem,pdf,imagem') {
      throw new Error('pasta→PDF devolveu resultado errado');
    }
    linhas.push('Auto-teste: imagem→PDF OK · mesclagem OK · pasta→PDF OK · listagem OK · ordenação OK');
  } catch (erro) {
    linhas.push(`Auto-teste FALHOU: ${erro.message}`);
    falhou = true;
  } finally {
    await fs.rm(temporario, { recursive: true, force: true }).catch(() => {});
  }

  linhas.push('Privacidade: só lê as entradas e escreve a saída; sem rede, sem cache.');
  process.stdout.write(`${linhas.join('\n')}\n`);
  return falhou ? SAIDA.ERRO : SAIDA.OK;
}

async function principal() {
  let analisados;
  try {
    analisados = analisarArgumentos(process.argv.slice(2));
  } catch (erro) {
    process.stderr.write(`${erro.codigo ?? 'USO'}: ${erro.message}\n`);
    return SAIDA.ERRO;
  }
  const { posicionais, opcoes } = analisados;
  const comando = posicionais.shift();

  if (opcoes.ajuda || !comando) {
    process.stdout.write(`${AJUDA}\n`);
    return opcoes.ajuda ? SAIDA.OK : SAIDA.ERRO;
  }

  try {
    switch (comando) {
      case 'imagem':
        return await comandoImagem(posicionais, opcoes);
      case 'mesclar':
        return await comandoMesclar(posicionais, opcoes);
      case 'pasta':
        return await comandoPasta(posicionais, opcoes);
      case 'listar':
        return await comandoListar(posicionais, opcoes);
      case 'ordenar':
        return comandoOrdenar(posicionais, opcoes);
      case 'doctor':
        return await comandoDoctor();
      default:
        throw new ErroUso(`comando desconhecido: ${comando}\n\n${AJUDA}`);
    }
  } catch (erro) {
    if (erro instanceof ErroPdf) {
      process.stderr.write(`${erro.codigo}: ${erro.message}\n`);
      return opcoes.exitZero ? SAIDA.OK : SAIDA.INVALIDA;
    }
    if (erro instanceof ErroUso) {
      process.stderr.write(`${erro.codigo}: ${erro.message}\n`);
      return SAIDA.ERRO;
    }
    process.stderr.write(`ERRO: ${erro?.stack ?? erro}\n`);
    return SAIDA.ERRO;
  }
}

principal().then((codigo) => {
  process.exitCode = codigo;
});
