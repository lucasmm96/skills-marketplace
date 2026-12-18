#!/usr/bin/env node
/**
 * conferir.mjs — conferência determinística de boleto × comprovante.
 *
 *   node conferir.mjs check <pasta> [--all] [--json F] [--csv F]
 *        [--backend auto|windows|unix] [--limite-visual N] [--pattern RX] [--exit-zero]
 *   node conferir.mjs validar <pasta> <parcela> --codigo "<texto>" [--valor "<R$>"]
 *   node conferir.mjs doctor
 *
 * O script decide; o modelo só é chamado para transcrever o que o script não
 * conseguiu ler. Nada é escrito na pasta de dados.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { NOMES, diagnostico, escolher } from './lib/backends/index.mjs';
import { apenasDigitos, formatarValor } from './lib/boleto.mjs';
import { avaliarCodigoIsolado, interpretar } from './lib/campos.mjs';
import { STATUS, decidir } from './lib/decisao.mjs';
import { PADRAO_PADRAO, inventariar } from './lib/inventario.mjs';
import * as relatorio from './lib/relatorio.mjs';
import { executar } from './lib/exec.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_OCR = path.resolve(AQUI, '..', 'tests', 'fixtures', 'ocr_digitos.png');

/** Códigos de saída: 0 tudo OK · 1 divergência · 2 pendência/atenção · 3 erro. */
const SAIDA = { OK: 0, DIVERGENTE: 1, PENDENTE: 2, ERRO: 3 };

const GRAVIDADE = {
  [STATUS.OK]: 0,
  [STATUS.ATENCAO]: 1,
  [STATUS.PENDENTE]: 2,
  [STATUS.DIVERGENTE]: 3,
};

const AJUDA = `Uso:
  conferir.mjs check <pasta> [--all] [--json ARQ] [--csv ARQ]
      [--backend auto|windows|unix] [--limite-visual N] [--pattern REGEX] [--exit-zero]
  conferir.mjs validar <pasta> <parcela> --codigo "TEXTO" [--valor "R$ 1.234,56"]
  conferir.mjs doctor

Saída de check: 0 tudo OK · 1 há DIVERGENTE · 2 há PENDENTE/ATENÇÃO · 3 erro de ambiente ou uso.`;

class ErroDeUso extends Error {}

function analisarArgumentos(argv) {
  const posicionais = [];
  const opcoes = {
    backend: 'auto',
    limiteVisual: 5,
    exitZero: false,
    tudo: false,
    json: null,
    csv: null,
    pattern: null,
    codigo: null,
    valor: null,
  };

  const comValor = {
    '--backend': 'backend',
    '--json': 'json',
    '--csv': 'csv',
    '--pattern': 'pattern',
    '--limite-visual': 'limiteVisual',
    '--codigo': 'codigo',
    '--valor': 'valor',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--all') opcoes.tudo = true;
    else if (arg === '--exit-zero') opcoes.exitZero = true;
    else if (arg === '--help' || arg === '-h') opcoes.ajuda = true;
    else if (comValor[arg]) {
      const valor = argv[i + 1];
      if (valor === undefined) throw new ErroDeUso(`falta o valor de ${arg}`);
      opcoes[comValor[arg]] = valor;
      i += 1;
    } else if (arg.startsWith('--')) {
      throw new ErroDeUso(`opção desconhecida: ${arg}`);
    } else {
      posicionais.push(arg);
    }
  }

  if (opcoes.limiteVisual !== undefined) {
    const numero = Number(opcoes.limiteVisual);
    if (!Number.isInteger(numero) || numero < 0) throw new ErroDeUso('--limite-visual precisa ser um inteiro ≥ 0');
    opcoes.limiteVisual = numero;
  }
  return { posicionais, opcoes };
}

function interpretarBruto(bruto, tentativa) {
  const leitura = interpretar(bruto?.texto ?? '');
  return {
    ...leitura,
    erro: bruto?.erro ?? null,
    tentativa: bruto?.tentativa ?? tentativa,
    largura: bruto?.largura ?? 0,
    altura: bruto?.altura ?? 0,
  };
}

function idDe(item, papel) {
  return `${papel === 'boleto' ? 'b' : 'c'}:${item.rotulo}`;
}

