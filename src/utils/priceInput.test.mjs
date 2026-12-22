import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  formatarPrecoInteiro,
  lerPrecoInteiro,
  mascararPrecoDigitado,
  normalizarPrecoNoBlur,
  parsePrecoInteiro,
} from './priceInput.mjs';

describe('lerPrecoInteiro', () => {
  it('reads whole-real prices in common pasted formats', () => {
    const casos = [
      ['50', 50],
      ['50,00', 50],
      ['50.00', 50],
      ['50,0', 50],
      ['R$ 120', 120],
      ['1.200', 1200],
      ['1.200,00', 1200],
      ['1,200.00', 1200],
      [45, 45],
    ];
    for (const [entrada, esperado] of casos) {
      assert.deepEqual(lerPrecoInteiro(entrada), { preco: esperado, erro: null }, `entrada: ${entrada}`);
    }
  });

  it('refuses real cents instead of rounding', () => {
    assert.equal(lerPrecoInteiro('49,90').erro, 'centavos');
    assert.equal(lerPrecoInteiro('49.9').erro, 'centavos');
    assert.equal(lerPrecoInteiro(49.9).erro, 'centavos');
  });

  it('treats empty as null and garbage as invalid', () => {
    assert.deepEqual(lerPrecoInteiro(''), { preco: null, erro: null });
    assert.deepEqual(lerPrecoInteiro(null), { preco: null, erro: null });
    assert.equal(lerPrecoInteiro('12abc').erro, 'invalido');
    assert.equal(lerPrecoInteiro('1.2.3').erro, 'invalido');
    assert.equal(lerPrecoInteiro('100000').erro, 'fora_do_limite');
    assert.equal(parsePrecoInteiro('abc'), null);
  });
});

describe('price input mask', () => {
  it('formats thousands while typing digits', () => {
    assert.equal(mascararPrecoDigitado('1200'), '1.200');
    assert.equal(mascararPrecoDigitado('1.2005'), '12.005');
    assert.equal(mascararPrecoDigitado('050'), '50');
  });

  it('keeps decimal input raw so "50,00" never becomes "5.000"', () => {
    assert.equal(mascararPrecoDigitado('50,00'), '50,00');
    assert.equal(mascararPrecoDigitado('50.00'), '50.00');
    assert.deepEqual(normalizarPrecoNoBlur('50,00'), { texto: '50', erro: null });
    assert.deepEqual(normalizarPrecoNoBlur('49,90'), { texto: '49,90', erro: 'centavos' });
  });

  it('formats integers for display', () => {
    assert.equal(formatarPrecoInteiro(1200), '1.200');
    assert.equal(formatarPrecoInteiro(null), '');
  });
});
