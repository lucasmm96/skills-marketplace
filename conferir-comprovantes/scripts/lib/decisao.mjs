/**
 * A decisão do par boleto × comprovante. Função pura: recebe leituras já
 * extraídas e devolve o veredito. Sem I/O, sem relógio, sem aleatoriedade — a
 * mesma entrada dá sempre a mesma saída.
 *
 * Regra de ouro: nunca devolve OK na dúvida. Quem lê o OCR é o script; o Claude
 * só entra nos casos que o script marca como PENDENTE.
 */

/** Situações do eixo CÓDIGO. */
export const CODIGO = {
  OK: 'OK',
  DIVERGENTE: 'DIVERGENTE',
  SUSPEITO: 'SUSPEITO',
  ILEGIVEL: 'ILEGIVEL',
  SEM_CODIGO: 'SEM_CODIGO',
  BOLETO_INVALIDO: 'BOLETO_INVALIDO',
};

/** Situações do eixo VALOR. */
export const VALOR = {
  OK: 'OK',
  AVISO: 'AVISO',
  DIVERGENTE: 'DIVERGENTE',
  NAO_VERIFICADO: 'NAO_VERIFICADO',
};

/** Status final do par. */
export const STATUS = {
  OK: 'OK',
  ATENCAO: 'ATENCAO',
  PENDENTE: 'PENDENTE',
  DIVERGENTE: 'DIVERGENTE',
};

/** Ordem de gravidade para combinar eixos: maior ganha. */
const GRAVIDADE = {
  [STATUS.OK]: 0,
  [STATUS.ATENCAO]: 1,
  [STATUS.PENDENTE]: 2,
  [STATUS.DIVERGENTE]: 3,
};

function pior(a, b) {
  return GRAVIDADE[a] >= GRAVIDADE[b] ? a : b;
}

/** Situação do código do boleto: sem código válido o par inteiro fica pendente. */
function avaliarCodigoBoleto(boleto) {
  if (boleto.erro) {
    return { situacao: CODIGO.BOLETO_INVALIDO, motivo: 'ERRO_LEITURA_BOLETO', detalhe: boleto.erro };
  }
  if (boleto.codigos.length === 0) {
    return { situacao: CODIGO.BOLETO_INVALIDO, motivo: 'SEM_CODIGO_NO_BOLETO' };
  }
  if (boleto.codigos.length > 1) {
    return { situacao: CODIGO.BOLETO_INVALIDO, motivo: 'BOLETO_AMBIGUO' };
  }
  return { situacao: CODIGO.OK, motivo: 'BOLETO_OK' };
}

function avaliarCodigoComprovante(comprovante, codigoBoleto) {
  if (comprovante.erro) {
    return { situacao: CODIGO.ILEGIVEL, motivo: 'ERRO_LEITURA_COMPROVANTE', detalhe: comprovante.erro };
  }
  if (comprovante.codigos.length > 1) {
    return { situacao: CODIGO.SUSPEITO, motivo: 'COMPROVANTE_AMBIGUO' };
  }
  if (comprovante.codigos.length === 1) {
    const encontrado = comprovante.codigos[0];
    // Sem código no boleto não existe comparação possível: dizer DIVERGENTE
    // aqui seria acusar o comprovante por um problema do boleto.
    if (!codigoBoleto) {
      return {
        situacao: CODIGO.SUSPEITO,
        motivo: 'BOLETO_SEM_CODIGO_PARA_COMPARAR',
        codigo: encontrado.codigo,
      };
    }
    if (encontrado.codigo === codigoBoleto.codigo) {
      return { situacao: CODIGO.OK, motivo: 'CODIGO_IGUAL', codigo: encontrado.codigo };
    }
    return {
      situacao: CODIGO.DIVERGENTE,
      motivo: 'CODIGO_DIFERENTE',
      codigo: encontrado.codigo,
    };
  }
  if (!comprovante.util) {
    return { situacao: CODIGO.ILEGIVEL, motivo: 'TEXTO_INSUFICIENTE' };
  }
  // Todo comprovante imprime o valor que pagou. Se o texto tem tamanho de
  // comprovante mas nenhum valor legível saiu dele, a leitura inteira não
  // presta — mesmo que algumas palavras tenham saído certas.
  if (comprovante.valores.size === 0) {
    return {
      situacao: CODIGO.ILEGIVEL,
      motivo: 'LEITURA_SEM_VALOR',
      detalhe: 'nenhum valor monetário legível no texto; a imagem precisa de leitura visual',
    };
  }
  // Números embaralhados e nenhum código: o documento provavelmente tem código,
  // mas o OCR não deu conta — é caso de leitura visual, não de "não tem código".
  if (comprovante.numerosCorrompidos) {
    return {
      situacao: CODIGO.ILEGIVEL,
      motivo: 'DIGITOS_CORROMPIDOS',
      detalhe: 'o OCR embaralhou os números; a imagem precisa de leitura visual',
    };
  }
  if (comprovante.descartados?.length > 0) {
    return {
      situacao: CODIGO.SUSPEITO,
      motivo: 'VALOR_DO_CODIGO_NAO_CONFERE',
      detalhe: 'o valor dentro do código não é nenhum dos valores impressos — leitura provavelmente corrompida',
    };
  }
  if (comprovante.quase.length > 0) {
    return {
      situacao: CODIGO.SUSPEITO,
      motivo: 'DV_INVALIDO',
      detalhe: `DV inválido em ${comprovante.quase[0].erros.join(', ')}`,
    };
  }
  return { situacao: CODIGO.SEM_CODIGO, motivo: 'SEM_CODIGO_NO_COMPROVANTE' };
}