/** Lê um conjunto de arquivos (boletos, comprovantes ou ambos) numa tentativa. */
async function lerArquivos(entradas, backend, tentativa, concorrencia) {
  const alvo = entradas.map(({ item, papel }) => ({
    id: idDe(item, papel),
    caminho: item[papel].caminho,
    tipo: item[papel].tipo,
  }));
  return backend.ler(alvo, { tentativa, concorrencia });
}

/**
 * Quão boa é uma leitura, do ponto de vista de "deu para identificar o código".
 *
 * Só três degraus de propósito. Reler em escala maior às vezes recupera um
 * campo que a primeira passada perdeu (vale trocar) e às vezes devolve um texto
 * mais curto e mais limpo, sem nenhum vestígio do código (não vale trocar: o
 * texto curto não é melhor, só é menor).
 */
function qualidade(leitura) {
  if (leitura.codigos.length === 1) return 3;
  if (leitura.codigos.length === 0) return 1;
  return 0; // ambíguo
}

/** `escalonamentos` conta quantos arquivos foram relidos além da primeira passada. */
async function conferirPares(itens, backend, opcoes) {
  const entradas = [];
  for (const item of itens) {
    entradas.push({ item, papel: 'boleto' }, { item, papel: 'comprovante' });
  }

  const primeiros = await lerArquivos(entradas, backend, 1, opcoes.concorrencia);
  for (const { item, papel } of entradas) {
    item.leitura[papel] = interpretarBruto(primeiros.get(idDe(item, papel)), 1);
  }

  const decidirItem = (item) => {
    item.veredito = decidir({ boleto: item.leitura.boleto, comprovante: item.leitura.comprovante });
  };
  itens.forEach(decidirItem);

  let escalonamentos = 0;
  for (let tentativa = 2; tentativa <= 3; tentativa++) {
    const alvos = [];
    for (const item of itens) {
      // Comprovante que o script não conseguiu ler, e boleto sem código válido:
      // os dois podem melhorar numa renderização maior.
      if (item.veredito.requerLeituraVisual) alvos.push({ item, papel: 'comprovante' });
      if (item.leitura.boleto.codigos.length !== 1) alvos.push({ item, papel: 'boleto' });
    }
    if (alvos.length === 0) break;

    const novos = await lerArquivos(alvos, backend, tentativa, opcoes.concorrencia);
    escalonamentos += alvos.length;

    for (const { item, papel } of alvos) {
      const bruto = novos.get(idDe(item, papel));
      if (!bruto) continue;
      const leitura = interpretarBruto(bruto, tentativa);
      if (qualidade(leitura) <= qualidade(item.leitura[papel])) continue;

      // A leitura nova é mais informativa, mas ainda assim não pode piorar o
      // veredito: uma passada que acha o código e estraga o valor não serve.
      const anterior = item.leitura[papel];
      item.leitura[papel] = leitura;
      const veredito = decidir({ boleto: item.leitura.boleto, comprovante: item.leitura.comprovante });
      if (GRAVIDADE[veredito.status] > GRAVIDADE[item.veredito.status]) {
        item.leitura[papel] = anterior;
        continue;
      }
      item.veredito = veredito;
    }
  }

  return escalonamentos;
}

function estaDentro(destino, pasta) {
  const resolvido = path.resolve(destino);
  const raiz = path.resolve(pasta);
  const relativo = path.relative(raiz, resolvido);
  return relativo === '' || (!relativo.startsWith('..') && !path.isAbsolute(relativo));
}

function codigoDeSaida(itens, exitZero) {
  if (exitZero) return SAIDA.OK;
  let pior = SAIDA.OK;
  for (const item of itens) {
    if (item.veredito.status === STATUS.DIVERGENTE) return SAIDA.DIVERGENTE;
    if (item.veredito.status === STATUS.PENDENTE) pior = SAIDA.PENDENTE;
    else if (item.veredito.status === STATUS.ATENCAO && pior === SAIDA.OK) pior = SAIDA.PENDENTE;
  }
  return pior;
}

