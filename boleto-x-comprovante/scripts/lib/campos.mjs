/**
 * Extração tolerante de campos a partir do texto (camada de texto do PDF ou
 * OCR). Nada aqui confia em rótulos: os layouts de comprovante mudam de banco
 * para banco e o OCR embaralha a ordem rótulo/valor, então tudo é encontrado
 * por forma, não por posição.
 */

import {
  TAMANHO_CODIGO,
  TAMANHO_LINHA,
  VALOR_MAXIMO_CENTAVOS,
  codigoParaLinha,
  dataBrParaDate,
  decodificar,
  escolherVencimento,
  fatorParaData,
  linhaParaCodigo,
  validarCodigo,
  validarLinha,
} from './boleto.mjs';

/**
 * Quantos dígitos podem aparecer entre a cabeça e a cauda do código sem que o
 * candidato seja descartado. O app do Itaú intercala "agência 0001 / conta
 * 12345-6" no meio da linha digitável; isso dá 11 ou 12 dígitos.
 */
export const MAX_PULO = 12;

/** Tamanho da cauda (fator de vencimento + valor) em qualquer das duas formas. */
const TAMANHO_CAUDA = 14;

/**
 * Quanto do documento o código pode ocupar, em caracteres do texto original.
 *
 * Um código impresso fica numa região compacta — a linha digitável inteira
 * cabe em umas duas linhas, mesmo quando o app do Itaú enfia agência e conta no
 * meio. Sem esse limite, qualquer sequência de números espalhados pela página
 * (CPF, datas, valores) vira candidato, e alguns fecham os quatro DVs por
 * acaso.
 */
const LIMITE_EXTENSAO = 160;

/** Moedas aceitas no campo 4 do código de barras (6, 7, 8 e 9 = Real). */
const MOEDAS = '6789';

/** Acima disto o texto é longo o bastante para a ausência de código significar algo. */
const MINIMO_TEXTO_UTIL = 40;

