/**
 * Fixtures sintéticas. Nenhum dado real: o banco é sempre 999 e os nomes são
 * inventados. Serve para exercitar as regras sem carregar comprovante de
 * ninguém para dentro do repositório.
 */

import { codigoParaLinha, dvMod11 } from '../../scripts/lib/boleto.mjs';

export const BANCO_FICTICIO = '999';

/** Monta um código de barras de 44 dígitos com o DV geral correto. */
export function montarCodigo({
  banco = BANCO_FICTICIO,
  moeda = '9',
  fator = 1000,
  valorCentavos = 12345,
  livre = '1234567890123456789012345',
} = {}) {
  const corpo =
    banco +
    moeda +
    String(fator).padStart(4, '0') +
    String(valorCentavos).padStart(10, '0') +
    livre.slice(0, 25).padEnd(25, '0');
  const semDv = corpo.slice(0, 4) + corpo.slice(4);
  return corpo.slice(0, 4) + dvMod11(semDv) + corpo.slice(4);
}

/** Monta a linha digitável (47) correspondente, com os DVs de campo certos. */
export function montarLinha(opcoes = {}) {
  return codigoParaLinha(montarCodigo(opcoes));
}

/** Quebra a linha em grupos como os bancos imprimem, para testar a tolerância. */
export function imprimirLinha(linha, { pontuada = true } = {}) {
  if (!pontuada) {
    return [linha.slice(0, 10), linha.slice(10, 21), linha.slice(21, 32), linha.slice(32, 33), linha.slice(33)].join(' ');
  }
  const grupo = (texto) => `${texto.slice(0, 5)}.${texto.slice(5)}`;
  return [
    `${linha.slice(0, 3)}-${linha[9]} ${grupo(linha.slice(0, 10))}`,
    grupo(linha.slice(10, 21)),
    grupo(linha.slice(21, 32)),
    linha[32],
    linha.slice(33),
  ].join(' ');
}

/** Layout "Bradesco": linha pontuada e valores sem a marca R$. */
export function comprovanteBradesco(linha, { valor = '1.234,56', extras = [] } = {}) {
  return [
    'Comprovante de Pagamento',
    'Data: 31/07/2023',
    'Nome Pagador: FULANO DE TAL',
    'CPF/CNPJ Pagador: 000.000.000-00',
    'Data de Vencimento: 01/08/2023',
    `Valor: ${valor}          Multa: 0,00`,
    'Desconto: 0,00           Juros: 0,00',
    `Abatimento: 0,00        Valor do Pagamento: ${valor}`,
    'Data do Pagamento: 31/07/2023   Hora: 11:20:55',
    'Debitado da: Conta-Corrente',
    ...extras,
    imprimirLinha(linha),
    'Banco Fictício S.A.',
  ].join('\n');
}

/** Layout "Itaú app": grupos soltos, rótulos espalhados. */
export function comprovanteItau(linha, { valor = '1.234,56', intercalado = false } = {}) {
  const grupos = imprimirLinha(linha, { pontuada: false }).split(' ');
  const meio = intercalado
    ? ['instituição emissora', 'BCO FICTICIO S.A.', 'agência', '0001', 'conta corrente', '12345-6']
    : [];
  return [
    'comprovante de pagamento',
    'outros bancos',
    'código de barras',
    ...grupos.slice(0, 4),
    ...meio,
    ...grupos.slice(4),
    'valor do documento',
    `R$ ${valor}`,
    'desconto (-)',
    'R$ 0,00',
    'juros/ mora (+)',
    'R$ 0,00',
    'multa (+)',
    'R$ 0,00',
    'pagamento efetuado em 15/06/2023 às 10:51:25 via CELULAR MOBILE',
  ].join('\n');
}

/** Layout "XP app": comprovante completo, sem código de barras nenhum. */
export function comprovanteSemCodigo({ valor = '1.234,56' } = {}) {
  return [
    'Pagamento',
    `R$ ${valor}`,
    'a 25/02/2026 às 21:58',
    'Realizado',
    'Detalhes do pagamento',
    'Valor pago',
    `R$ ${valor}`,
    'Data do pagamento',
    '25/02/2026 às 21:58',
    'Instituição emissora',
    '33264668 - BCO FICTICIO S.A.',
    'Nome beneficiário',
    'EMPRESA FICTICIA LTDA',
    'CPF/CNPJ',
    '00.000.000/0000-00',
    'Valor do documento',
    `R$ ${valor}`,
    'Desconto',
    'R$ 0,00',
    'Juros/mora',
    'R$ 0,00',
    'Multa',
    'R$ 0,00',
    'Autenticação eletrônica',
    '00000000-0000-0000-0000-000000000000',
  ].join('\n');
}

/** Layout "boleto Bradesco": a linha aparece duas vezes, uma em cada canhoto. */
export function boletoBradesco(linha, { valor = 'R$ 1.234,56', vencimento = '25/06/2023' } = {}) {
  const impressa = imprimirLinha(linha);
  return [
    'RECIBO DO SACADO',
    'Bradesco',
    impressa,
    'Beneficiário',
    'EMPRESA FICTICIA',
    'Data de Vencimento       Valor Documento',
    `${vencimento}              ${valor}`,
    'Pagador',
    'FULANO DE TAL, CPF: 000.000.000-00',
    'Instruções',
    'JUROS/MORA AO DIA: R$ 0,25 APOS 25/06/2023',
    'COBRAR MULTA DE: R$ 24,69 APOS 25/06/2023',
    'Parcela 1 de 180 (VENDA)',
    'Corte na linha abaixo',
    impressa,
    'Local de pagamento',
    'Pagável preferencialmente na Rede Bradesco',
    'FICHA DE COMPENSAÇÃO',
  ].join('\n');
}
