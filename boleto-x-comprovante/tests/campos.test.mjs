import assert from 'node:assert/strict';
import test from 'node:test';

import { linhaParaCodigo } from '../scripts/lib/boleto.mjs';
import {
  avaliarCodigoIsolado,
  classificarTipo,
  extrairCodigo,
  extrairValores,
  interpretar,
  temNumeroCorrompido,
  textoUtil,
} from '../scripts/lib/campos.mjs';
import {
  boletoBradesco,
  comprovanteBradesco,
  comprovanteItau,
  comprovanteSemCodigo,
  imprimirLinha,
  montarLinha,
} from './fixtures/sintetico.mjs';

test('acha a linha digitável pontuada e sem pontuação', () => {
  const linha = montarLinha({ valorCentavos: 123456 });
  for (const texto of [imprimirLinha(linha), imprimirLinha(linha, { pontuada: false })]) {
    const { codigos } = extrairCodigo(texto);
    assert.equal(codigos.length, 1);
    assert.equal(codigos[0].linha, linha);
  }
});

test('acha a linha quando agência e conta entram no meio', () => {
  const linha = montarLinha({ valorCentavos: 99754 });
  const texto = comprovanteItau(linha, { intercalado: true });
  const { codigos } = extrairCodigo(texto);
  assert.equal(codigos.length, 1);
  assert.equal(codigos[0].linha, linha);
});

test('acha a linha repetida duas vezes sem virar candidato duplicado', () => {
  const linha = montarLinha();
  const { codigos } = extrairCodigo(boletoBradesco(linha));
  assert.equal(codigos.length, 1);
});

test('código de 44 dígitos isolado também é reconhecido', () => {
  const linha = montarLinha({ valorCentavos: 424242 });
  const so44 = linhaParaCodigo(linha);
  const { codigos } = extrairCodigo(so44);
  assert.equal(codigos.length, 1);
  assert.equal(codigos[0].forma, 'codigo');
  assert.equal(codigos[0].linha, linha);
});

test('a linha de 47 tem prioridade sobre qualquer 44 que apareça por acaso', () => {
  const linha = montarLinha({ valorCentavos: 123456 });
  // O mesmo conteúdo em 44 dígitos fica junto da linha: só a linha vale.
  const { codigos } = extrairCodigo(`${imprimirLinha(linha)}\n${linhaParaCodigo(linha)}`);
  assert.equal(codigos.length, 1);
  assert.equal(codigos[0].linha, linha);
});

test('um dígito errado no meio do código não passa como válido', () => {
  const linha = montarLinha({ valorCentavos: 123456 });
  const quebrada = `${linha.slice(0, 20)}${(Number(linha[20]) + 1) % 10}${linha.slice(21)}`;

  // A linha quebrada não pode ser aceita como ela mesma...
  const { codigos } = extrairCodigo(imprimirLinha(quebrada));
  assert.ok(!codigos.some((c) => c.linha === quebrada));

  // ...e, num boleto inteiro, o valor impresso derruba qualquer janela que
  // tenha fechado os DVs por acaso.
  const leitura = interpretar(boletoBradesco(quebrada, { valor: 'R$ 1.234,56' }));
  assert.equal(leitura.codigos.length, 0);
});

test('texto sem código nenhum não inventa candidato', () => {
  const { codigos } = extrairCodigo(comprovanteSemCodigo({ valor: '1.234,56' }));
  assert.equal(codigos.length, 0);
});

test('valores monetários: vírgula, ponto de milhar, 4 casas e ponto do OCR', () => {
  const casos = new Map([
    ['R$ 1.234,56', 12345600],
    ['RS 1.234,56', 12345600],
    ['R$ 5.432,10', 54321000],
    ['1.234,5600', 12345600],
    ['654, 32', 6543200],
    ['R$ 0.25', 2500],
    ['R$ 24.69', 246900],
    ['Valor: 12,34', 123400],
  ]);
  for (const [texto, esperado] of casos) {
    const valores = extrairValores(texto);
    assert.ok(valores.has(esperado), `${texto} deveria dar ${esperado}, veio ${[...valores.keys()]}`);
  }
});

