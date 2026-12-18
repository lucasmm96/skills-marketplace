/**
 * Formatação do resultado. A saída de texto é curta de propósito: contagens,
 * uma linha por exceção e a lista do que precisa de leitura visual. O código
 * completo só aparece nas exceções.
 */

import { formatarValor } from './boleto.mjs';
import { STATUS } from './decisao.mjs';

const ORDEM_STATUS = [STATUS.DIVERGENTE, STATUS.PENDENTE, STATUS.ATENCAO, STATUS.OK];

const ROTULO_STATUS = {
  [STATUS.OK]: 'OK',
  [STATUS.ATENCAO]: 'ATENÇÃO',
  [STATUS.PENDENTE]: 'PENDENTE',
  [STATUS.DIVERGENTE]: 'DIVERGENTE',
};

function contar(itens) {
  const contagem = { OK: 0, ATENCAO: 0, PENDENTE: 0, DIVERGENTE: 0 };
  for (const item of itens) contagem[item.veredito.status] += 1;
  return contagem;
}

function segundos(ms) {
  return `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
}

/** Motivo curto e legível para a linha de exceção. */
function motivoCurto(item) {
  const { veredito } = item;
  const partes = [];
  if (veredito.codigo.situacao !== 'OK') {
    partes.push(veredito.codigo.situacao === 'BOLETO_INVALIDO' ? 'boleto inválido' : `código ${veredito.codigo.situacao}`);
  }
  if (veredito.valor.situacao === 'AVISO') {
    const extras = veredito.valor.extras.map((e) => formatarValor(Math.round(e.unidades / 100))).join(', ');
    partes.push(`valor com ${extras}`);
  } else if (veredito.valor.situacao === 'DIVERGENTE') {
    partes.push('valor do boleto ausente');
  } else if (veredito.valor.situacao === 'NAO_VERIFICADO') {
    partes.push('valor não verificado');
  }
  if (veredito.tipo !== 'PAGAMENTO') partes.push(veredito.tipo.toLowerCase());
  return partes.join(' · ') || veredito.resumo;
}

function linhaExcecao(item, comDetalhe) {
  const linhas = [` ${item.rotulo}  ${ROTULO_STATUS[item.veredito.status].padEnd(10)} ${motivoCurto(item)}`];
  if (comDetalhe && item.veredito.codigo.situacao === 'DIVERGENTE') {
    const doBoleto = item.leitura.boleto.codigos[0];
    const doComprovante = item.leitura.comprovante.codigos[0];
    if (doBoleto) linhas.push(`      boleto      ${doBoleto.linha}`);
    if (doComprovante) linhas.push(`      comprovante ${doComprovante.linha}`);
  }
  if (comDetalhe && item.veredito.codigo.detalhe) {
    linhas.push(`      ${item.veredito.codigo.detalhe}`);
  }
  return linhas;
}

/**
 * @param {object} resultado
 * @param {{detalhado?: boolean}} [opcoes]
 */
export function texto(resultado, opcoes = {}) {
  const { todos = false, detalhado = false, limiteVisual = 5 } = opcoes;
  const contagem = contar(resultado.itens);
  const linhas = [];

  linhas.push(`Conferência de ${resultado.inventario.pares.length} pares em ${resultado.pasta}`);
  linhas.push(`Backend: ${resultado.backend.nome} — ${resultado.backend.descricao}`);
  linhas.push(
    `Resultado: ${ORDEM_STATUS.filter((s) => s !== STATUS.OK)
      .map((s) => `${ROTULO_STATUS[s]} ${contagem[s]}`)
      .join(' · ')} · OK ${contagem.OK}`,
  );

  const inventario = [
    `${resultado.inventario.orfaos.length} órfãos`,
    `${resultado.inventario.foraDoPadrao.length} fora do padrão`,
    `${resultado.inventario.duplicados.length} duplicados`,
  ];
  if (resultado.inventario.lacunas.length > 0) {
    inventario.push(`lacunas ${resultado.inventario.lacunas.join(', ')}`);
  }
  linhas.push(`Inventário: ${inventario.join(' · ')}`);

  const listados = todos
    ? resultado.itens
    : resultado.itens.filter((item) => item.veredito.status !== STATUS.OK);
  const mostrarCodigo = detalhado || listados.length <= 10;
  linhas.push('');
  if (listados.length === 0) {
    linhas.push('Nenhuma exceção.');
  } else {
    linhas.push(todos ? `Todos os pares (${listados.length})` : `Exceções (${listados.length})`);
    for (const item of listados) linhas.push(...linhaExcecao(item, mostrarCodigo));
  }

  const visuais = resultado.itens.filter((item) => item.veredito.requerLeituraVisual);
  if (visuais.length > 0) {
    linhas.push('');
    linhas.push(`Pendentes para leitura visual (${visuais.length})`);
    for (const item of visuais.slice(0, limiteVisual)) {
      linhas.push(` ${item.rotulo}  ${item.comprovante.caminho}`);
    }
    if (visuais.length > limiteVisual) {
      linhas.push(` ... e mais ${visuais.length - limiteVisual} (use --limite-visual para ver todos)`);
    }
  }

  for (const aviso of resultado.avisos) {
    linhas.push('');
    linhas.push(`Aviso: ${aviso}`);
  }

  linhas.push('');
  linhas.push(
    `Tempo: ${segundos(resultado.metricas.ms)} · ${resultado.itens.length} pares · ` +
      `escalonamentos: ${resultado.metricas.escalonamentos}`,
  );

  return linhas.join('\n');
}

/** Estrutura completa, para `--json`. */
export function json(resultado) {
  const contagem = contar(resultado.itens);
  return {
    pasta: resultado.pasta,
    backend: resultado.backend,
    contagem,
    inventario: {
      pares: resultado.inventario.pares.length,
      orfaos: resultado.inventario.orfaos,
      foraDoPadrao: resultado.inventario.foraDoPadrao,
      duplicados: resultado.inventario.duplicados,
      lacunas: resultado.inventario.lacunas,
    },
    metricas: resultado.metricas,
    itens: resultado.itens.map((item) => ({
      parcela: item.rotulo,
      numero: item.numero,
      status: item.veredito.status,
      codigo: item.veredito.codigo.situacao,
      valor: item.veredito.valor.situacao,
      tipo: item.veredito.tipo,
      requerLeituraVisual: item.veredito.requerLeituraVisual,
      boleto: {
        arquivo: item.boleto.nome,
        linha: item.leitura.boleto.codigos[0]?.linha ?? null,
        valorCentavos: item.leitura.boleto.codigos[0]?.campos.valorCentavos ?? null,
        vencimento: item.leitura.boleto.codigos[0]?.vencimentoEscolhido?.data
          ? item.leitura.boleto.codigos[0].vencimentoEscolhido.data.toISOString().slice(0, 10)
          : null,
        erro: item.leitura.boleto.erro ?? null,
      },
      comprovante: {
        arquivo: item.comprovante.nome,
        linha: item.leitura.comprovante.codigos[0]?.linha ?? null,
        valores: [...item.leitura.comprovante.valores.keys()].map((u) => u / 10000),
        erro: item.leitura.comprovante.erro ?? null,
      },
      detalhe: {
        codigo: item.veredito.codigo,
        valor: item.veredito.valor,
      },
    })),
  };
}

function campoCsv(valor) {
  const texto = String(valor ?? '');
  return /[",;\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

/** Uma linha por par, para `--csv`. */
export function csv(resultado) {
  const cabecalho = [
    'parcela',
    'status',
    'codigo',
    'valor',
    'tipo',
    'leitura_visual',
    'arquivo_boleto',
    'arquivo_comprovante',
    'linha_boleto',
    'linha_comprovante',
  ];
  const linhas = [cabecalho.join(';')];
  for (const item of resultado.itens) {
    linhas.push(
      [
        item.rotulo,
        item.veredito.status,
        item.veredito.codigo.situacao,
        item.veredito.valor.situacao,
        item.veredito.tipo,
        item.veredito.requerLeituraVisual ? 'sim' : 'nao',
        item.boleto.nome,
        item.comprovante.nome,
        item.leitura.boleto.codigos[0]?.linha ?? '',
        item.leitura.comprovante.codigos[0]?.linha ?? '',
      ]
        .map(campoCsv)
        .join(';'),
    );
  }
  return linhas.join('\n');
}