async function carregarPasta(caminhoPasta, opcoes) {
  if (!caminhoPasta) throw new ErroDeUso('informe a pasta de comprovantes');
  const absoluta = path.resolve(caminhoPasta);
  const info = await fs.stat(absoluta).catch(() => null);
  if (!info || !info.isDirectory()) throw new ErroDeUso(`pasta não encontrada: ${absoluta}`);

  let padrao = PADRAO_PADRAO;
  if (opcoes.pattern) {
    try {
      padrao = new RegExp(opcoes.pattern, 'i');
    } catch (erro) {
      throw new ErroDeUso(`--pattern inválido: ${erro.message}`);
    }
    // "regex|" sempre casa a string vazia, então o tamanho do match revela
    // quantos grupos de captura o padrão tem.
    const grupos = new RegExp(`${opcoes.pattern}|`).exec('').length - 1;
    if (grupos < 2) {
      throw new ErroDeUso('--pattern precisa de dois grupos de captura: o número da parcela e o papel (boleto|comprovante)');
    }
  }

  return inventariar(absoluta, { padrao });
}

async function resolverBackend(preferencia) {
  if (!NOMES.includes(preferencia) && preferencia !== 'auto') {
    throw new ErroDeUso(`--backend inválido: ${preferencia} (use auto, ${NOMES.join(' ou ')})`);
  }
  const backend = await escolher(preferencia);
  if (!backend) {
    throw new ErroDeUso('nenhum backend disponível nesta máquina. Rode "conferir.mjs doctor".');
  }
  return backend;
}

async function comandoCheck(posicionais, opcoes) {
  const inicio = Date.now();
  const inventario = await carregarPasta(posicionais[0], opcoes);

  for (const destino of [opcoes.json, opcoes.csv]) {
    if (destino && estaDentro(destino, inventario.pasta)) {
      throw new ErroDeUso(
        `recuso escrever "${destino}" dentro da pasta de dados — o relatório vai para fora dela`,
      );
    }
  }

  if (inventario.pares.length === 0) {
    throw new ErroDeUso(
      `nenhum par boleto+comprovante encontrado em ${inventario.pasta}. ` +
        'Confira o padrão dos nomes (use --pattern para ajustar).',
    );
  }

  const backend = await resolverBackend(opcoes.backend);
  const itens = inventario.pares.map((par) => ({ ...par, leitura: {}, veredito: null }));
  const concorrencia = Math.max(1, Math.min(Number(process.env.CONFERIR_CONCORRENCIA ?? 4) || 4, 8));

  const escalonamentos = await conferirPares(itens, backend, { concorrencia });

  const avisos = [];
  if (inventario.orfaos.length > 0) {
    avisos.push(
      `${inventario.orfaos.length} parcela(s) sem par: ` +
        inventario.orfaos.map((o) => `${o.parcela} (falta ${o.falta})`).join(', '),
    );
  }
  if (inventario.foraDoPadrao.length > 0) {
    avisos.push(`${inventario.foraDoPadrao.length} arquivo(s) fora do padrão de nome`);
  }
  if (inventario.duplicados.length > 0) {
    avisos.push(`${inventario.duplicados.length} arquivo(s) duplicado(s) para a mesma parcela e papel`);
  }

  const resultado = {
    pasta: inventario.pasta,
    backend: { nome: backend.nome, descricao: backend.descrever() },
    inventario,
    itens,
    avisos,
    metricas: { ms: Date.now() - inicio, escalonamentos, concorrencia },
  };

  if (opcoes.json) {
    await fs.writeFile(path.resolve(opcoes.json), `${JSON.stringify(relatorio.json(resultado), null, 2)}\n`, 'utf8');
  }
  if (opcoes.csv) {
    await fs.writeFile(path.resolve(opcoes.csv), `${relatorio.csv(resultado)}\n`, 'utf8');
  }

  process.stdout.write(
    `${relatorio.texto(resultado, { todos: opcoes.tudo, limiteVisual: opcoes.limiteVisual })}\n`,
  );
  return codigoDeSaida(itens, opcoes.exitZero);
}