/**
 * Compara o valor do boleto com todos os valores do comprovante.
 *
 * O valor do boleto sai do próprio código de barras, então não depende de OCR.
 * Um comprovante pode legitimamente trazer juros, multa ou desconto: isso é
 * AVISO (com a lista), não divergência. Divergência é o valor do boleto não
 * aparecer em lugar nenhum.
 */
function avaliarValor(comprovante, codigoBoleto) {
  if (!codigoBoleto) {
    return { situacao: VALOR.NAO_VERIFICADO, motivo: 'SEM_VALOR_NO_BOLETO' };
  }
  const valorBoleto = codigoBoleto.campos.valorCentavos * 100; // centavos → 10⁻⁴
  if (comprovante.valores.size === 0) {
    return { situacao: VALOR.NAO_VERIFICADO, motivo: 'SEM_VALOR_NO_COMPROVANTE' };
  }
  if (!comprovante.valores.has(valorBoleto)) {
    return {
      situacao: VALOR.DIVERGENTE,
      motivo: 'VALOR_DO_BOLETO_AUSENTE',
      valorBoleto,
      valoresEncontrados: [...comprovante.valores.keys()],
    };
  }
  const extras = [...comprovante.valores.values()].filter((v) => v.unidades !== valorBoleto && v.unidades !== 0);
  if (extras.length === 0) {
    return { situacao: VALOR.OK, motivo: 'VALOR_CONFERE', valorBoleto };
  }
  return {
    situacao: VALOR.AVISO,
    motivo: 'VALORES_EXTRAS',
    valorBoleto,
    extras: extras.map((v) => ({ unidades: v.unidades, exemplos: v.exemplos })),
  };
}

/**
 * @param {{boleto: object, comprovante: object}} leituras
 *   `boleto` e `comprovante` são o retorno de `campos.interpretar()`, mais um
 *   campo `erro` opcional vindo do backend.
 * @returns {{status: string, codigo: object, valor: object, tipo: string,
 *            requerLeituraVisual: boolean, vencimento: object|null, resumo: string}}
 */
export function decidir({ boleto, comprovante }) {
  const situacaoBoleto = avaliarCodigoBoleto(boleto);
  const codigoBoleto = situacaoBoleto.situacao === CODIGO.OK ? boleto.codigos[0] : null;

  const codigo = avaliarCodigoComprovante(comprovante, codigoBoleto);
  const valor = avaliarValor(comprovante, codigoBoleto);
  const tipo = comprovante.erro ? 'DESCONHECIDO' : comprovante.tipo;

  let status = STATUS.OK;
  if (situacaoBoleto.situacao !== CODIGO.OK) status = pior(status, STATUS.PENDENTE);
  if (codigo.situacao === CODIGO.DIVERGENTE) status = pior(status, STATUS.DIVERGENTE);
  else if (codigo.situacao !== CODIGO.OK) status = pior(status, STATUS.PENDENTE);

  if (valor.situacao === VALOR.DIVERGENTE) status = pior(status, STATUS.DIVERGENTE);
  else if (valor.situacao === VALOR.NAO_VERIFICADO) status = pior(status, STATUS.PENDENTE);
  else if (valor.situacao === VALOR.AVISO) status = pior(status, STATUS.ATENCAO);

  if (tipo === 'AGENDAMENTO' || tipo === 'DESCONHECIDO') status = pior(status, STATUS.ATENCAO);

  const requerLeituraVisual =
    codigo.situacao === CODIGO.ILEGIVEL || codigo.situacao === CODIGO.SUSPEITO;

  return {
    status,
    codigo: { ...codigo, boleto: situacaoBoleto },
    valor,
    tipo,
    requerLeituraVisual,
    vencimento: codigoBoleto ? codigoBoleto.vencimentoEscolhido ?? null : null,
    resumo: descreverResumo(status, codigo, valor, tipo),
  };
}

function descreverResumo(status, codigo, valor, tipo) {
  if (status === STATUS.OK) return 'código e valor conferem';
  const partes = [];
  if (codigo.situacao !== CODIGO.OK) partes.push(`código ${codigo.situacao}`);
  if (valor.situacao !== VALOR.OK && valor.situacao !== VALOR.NAO_VERIFICADO) {
    partes.push(`valor ${valor.situacao}`);
  }
  if (tipo !== 'PAGAMENTO') partes.push(tipo.toLowerCase());
  return partes.join(' · ') || 'ok';
}
