import assert from 'node:assert/strict';
import test from 'node:test';

import { interpretar } from '../scripts/lib/campos.mjs';
import { CODIGO, STATUS, VALOR, decidir } from '../scripts/lib/decisao.mjs';
import {
  boletoBradesco,
  comprovanteBradesco,
  comprovanteItau,
  comprovanteSemCodigo,
  montarLinha,
} from './fixtures/sintetico.mjs';

const LINHA = montarLinha({ fator: 1000, valorCentavos: 123456 });
const OUTRA = montarLinha({ fator: 1000, valorCentavos: 123456, livre: '9999999999999999999999999' });

function par(textoBoleto, textoComprovante) {
  return decidir({ boleto: interpretar(textoBoleto), comprovante: interpretar(textoComprovante) });
}

const boleto = () => boletoBradesco(LINHA, { valor: 'R$ 1.234,56' });

test('par que casa dá OK', () => {
  const veredito = par(boleto(), comprovanteBradesco(LINHA, { valor: '1.234,56' }));
  assert.equal(veredito.status, STATUS.OK);
  assert.equal(veredito.codigo.situacao, CODIGO.OK);
  assert.equal(veredito.valor.situacao, VALOR.OK);
  assert.equal(veredito.tipo, 'PAGAMENTO');
  assert.equal(veredito.requerLeituraVisual, false);
});

test('códigos diferentes com os dois DV válidos dão DIVERGENTE', () => {
  const veredito = par(boleto(), comprovanteBradesco(OUTRA, { valor: '1.234,56' }));
  assert.equal(veredito.status, STATUS.DIVERGENTE);
  assert.equal(veredito.codigo.situacao, CODIGO.DIVERGENTE);
});

test('código válido mas com valor de outro boleto também é DIVERGENTE', () => {
  const veredito = par(boleto(), comprovanteBradesco(OUTRA, { valor: '1.234,56' }));
  assert.equal(veredito.status, STATUS.DIVERGENTE);
});

test('boleto sem código válido deixa o par PENDENTE, não DIVERGENTE', () => {
  const veredito = par('recibo sem nada legível\n0000', comprovanteBradesco(LINHA, { valor: '1.234,56' }));
  assert.equal(veredito.status, STATUS.PENDENTE);
  assert.equal(veredito.codigo.boleto.situacao, CODIGO.BOLETO_INVALIDO);
  assert.equal(veredito.codigo.situacao, CODIGO.SUSPEITO);
  assert.equal(veredito.valor.situacao, VALOR.NAO_VERIFICADO);
});

test('comprovante sem código de barras fica SEM_CODIGO e não pede leitura visual', () => {
  const veredito = par(boleto(), comprovanteSemCodigo({ valor: '1.234,56' }));
  assert.equal(veredito.codigo.situacao, CODIGO.SEM_CODIGO);
  assert.equal(veredito.status, STATUS.PENDENTE);
  assert.equal(veredito.requerLeituraVisual, false);
});

test('comprovante com números embaralhados fica ILEGIVEL e pede leitura visual', () => {
  const texto = 'comprovante de pagamento\n9999L112C3 SOC0100C,4V. 46C001234501\n272 5c.oc00E,g2s4\nR$ 1.234,56';
  const veredito = par(boleto(), texto);
  assert.equal(veredito.codigo.situacao, CODIGO.ILEGIVEL);
  assert.equal(veredito.requerLeituraVisual, true);
  assert.equal(veredito.status, STATUS.PENDENTE);
});

test('comprovante que não foi lido fica ILEGIVEL', () => {
  const b = interpretar(boleto());
  const c = { ...interpretar(''), erro: 'arquivo ilegível' };
  const veredito = decidir({ boleto: b, comprovante: c });
  assert.equal(veredito.codigo.situacao, CODIGO.ILEGIVEL);
  assert.equal(veredito.status, STATUS.PENDENTE);
});

test('valor a mais no comprovante vira AVISO, não divergência', () => {
  const veredito = par(
    boleto(),
    comprovanteBradesco(LINHA, { valor: '1.234,56', extras: ['Juros: 12,34', 'Multa: 5,00'] }),
  );
  assert.equal(veredito.codigo.situacao, CODIGO.OK);
  assert.equal(veredito.valor.situacao, VALOR.AVISO);
  assert.equal(veredito.status, STATUS.ATENCAO);
  const extras = veredito.valor.extras.map((e) => e.unidades / 10000).sort((a, b) => a - b);
  assert.deepEqual(extras, [5, 12.34]);
});

test('valor do boleto ausente no comprovante é DIVERGENTE', () => {
  const veredito = par(boleto(), comprovanteBradesco(LINHA, { valor: '9.999,99' }));
  assert.equal(veredito.valor.situacao, VALOR.DIVERGENTE);
  assert.equal(veredito.status, STATUS.DIVERGENTE);
});

test('comprovante sem valor nenhum deixa o valor NÃO_VERIFICADO', () => {
  const linha = montarLinha({ valorCentavos: 123456 });
  const semValor = `comprovante de pagamento\npagamento efetuado em 15/06/2023\n${linha}`;
  const veredito = par(boleto(), semValor);
  assert.equal(veredito.codigo.situacao, CODIGO.OK);
  assert.equal(veredito.valor.situacao, VALOR.NAO_VERIFICADO);
  assert.equal(veredito.status, STATUS.PENDENTE);
});

test('agendamento vira ATENÇÃO mesmo com código e valor certos', () => {
  const texto = `${comprovanteBradesco(LINHA, { valor: '1.234,56' })}\nPagamento agendado para 26/12/2025`;
  const veredito = par(boleto(), texto);
  assert.equal(veredito.tipo, 'AGENDAMENTO');
  assert.equal(veredito.codigo.situacao, CODIGO.OK);
  assert.equal(veredito.status, STATUS.ATENCAO);
});

test('layout desconhecido vira ATENÇÃO', () => {
  const linha = montarLinha({ valorCentavos: 123456 });
  const veredito = par(boleto(), `documento qualquer\n${linha}\nR$ 1.234,56`);
  assert.equal(veredito.tipo, 'DESCONHECIDO');
  assert.equal(veredito.status, STATUS.ATENCAO);
});

test('DIVERGENTE ganha de PENDENTE e de ATENÇÃO', () => {
  const texto = `${comprovanteBradesco(OUTRA, { valor: '9.999,99' })}\nPagamento agendado para 26/12/2025`;
  const veredito = par(boleto(), texto);
  assert.equal(veredito.status, STATUS.DIVERGENTE);
});

test('layout do app com agência no meio do código continua casando', () => {
  const veredito = par(boleto(), comprovanteItau(LINHA, { valor: '1.234,56', intercalado: true }));
  assert.equal(veredito.codigo.situacao, CODIGO.OK);
  assert.equal(veredito.status, STATUS.OK);
});