/** Tira acentos para comparar palavras-chave sem depender de OCR perfeito. */
export function semAcentos(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** Todas as sequências de dígitos do texto, com a posição de cada uma. */
export function runsDeDigitos(texto) {
  const runs = [];
  const re = /\d+/g;
  let m;
  while ((m = re.exec(texto)) !== null) runs.push({ texto: m[0], inicio: m.index });
  return runs;
}

function estruturaPlausivel(codigo) {
  if (!new RegExp(`^[0-9]{${TAMANHO_CODIGO}}$`).test(codigo)) return false;
  const campos = decodificar(codigo);
  if (!MOEDAS.includes(campos.moeda)) return false;
  if (!(campos.valorCentavos > 0 && campos.valorCentavos <= VALOR_MAXIMO_CENTAVOS)) return false;
  return true;
}

/**
 * Procura códigos no texto.
 *
 * A cabeça do código tem 33 dígitos (linha de 47) ou 30 (código de 44) e a
 * cauda tem sempre 14. Os dois pedaços são contíguos no fluxo de dígitos, mas
 * entre eles pode haver até `MAX_PULO` dígitos estranhos — desde que formem
 * runs inteiros, que é como a intercalação de agência/conta aparece.
 *
 * Só vale o candidato com os quatro dígitos verificadores corretos. Quem passa
 * na forma mas falha no DV entra em `quase`: é a assinatura de um erro de OCR
 * num código que existe de verdade.
 *
 * A busca pela linha de 47 vem primeiro e, se achar alguma, o código de 44 nem
 * é procurado. Quatro DVs de 44 dígitos são fáceis de fechar por acaso num
 * documento cheio de números (CPF, datas, nosso número) — restringir a busca à
 * forma que os bancos realmente imprimem evita esse falso positivo.
 *
 * @returns {{codigos: Array<{codigo: string, forma: 'linha'|'codigo', linha: string,
 *            campos: object, vencimentos: Array}>, quase: Array<{linha: string, erros: string[]}>}}
 */
export function extrairCodigo(texto) {
  const runs = runsDeDigitos(texto);
  const flat = runs.map((r) => r.texto).join('');

  const fronteiras = [0];
  // Posição de cada dígito do fluxo achatado dentro do texto original, para
  // medir a extensão real do candidato.
  const posicoes = [];
  {
    let pos = 0;
    for (const run of runs) {
      for (let i = 0; i < run.texto.length; i++) posicoes.push(run.inicio + i);
      pos += run.texto.length;
      fronteiras.push(pos);
    }
  }

  const extensao = (inicio, fim) => posicoes[fim - 1] - posicoes[inicio];

  const procurar = (tamanho, { semPulo = false } = {}) => {
    const codigos = new Map();
    const quase = new Map();
    const tamanhoCabeca = tamanho - TAMANHO_CAUDA;
    const ehLinha = tamanho === TAMANHO_LINHA;
    const puloMaximo = semPulo ? 0 : MAX_PULO;

    for (const inicio of fronteiras) {
      const base = inicio + tamanhoCabeca;
      if (base + TAMANHO_CAUDA > flat.length) break;
      const cabeca = flat.slice(inicio, base);

      // O corte natural é logo depois da cabeça. Os pulos só entram quando o
      // documento intercala outra coisa ali (agência e conta, no app do Itaú),
      // e aí o corte tem que cair no começo de um run.
      const cortes = [base];
      if (puloMaximo > 0) {
        for (const fronteira of fronteiras) {
          if (fronteira <= base) continue;
          if (fronteira > base + puloMaximo) break;
          cortes.push(fronteira);
        }
      }

      for (const corte of cortes) {
        const fim = corte + TAMANHO_CAUDA;
        if (fim > flat.length) continue;
        if (extensao(inicio, fim) > LIMITE_EXTENSAO) continue;

        const bruto = cabeca + flat.slice(corte, fim);
        const codigo = ehLinha ? linhaParaCodigo(bruto) : bruto;
        if (!codigo) continue;
        if (!estruturaPlausivel(codigo)) continue;

        const veredito = ehLinha ? validarLinha(bruto) : validarCodigo(bruto);
        if (veredito.ok) {
          if (!codigos.has(codigo)) {
            codigos.set(codigo, {
              codigo,
              forma: ehLinha ? 'linha' : 'codigo',
              linha: ehLinha ? bruto : codigoParaLinha(codigo),
              campos: decodificar(codigo),
              extensao: extensao(inicio, fim),
            });
          }
        } else if (corte === base && !codigos.has(codigo) && !quase.has(codigo)) {
          quase.set(codigo, {
            linha: ehLinha ? bruto : codigoParaLinha(codigo),
            erros: veredito.erros,
            extensao: extensao(inicio, fim),
          });
        }
      }
    }
    return { codigos: [...codigos.values()], quase: [...quase.values()] };
  };

  const linha = procurar(TAMANHO_LINHA);
  if (linha.codigos.length > 0) return linha;
  return procurar(TAMANHO_CODIGO, { semPulo: true });
}

/**
 * Avalia um código que já veio isolado — uma transcrição manual do comprovante.
 * Sem buscar no texto: os dígitos que o humano leu são os que valem, e se os
 * DVs não fecharem é a transcrição que está errada, não a leitura do script.
 *
 * @returns {{codigos: Array, quase: Array}}
 */
export function avaliarCodigoIsolado(digitos) {
  const ehLinha = digitos.length === TAMANHO_LINHA;
  if (!ehLinha && digitos.length !== TAMANHO_CODIGO) {
    return { codigos: [], quase: [], motivo: 'TAMANHO_INESPERADO' };
  }
  const codigo = ehLinha ? linhaParaCodigo(digitos) : digitos;
  const veredito = ehLinha ? validarLinha(digitos) : validarCodigo(digitos);
  if (!veredito.ok) {
    return { codigos: [], quase: [{ linha: digitos, erros: veredito.erros }], motivo: 'DV_INVALIDO' };
  }
  return {
    codigos: [
      {
        codigo,
        forma: ehLinha ? 'linha' : 'codigo',
        linha: ehLinha ? digitos : codigoParaLinha(codigo),
        campos: decodificar(codigo),
      },
    ],
    quase: [],
    motivo: null,
  };
}

/** Converte "1.093" + "17" em 10931700 (unidades de 10⁻⁴ de real). */
function paraUnidades10e4(inteiro, decimal) {
  const limpo = String(inteiro).replace(/\./g, '');
  if (limpo.length > 8) return null; // acima de R$ 99.999.999: não é dinheiro
  const dec = String(decimal ?? '').padEnd(4, '0').slice(0, 4);
  return Number(limpo) * 10000 + Number(dec);
}

// Valor com marca de moeda explícita: "R$ 1.234,56", "RS 12,34", "R$ 5.432".
// O separador decimal pode vir como ponto quando o OCR troca a vírgula.
const RE_MARCADA = /(?:\bR\s*\$\s*|\bRS\s*)(\d{1,3}(?:\.\d{3})+|\d+)(?:\s*[,.]\s*(\d{1,4}))?/gi;
// Valor sem marca, mas com vírgula decimal: "654, 32", "1.234,5600".
const RE_VIRGULA = /(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+)\s*,\s*(\d{2,4})(?!\d)/g;
// Vírgula lida como ponto pelo OCR: "654.32", "0.25". O ponto só conta como
// decimal com 1 ou 2 casas, o que exclui separador de milhar ("1.093") e
// qualquer coisa com 3 dígitos depois do ponto ("99991.23459").
const RE_PONTO = /(?<![\d.,])(\d+)\s*\.\s*(\d{1,2})(?!\d)/g;

/**
 * Todos os valores monetários do texto, em unidades de 10⁻⁴ de real (para
 * comparar "1.234,5600" com "1.234,56" sem perder precisão).
 *
 * @returns {Map<number, {unidades: number, exemplos: string[], ocorrencias: number}>}
 */
export function extrairValores(texto) {
  const encontrados = new Map();

  const registrar = (unidades, bruto) => {
    if (unidades === null || !Number.isFinite(unidades)) return;
    if (unidades > VALOR_MAXIMO_CENTAVOS * 100) return;
    const atual = encontrados.get(unidades);
    if (atual) {
      atual.ocorrencias += 1;
      if (!atual.exemplos.includes(bruto) && atual.exemplos.length < 4) atual.exemplos.push(bruto);
    } else {
      encontrados.set(unidades, { unidades, exemplos: [bruto], ocorrencias: 1 });
    }
  };

  for (const re of [RE_MARCADA, RE_VIRGULA, RE_PONTO]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(texto)) !== null) {
      registrar(paraUnidades10e4(m[1], m[2]), m[0].trim());
    }
  }

  return encontrados;
}

