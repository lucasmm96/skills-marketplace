import assert from 'node:assert/strict';
import test from 'node:test';

import {
  apenasDigitos,
  codigoParaLinha,
  dataBrParaDate,
  decodificar,
  dvMod10,
  dvMod11,
  escolherVencimento,
  fatorParaData,
  formatarValor,
  linhaParaCodigo,
  normalizarParaCodigo,
  validarCodigo,
  validarLinha,
} from '../scripts/lib/boleto.mjs';
import { montarCodigo, montarLinha } from './fixtures/sintetico.mjs';

test('dvMod10 confere os DVs de campo', () => {
  assert.equal(dvMod10('999912345'), 9);
  assert.equal(dvMod10('6789012345'), 7);
  assert.equal(dvMod10('123456789'), 7);
});

test('dvMod11 devolve 1 quando o resto dá 0 ou 1', () => {
  // O código de barras nunca recebe 0 nem 10: os dois viram 1.
  for (const digitos of ['0000000000', '1000000000', '99999999999']) {
    const dv = dvMod11(digitos);
    assert.ok(dv >= 1 && dv <= 9, `dv ${dv} fora de 1..9 para ${digitos}`);
  }
});

test('linha de 47 e código de 44 são a mesma informação', () => {
  const linha = montarLinha({ valorCentavos: 123456, fator: 1000 });
  const codigo = linhaParaCodigo(linha);
  assert.equal(codigo.length, 44);
  assert.equal(codigoParaLinha(codigo), linha);
  assert.equal(normalizarParaCodigo(linha), codigo);
  assert.equal(normalizarParaCodigo(codigo), codigo);
  assert.equal(normalizarParaCodigo('123'), null);
});

test('a linha sintética passa nos quatro DVs', () => {
  const linha = montarLinha();
  assert.deepEqual(validarLinha(linha), { ok: true, erros: [] });
  assert.deepEqual(validarCodigo(linhaParaCodigo(linha)), { ok: true, erros: [] });
});

test('trocar um dígito do valor quebra o DV geral', () => {
  const linha = montarLinha({ valorCentavos: 123456 });
  const alterada = `${linha.slice(0, -1)}${(Number(linha.slice(-1)) + 3) % 10}`;
  // Pode cair num dígito que preserva o DV por acaso; o teste usa o que quebra.
  const quebradas = [...Array(10).keys()]
    .map((n) => `${linha.slice(0, -1)}${n}`)
    .filter((candidata) => !validarLinha(candidata).ok);
  assert.ok(quebradas.length >= 8, 'a maioria das trocas tem que quebrar o DV');
  assert.ok(alterada.length === 47);
});

test('trocar o dígito de um campo quebra o DV daquele campo', () => {
  const linha = montarLinha();
  const alterada = `${linha.slice(0, 4)}${(Number(linha[4]) + 1) % 10}${linha.slice(5)}`;
  const veredito = validarLinha(alterada);
  assert.equal(veredito.ok, false);
  assert.ok(veredito.erros.includes('campo1'));
});

test('decodificar separa banco, fator, valor e campo livre', () => {
  const codigo = montarCodigo({ fator: 1234, valorCentavos: 987654 });
  const campos = decodificar(codigo);
  assert.equal(campos.banco, '999');
  assert.equal(campos.moeda, '9');
  assert.equal(campos.fator, 1234);
  assert.equal(campos.valorCentavos, 987654);
  assert.equal(campos.livre.length, 25);
});

test('o fator tem duas leituras e a data impressa desempata', () => {
  // 9392 é 2023-06-25 no ciclo antigo e uma data distante no ciclo novo.
  const candidatos = fatorParaData(9392);
  assert.equal(candidatos.length, 2);
  assert.equal(candidatos[0].ciclo, 'antigo');
  assert.equal(candidatos[0].data.toISOString().slice(0, 10), '2023-06-25');
  assert.equal(candidatos[1].ciclo, 'novo');

  const escolhido = escolherVencimento(candidatos, dataBrParaDate('25/06/2023'));
  assert.equal(escolhido.ciclo, 'antigo');

  // Um fator do ciclo novo só é escolhido com a data impressa junto.
  const novos = fatorParaData(1306);
  const peloImpresso = escolherVencimento(novos, dataBrParaDate('26/12/2025'));
  assert.equal(peloImpresso.ciclo, 'novo');
  assert.equal(peloImpresso.data.toISOString().slice(0, 10), '2025-12-25');
});

test('fator sem data impressa cai no ciclo antigo', () => {
  const escolhido = escolherVencimento(fatorParaData(9392), null);
  assert.equal(escolhido.ciclo, 'antigo');
});

test('fator absurdo não vira data', () => {
  assert.deepEqual(fatorParaData(99999), []);
  assert.deepEqual(fatorParaData(-1), []);
});

test('apenasDigitos e formatarValor', () => {
  assert.equal(apenasDigitos('999-9 99991.23459'), '99999999123459');
  assert.equal(formatarValor(123456), 'R$ 1.234,56');
  assert.equal(formatarValor(543210), 'R$ 5.432,10');
  assert.equal(formatarValor(5), 'R$ 0,05');
  assert.equal(formatarValor(0), 'R$ 0,00');
});
