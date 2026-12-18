/**
 * Boleto arithmetic: the "linha digitável" (47 digits, what humans read) and
 * the "código de barras" (44 digits, what the bank scans). No I/O, no state.
 *
 * Layout of the 47-digit linha (1-indexed, as printed on the boleto):
 *
 *   1-3    banco              237 = Bradesco
 *   4      moeda              9 = Real
 *   5-9    campo livre 1-5
 *   10     DV do campo 1      mod 10 over positions 1-9
 *   11-20  campo livre 6-15
 *   21     DV do campo 2      mod 10 over positions 11-20
 *   22-31  campo livre 16-25
 *   32     DV do campo 3      mod 10 over positions 22-31
 *   33     DV geral           mod 11 over the 43 other digits of the barcode
 *   34-37  fator de vencimento
 *   38-47  valor              em centavos
 *
 * Layout of the 44-digit código de barras:
 *
 *   1-3    banco
 *   4      moeda
 *   5      DV geral           mod 11 over the other 43 digits
 *   6-9    fator de vencimento
 *   10-19  valor              em centavos
 *   20-44  campo livre        25 digits (posições 5-9, 11-20, 22-31 da linha)
 */

/** Dias entre a epoch do fator de vencimento antigo (1997-10-07) e 1970-01-01. */
const DIAS_ATE_1997_10_07 = Math.round(Date.UTC(1997, 9, 7) / 86400000);

/** Fator de vencimento em que a FEBRABAN reiniciou a contagem (2025-02-22). */
const FATOR_REINICIO = 1000;

/** Tamanhos aceitos para um código: a linha digitável e o código de barras. */
export const TAMANHO_LINHA = 47;
export const TAMANHO_CODIGO = 44;

/** Valor máximo representável nos 10 dígitos de valor: R$ 99.999.999,99. */
export const VALOR_MAXIMO_CENTAVOS = 9999999999;

/** Remove tudo que não for dígito. */
export function apenasDigitos(texto) {
  return String(texto ?? '').replace(/\D+/g, '');
}

/**
 * Dígito verificador módulo 10 (usado nos três campos da linha digitável).
 * Peso 2,1,2,1... da direita para a esquerda; produto com dois dígitos é
 * somado dígito a dígito (equivalente a subtrair 9).
 */