/** Data de vencimento impressa, quando houver — só para desambiguar o fator. */
export function extrairVencimentoImpresso(texto) {
  const limpo = semAcentos(texto);
  const re = /vencimento[^0-9]{0,40}(\d{2})\/(\d{2})\/(\d{4})/i;
  const m = re.exec(limpo);
  if (m) return `${m[1]}/${m[2]}/${m[3]}`;
  return null;
}

const MARCADORES_AGENDAMENTO = [
  /agendad/i,
  /agendamento/i,
  /programad[oa]\s+para/i,
  /sera\s+pago\s+em/i,
  /pagamento\s+futuro/i,
];

const MARCADORES_PAGAMENTO = [
  /pagamento\s+(efetuado|realizado)/i,
  /pago\s+em/i,
  /efetuado\s+em/i,
  /realizado\s+em/i,
  /valor\s+do\s+pagamento/i,
  /data\s+do\s+pagamento/i,
  /comprovante\s+de\s+pagamento/i,
];

/**
 * AGENDAMENTO, PAGAMENTO ou DESCONHECIDO. Agendamento tem prioridade: um
 * comprovante de agendamento também se chama "comprovante de pagamento".
 */
export function classificarTipo(texto) {
  const limpo = semAcentos(texto);
  for (const re of MARCADORES_AGENDAMENTO) {
    if (re.test(limpo)) return 'AGENDAMENTO';
  }
  for (const re of MARCADORES_PAGAMENTO) {
    if (re.test(limpo)) return 'PAGAMENTO';
  }
  return 'DESCONHECIDO';
}