async function comandoValidar(posicionais, opcoes) {
  const [caminhoPasta, parcela] = posicionais;
  if (!caminhoPasta || !parcela) throw new ErroDeUso('uso: validar <pasta> <parcela> --codigo "TEXTO"');
  if (!opcoes.codigo) throw new ErroDeUso('informe a transcrição em --codigo');

  const inventario = await carregarPasta(caminhoPasta, opcoes);
  const alvo = inventario.pares.find(
    (par) => par.rotulo === String(parcela).padStart(3, '0') || String(par.numero) === String(parcela),
  );
  if (!alvo) throw new ErroDeUso(`parcela ${parcela} não encontrada em ${inventario.pasta}`);

  const backend = await resolverBackend(opcoes.backend);
  const leitura = await lerArquivos([{ item: alvo, papel: 'boleto' }], backend, 1, 1);
  const boleto = interpretarBruto(leitura.get(idDe(alvo, 'boleto')), 1);

  if (boleto.codigos.length !== 1) {
    process.stdout.write(
      `parcela ${alvo.rotulo}: BOLETO_INVÁLIDO — não consegui ler um código válido no boleto ` +
        `(${boleto.erro ?? 'sem código'})\n`,
    );
    return opcoes.exitZero ? SAIDA.OK : SAIDA.ERRO;
  }
  const doBoleto = boleto.codigos[0];

  // Transcrição que é só o código (47 ou 44 dígitos) é conferida como veio: o
  // que o humano leu é o que vale, e um DV que não fecha é erro de transcrição.
  // Com texto em volta, aí sim procuramos o código dentro dele.
  const digitos = apenasDigitos(opcoes.codigo);
  const transcricao =
    digitos.length === 47 || digitos.length === 44
      ? avaliarCodigoIsolado(digitos)
      : interpretar(opcoes.codigo);

  if (transcricao.codigos.length !== 1) {
    const achados = transcricao.codigos.length + transcricao.quase.length;
    process.stdout.write(
      `parcela ${alvo.rotulo}: TRANSCRIÇÃO_INVÁLIDA — ` +
        (achados > 0
          ? 'os dígitos verificadores não fecham; releia o código no comprovante, dígito a dígito'
          : 'não encontrei um código de 44 ou 47 dígitos no texto transcrito') +
        '\n',
    );
    return opcoes.exitZero ? SAIDA.OK : SAIDA.PENDENTE;
  }

  const doComprovante = transcricao.codigos[0];
  const linhas = [];
  let pior = SAIDA.OK;

  if (doComprovante.codigo === doBoleto.codigo) {
    linhas.push(`parcela ${alvo.rotulo}: CÓDIGO OK`);
  } else {
    linhas.push(`parcela ${alvo.rotulo}: CÓDIGO DIVERGENTE`);
    linhas.push(`  boleto      ${doBoleto.linha}`);
    linhas.push(`  comprovante ${doComprovante.linha}`);
    pior = SAIDA.DIVERGENTE;
  }

  if (opcoes.valor !== null && opcoes.valor !== undefined) {
    const valores = interpretar(opcoes.valor).valores;
    const esperado = doBoleto.campos.valorCentavos * 100;
    if (valores.has(esperado)) {
      const extras = [...valores.values()].filter((v) => v.unidades !== esperado && v.unidades !== 0);
      if (extras.length === 0) {
        linhas.push(`  valor OK (${formatarValor(doBoleto.campos.valorCentavos)})`);
      } else {
        linhas.push(
          `  valor AVISO — além de ${formatarValor(doBoleto.campos.valorCentavos)} há ` +
            extras.map((v) => v.exemplos[0]).join(', '),
        );
        if (pior === SAIDA.OK) pior = SAIDA.PENDENTE;
      }
    } else if (valores.size === 0) {
      linhas.push('  valor NÃO_VERIFICADO — não encontrei valor monetário no texto informado');
      if (pior === SAIDA.OK) pior = SAIDA.PENDENTE;
    } else {
      linhas.push(
        `  valor DIVERGENTE — esperava ${formatarValor(doBoleto.campos.valorCentavos)}, ` +
          `encontrei ${[...valores.values()].map((v) => v.exemplos[0]).join(', ')}`,
      );
      pior = SAIDA.DIVERGENTE;
    }
  }

  process.stdout.write(`${linhas.join('\n')}\n`);
  return opcoes.exitZero ? SAIDA.OK : pior;
}