export function dvMod10(digitos) {
  let soma = 0;
  let peso = 2;
  for (let i = digitos.length - 1; i >= 0; i--) {
    let produto = (digitos.charCodeAt(i) - 48) * peso;
    if (produto > 9) produto -= 9;
    soma += produto;
    peso = peso === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

/**
 * Dígito verificador módulo 11 (usado no DV geral do código de barras).
 * Peso 2..9 da direita para a esquerda; resto 0 ou 1 vira DV 1.
 */
export function dvMod11(digitos) {
  let soma = 0;
  let peso = 2;
  for (let i = digitos.length - 1; i >= 0; i--) {
    soma += (digitos.charCodeAt(i) - 48) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dv = 11 - resto;
  return dv >= 10 ? 1 : dv;
}

/** 47 dígitos → 44 dígitos. Devolve null se o tamanho não bater. */
export function linhaParaCodigo(linha) {
  if (linha.length !== TAMANHO_LINHA) return null;
  return (
    linha.slice(0, 4) +
    linha[32] +
    linha.slice(33, 47) +
    linha.slice(4, 9) +
    linha.slice(10, 20) +
    linha.slice(21, 31)
  );
}

/** 44 dígitos → 47 dígitos, recalculando os três DVs de campo. */
export function codigoParaLinha(codigo) {
  if (codigo.length !== TAMANHO_CODIGO) return null;
  const campo1 = codigo.slice(0, 4) + codigo.slice(19, 24);
  const campo2 = codigo.slice(24, 34);
  const campo3 = codigo.slice(34, 44);
  return (
    campo1 +
    dvMod10(campo1) +
    campo2 +
    dvMod10(campo2) +
    campo3 +
    dvMod10(campo3) +
    codigo[4] +
    codigo.slice(5, 19)
  );
}

/**
 * Confere os quatro DVs de uma linha digitável de 47 dígitos.
 * @returns {{ok: boolean, erros: string[]}}
 */
export function validarLinha(linha) {
  const erros = [];
  if (linha.length !== TAMANHO_LINHA) {
    return { ok: false, erros: ['tamanho'] };
  }
  const esperados = [
    { nome: 'campo1', valor: linha.slice(0, 9), dv: linha[9] },
    { nome: 'campo2', valor: linha.slice(10, 20), dv: linha[20] },
    { nome: 'campo3', valor: linha.slice(21, 31), dv: linha[31] },
  ];
  for (const campo of esperados) {
    if (String(dvMod10(campo.valor)) !== campo.dv) erros.push(campo.nome);
  }
  const codigo = linhaParaCodigo(linha);
  if (dvMod11(apenasDigitos(codigo.slice(0, 4) + codigo.slice(5))) !== Number(codigo[4])) {
    erros.push('geral');
  }
  return { ok: erros.length === 0, erros };
}

/** Confere o DV geral de um código de barras de 44 dígitos. */
export function validarCodigo(codigo) {
  if (codigo.length !== TAMANHO_CODIGO) {
    return { ok: false, erros: ['tamanho'] };
  }
  const erros = [];
  const esperado = dvMod11(codigo.slice(0, 4) + codigo.slice(5));
  if (esperado !== Number(codigo[4])) erros.push('geral');
  const linha = codigoParaLinha(codigo);
  for (const campo of [
    { nome: 'campo1', valor: linha.slice(0, 9), dv: linha[9] },
    { nome: 'campo2', valor: linha.slice(10, 20), dv: linha[20] },
    { nome: 'campo3', valor: linha.slice(21, 31), dv: linha[31] },
  ]) {
    if (String(dvMod10(campo.valor)) !== campo.dv) erros.push(campo.nome);
  }
  return { ok: erros.length === 0, erros };
}

/** Normaliza 44 ou 47 dígitos para o código de barras de 44. */
export function normalizarParaCodigo(digitos) {
  if (digitos.length === TAMANHO_CODIGO) return digitos;
  if (digitos.length === TAMANHO_LINHA) return linhaParaCodigo(digitos);
  return null;
}

/**
 * Separa o código de barras nos seus campos.
 * @returns {{banco: string, moeda: string, dv: string, fator: number,
 *            valorCentavos: number, livre: string}}
 */
export function decodificar(codigo) {
  return {
    banco: codigo.slice(0, 3),
    moeda: codigo[3],
    dv: codigo[4],
    fator: Number(codigo.slice(5, 9)),
    valorCentavos: Number(codigo.slice(9, 19)),
    livre: codigo.slice(19, 44),
  };
}

/** 2025-02-22 em dias desde a epoch — início do ciclo novo do fator. */
const DIAS_ATE_2025_02_22 = Math.round(Date.UTC(2025, 1, 22) / 86400000);

/**
 * Datas de vencimento possíveis para um fator de 4 dígitos.
 *
 * A FEBRABAN reiniciou o contador em 2025-02-22: um fator de 4 dígitos é
 * ambíguo, porque 9392 tanto pode ser 2023-06-25 (ciclo antigo) quanto uma
 * data futura distante (ciclo novo). O código de barras não carrega a data de
 * emissão, então as duas leituras ficam disponíveis e quem escolhe é
 * `escolherVencimento`. Informativo — a data nunca decide o veredito.
 *
 * @returns {Array<{ciclo: 'antigo'|'novo', data: Date}>}
 */
export function fatorParaData(fator) {
  if (!Number.isInteger(fator) || fator < 0 || fator > 9999) return [];
  const candidatos = [{ ciclo: 'antigo', data: new Date((DIAS_ATE_1997_10_07 + fator) * 86400000) }];
  if (fator >= FATOR_REINICIO) {
    candidatos.push({
      ciclo: 'novo',
      data: new Date((DIAS_ATE_2025_02_22 + fator - FATOR_REINICIO) * 86400000),
    });
  }
  return candidatos;
}

/**
 * Escolhe entre as leituras de `fatorParaData`. Quando o documento traz a data
 * de vencimento impressa, vale a leitura que cai perto dela (o código às vezes
 * aponta para o dia anterior por causa de feriado, daí a tolerância). Sem data
 * impressa, prefere o ciclo antigo, que é o que quase todo boleto em circulação
 * usa.
 *
 * @param {Array<{ciclo: string, data: Date}>} candidatos
 * @param {Date|null} vencimentoImpresso
 * @param {number} toleranciaDias
 */
export function escolherVencimento(candidatos, vencimentoImpresso = null, toleranciaDias = 5) {
  if (candidatos.length === 0) return null;
  if (vencimentoImpresso instanceof Date && !Number.isNaN(vencimentoImpresso.getTime())) {
    let melhor = null;
    let melhorDistancia = Infinity;
    for (const candidato of candidatos) {
      const distancia = Math.abs(candidato.data - vencimentoImpresso) / 86400000;
      if (distancia <= toleranciaDias && distancia < melhorDistancia) {
        melhor = candidato;
        melhorDistancia = distancia;
      }
    }
    if (melhor) return melhor;
  }
  return candidatos[0];
}

/** Formata centavos como "R$ 1.234,56". */
export function formatarValor(centavos) {
  const negativo = centavos < 0;
  const absoluto = Math.abs(centavos);
  const inteiros = Math.floor(absoluto / 100);
  const resto = String(absoluto % 100).padStart(2, '0');
  const comPontos = String(inteiros).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}R$ ${comPontos},${resto}`;
}

/** Converte "dd/mm/aaaa" (como sai do OCR e dos PDFs) em Date local. */
export function dataBrParaDate(texto) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(texto ?? '').trim());
  if (!m) return null;
  const data = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return Number.isNaN(data.getTime()) ? null : data;
}