/** O texto tem conteúdo suficiente para a ausência de código significar algo? */
export function textoUtil(texto) {
  const limpo = String(texto ?? '').trim();
  if (limpo.length < MINIMO_TEXTO_UTIL) return false;
  return /\d/.test(limpo) && /[A-Za-zÀ-ÿ]/.test(limpo);
}

/** Quantos "números" o OCR embaralhou antes de valer a pena desistir. */
const MINIMO_NUMEROS_CORROMPIDOS = 2;

/**
 * Detecta a assinatura de um OCR que perdeu os números: um token comprido,
 * quase todo dígitos, mas com letras no meio ("9999L112C3", "46C001234501").
 * É assim que uma linha digitável ilegível aparece.
 *
 * Um texto limpo não tem isso: números saem só com dígitos e separadores, e
 * identificadores alfanuméricos de verdade (uma autenticação hexadecimal, por
 * exemplo) não chegam perto de 70% de dígitos.
 */
export function temNumeroCorrompido(texto) {
  let achados = 0;
  for (const token of String(texto ?? '').split(/\s+/) ?? []) {
    if (token.length < 8) continue;
    const digitos = (token.match(/\d/g) ?? []).length;
    if (digitos / token.length < 0.7) continue;
    if (!/[A-Za-zÀ-ÿ]/.test(token)) continue;
    achados += 1;
    if (achados >= MINIMO_NUMEROS_CORROMPIDOS) return true;
  }
  return false;
}

/**
 * Descarta candidatos cujo valor decodificado não é nenhum dos valores
 * impressos no documento.
 *
 * O dígito verificador geral sozinho é fraco: trocar só a cauda do código (os
 * 14 dígitos de vencimento e valor) deixa os três DVs de campo intactos e
 * sobra 1 chance em 11 de o DV geral fechar por acaso. Como todo documento
 * imprime o valor que está no código, exigir essa coincidência elimina quase
 * todo falso positivo de OCR.
 *
 * Sem nenhum valor legível no texto não há como julgar, então os candidatos
 * passam como estão.
 */
function filtrarPorValor(codigos, valores) {
  if (codigos.length === 0 || valores.size === 0) {
    return { aceitos: codigos, descartados: [] };
  }
  const aceitos = [];
  const descartados = [];
  for (const codigo of codigos) {
    if (valores.has(codigo.campos.valorCentavos * 100)) aceitos.push(codigo);
    else descartados.push(codigo);
  }
  return { aceitos, descartados };
}

/**
 * Tudo que dá para tirar de um texto (boleto ou comprovante) sem saber de que
 * lado ele está. É a entrada de `decisao.decidir()`.
 */
export function interpretar(texto) {
  const bruto = String(texto ?? '');
  const valores = extrairValores(bruto);
  const { codigos: candidatos, quase } = extrairCodigo(bruto);
  const { aceitos: codigos, descartados } = filtrarPorValor(candidatos, valores);
  const vencimentoImpresso = extrairVencimentoImpresso(bruto);

  for (const codigo of codigos) {
    const candidatos = fatorParaData(codigo.campos.fator);
    codigo.vencimentos = candidatos;
    codigo.vencimentoEscolhido = escolherVencimento(
      candidatos,
      vencimentoImpresso ? dataBrParaDate(vencimentoImpresso) : null,
    );
  }

  return {
    texto: bruto,
    codigos,
    descartados,
    quase,
    valores,
    tipo: classificarTipo(bruto),
    vencimentoImpresso,
    util: textoUtil(bruto),
    numerosCorrompidos: temNumeroCorrompido(bruto),
  };
}