async function comandoDoctor() {
  const linhas = [];
  const nodeMaior = Number(process.versions.node.split('.')[0]);
  linhas.push(`SO: ${process.platform} ${process.arch} — Node ${process.versions.node}`);

  if (nodeMaior < 18) {
    linhas.push('PROBLEMA: este script exige Node 18 ou mais novo.');
  }

  linhas.push('');
  linhas.push('Backends');
  const diagnosticos = await diagnostico();
  for (const item of diagnosticos) {
    linhas.push(`  ${item.disponivel ? 'OK  ' : '--  '}${item.nome}: ${item.descricao}`);
    for (const comando of item.instalacao) linhas.push(`        instalar: ${comando}`);
  }

  if (process.platform === 'win32') {
    linhas.push('');
    linhas.push('PowerShell');
    try {
      const { stdout } = await executar('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '$PSVersionTable.PSVersion.ToString(); $ExecutionContext.SessionState.LanguageMode',
      ]);
      const [versao, modo] = stdout.trim().split(/\r?\n/);
      linhas.push(`  powershell.exe ${versao} (LanguageMode: ${modo})`);
      if (!versao.startsWith('5.')) {
        linhas.push('  AVISO: a ponte WinRT só funciona no powershell.exe 5.1, não no PowerShell 7.');
      }
      if (modo && modo.trim() !== 'FullLanguage') {
        linhas.push('  AVISO: em Constrained Language Mode a ponte WinRT não roda.');
      }
    } catch (erro) {
      linhas.push(`  não consegui executar powershell.exe: ${erro.message}`);
    }
  }

  linhas.push('');
  linhas.push('Auto-teste de OCR');
  const backend = await escolher('auto');
  if (!backend) {
    linhas.push('  pulado: nenhum backend disponível');
  } else {
    try {
      const leitura = await backend.ler(
        [{ id: 'teste', caminho: FIXTURE_OCR, tipo: 'imagem' }],
        { tentativa: 1, concorrencia: 1 },
      );
      const resultado = leitura.get('teste');
      const digitos = (resultado?.texto ?? '').replace(/\D/g, '');
      const esperado = '99911223344556';
      if (resultado?.erro) {
        linhas.push(`  FALHOU: ${resultado.erro}`);
      } else if (digitos.includes(esperado)) {
        linhas.push(`  OK — o backend ${backend.nome} leu os dígitos de teste`);
      } else {
        linhas.push(`  FALHOU: esperava ${esperado}, o OCR devolveu "${(resultado?.texto ?? '').trim().slice(0, 60)}"`);
      }
    } catch (erro) {
      linhas.push(`  FALHOU: ${erro.message}`);
    }
  }

  linhas.push('');
  linhas.push('Privacidade: o script só lê a pasta de dados. Recusa escrever relatórios dentro dela.');
  linhas.push('No backend unix, PDF sem camada de texto é renderizado num diretório temporário do sistema e apagado em seguida.');

  process.stdout.write(`${linhas.join('\n')}\n`);
  return SAIDA.OK;
}

async function principal() {
  const { posicionais, opcoes } = analisarArgumentos(process.argv.slice(2));
  const comando = posicionais.shift();

  if (opcoes.ajuda || !comando) {
    process.stdout.write(`${AJUDA}\n`);
    return opcoes.ajuda ? SAIDA.OK : SAIDA.ERRO;
  }

  switch (comando) {
    case 'check':
      return comandoCheck(posicionais, opcoes);
    case 'validar':
      return comandoValidar(posicionais, opcoes);
    case 'doctor':
      return comandoDoctor();
    default:
      throw new ErroDeUso(`comando desconhecido: ${comando}\n\n${AJUDA}`);
  }
}

principal()
  .then((codigo) => {
    process.exitCode = codigo;
  })
  .catch((erro) => {
    if (erro instanceof ErroDeUso) {
      process.stderr.write(`${erro.message}\n`);
      process.exitCode = SAIDA.ERRO;
      return;
    }
    process.stderr.write(`erro inesperado: ${erro?.stack ?? erro}\n`);
    process.exitCode = SAIDA.ERRO;
  });