test('valores monetários: o que não é dinheiro fica de fora', () => {
  const valores = extrairValores(
    'CPF 000.000.000-00 CNPJ 00.000.000/0000-00 vencimento 25/06/2023 codigo 10000000012345',
  );
  assert.equal(valores.size, 0, `achou ${[...valores.keys()]}`);
});

test('4 casas decimais e 2 casas decimais dão o mesmo valor', () => {
  const quatro = extrairValores('1.234,5600');
  const duas = extrairValores('1.234,56');
  assert.deepEqual([...quatro.keys()], [...duas.keys()]);
});

test('tipo: agendamento ganha de pagamento quando os dois aparecem', () => {
  assert.equal(classificarTipo('Comprovante de Pagamento - agendamento realizado'), 'AGENDAMENTO');
  assert.equal(classificarTipo('comprovante de pagamento outros bancos\npagamento efetuado em'), 'PAGAMENTO');
  assert.equal(classificarTipo('Valor do Pagamento 654,32\nData do Pagamento 31/07/2023'), 'PAGAMENTO');
  assert.equal(classificarTipo('recibo de entrega de documentos'), 'DESCONHECIDO');
});

test('tipo: acento não atrapalha', () => {
  assert.equal(classificarTipo('PAGAMENTO AGENDADO PARA 26/12/2025'), 'AGENDAMENTO');
});

test('detecta números embaralhados pelo OCR', () => {
  assert.equal(
    temNumeroCorrompido('9999L112C3 SOC0100C,4V. 46C001234501\n272 5c.oc00E,g2s4'),
    true,
  );
  assert.equal(
    temNumeroCorrompido('Autenticação eletrônica\ne2a5994c-b3fb-4a6c-8e49-1f7d97f3f62c'),
    false,
  );
  assert.equal(temNumeroCorrompido(comprovanteSemCodigo()), false);
});

test('textoUtil exige letras e dígitos suficientes', () => {
  assert.equal(textoUtil(''), false);
  assert.equal(textoUtil('12345'), false);
  assert.equal(textoUtil(comprovanteSemCodigo()), true);
});

test('interpretar reúne código, valores, tipo e vencimento', () => {
  const linha = montarLinha({ fator: 9392, valorCentavos: 123456 });
  const leitura = interpretar(boletoBradesco(linha, { valor: 'R$ 1.234,56', vencimento: '25/06/2023' }));
  assert.equal(leitura.codigos.length, 1);
  // O texto do boleto não traz marcador de pagamento; quem define o tipo é o
  // comprovante.
  assert.equal(leitura.tipo, 'DESCONHECIDO');
  assert.equal(leitura.vencimentoImpresso, '25/06/2023');
  assert.ok(leitura.valores.has(12345600));
  assert.equal(leitura.codigos[0].vencimentoEscolhido.ciclo, 'antigo');
});

test('avaliarCodigoIsolado julga a transcrição como ela veio', () => {
  const linha = montarLinha();
  const bom = avaliarCodigoIsolado(linha);
  assert.equal(bom.codigos.length, 1);
  assert.equal(bom.codigos[0].linha, linha);

  const ruim = avaliarCodigoIsolado(`${linha.slice(0, 20)}${(Number(linha[20]) + 1) % 10}${linha.slice(21)}`);
  assert.equal(ruim.codigos.length, 0);
  assert.equal(ruim.motivo, 'DV_INVALIDO');

  assert.equal(avaliarCodigoIsolado('123').motivo, 'TAMANHO_INESPERADO');
});

test('comprovante Bradesco sintético casa com o boleto sintético', () => {
  const linha = montarLinha({ fator: 1000, valorCentavos: 123456 });
  const doBoleto = interpretar(boletoBradesco(linha, { valor: 'R$ 1.234,56' }));
  const doComprovante = interpretar(comprovanteBradesco(linha, { valor: '1.234,56' }));
  assert.equal(doBoleto.codigos[0].codigo, doComprovante.codigos[0].codigo);
  assert.ok(doComprovante.valores.has(12345600));
});
