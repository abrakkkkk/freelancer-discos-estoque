import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { comporObservacao, montarTagPrensagem, separarTagPrensagem } from './prensagemTag.mjs';

describe('prensagem tag helpers', () => {
  it('splits the pressing tag from the free text', () => {
    assert.deepEqual(separarTagPrensagem('[WEA • 1989] capa rasgada'), { tag: '[WEA • 1989]', texto: 'capa rasgada' });
    assert.deepEqual(separarTagPrensagem('[Odeon]'), { tag: '[Odeon]', texto: '' });
    assert.deepEqual(separarTagPrensagem('sem tag'), { tag: '', texto: 'sem tag' });
    assert.deepEqual(separarTagPrensagem(null), { tag: '', texto: '' });
  });

  it('builds a tag from label and year', () => {
    assert.equal(montarTagPrensagem('WEA', '1989'), '[WEA • 1989]');
    assert.equal(montarTagPrensagem('', '1989'), '[1989]');
    assert.equal(montarTagPrensagem('', ''), '');
  });

  it('composes tag and text without duplicating the tag', () => {
    assert.equal(comporObservacao('[WEA • 1989]', 'capa rasgada'), '[WEA • 1989] capa rasgada');
    assert.equal(comporObservacao('[WEA • 1989]', '[WEA • 1989] capa rasgada'), '[WEA • 1989] capa rasgada');
    assert.equal(comporObservacao('[WEA • 1989]', null), '[WEA • 1989]');
    assert.equal(comporObservacao('', 'só texto'), 'só texto');
    assert.equal(comporObservacao('', ''), null);
  });
});
