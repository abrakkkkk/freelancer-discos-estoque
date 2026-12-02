import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  extrairChaveOrdemCaixa,
  compararItensPorCaixa,
  ordenarItensPorCaixa,
} from './caixaSort.mjs';

describe('caixaSort', () => {
  it('ordena caixas numéricas em ordem natural (1, 2, 10) em vez de alfabética', () => {
    const itens = [
      { id: 1, loja: 'Loja 1', caixa: '10', artista: 'A', titulo: 'T1' },
      { id: 2, loja: 'Loja 1', caixa: '2', artista: 'A', titulo: 'T2' },
      { id: 3, loja: 'Loja 1', caixa: '1', artista: 'A', titulo: 'T3' },
      { id: 4, loja: 'Loja 1', caixa: 'Caixa 3', artista: 'A', titulo: 'T4' },
      { id: 5, loja: 'Loja 1', caixa: 'c1', artista: 'B', titulo: 'T5' },
    ];

    const ordenados = ordenarItensPorCaixa(itens);
    assert.deepEqual(
      ordenados.map((i) => i.id),
      [3, 5, 2, 4, 1],
    );
  });

  it('agrupa Loja 1 antes da Loja 2 e ordena caixas B naturalmente (1B, 2B, 10B)', () => {
    const itens = [
      { id: 1, loja: 'Loja 2', caixa: 'Caixa 10B', artista: 'A', titulo: 'T' },
      { id: 2, loja: 'Loja 2', caixa: '2b', artista: 'A', titulo: 'T' },
      { id: 3, loja: 'Loja 1', caixa: '20', artista: 'A', titulo: 'T' },
      { id: 4, loja: 'Loja 2', caixa: 'Caixa 1B', artista: 'A', titulo: 'T' },
      { id: 5, loja: 'Loja 1', caixa: '2', artista: 'A', titulo: 'T' },
      { id: 6, loja: 'Loja 2', caixa: '5', artista: 'A', titulo: 'T' },
    ];

    const ordenados = ordenarItensPorCaixa(itens);
    assert.deepEqual(
      ordenados.map((i) => i.id),
      [5, 3, 4, 2, 6, 1],
    );
  });

  it('ordena caixas alfanuméricas naturalmente após as numéricas da mesma loja', () => {
    const itens = [
      { id: 1, loja: 'Loja 1', caixa: 'Reserva', artista: 'A', titulo: 'T' },
      { id: 2, loja: 'Loja 1', caixa: 'Painel 10', artista: 'A', titulo: 'T' },
      { id: 3, loja: 'Loja 1', caixa: 'Painel 2', artista: 'A', titulo: 'T' },
      { id: 4, loja: 'Loja 1', caixa: '10', artista: 'A', titulo: 'T' },
      { id: 5, loja: 'Loja 1', caixa: 'Caixa 1A', artista: 'A', titulo: 'T' },
      { id: 6, loja: 'Anexo', caixa: 'Estante 2', artista: 'A', titulo: 'T' },
    ];

    const ordenados = ordenarItensPorCaixa(itens);
    assert.deepEqual(
      ordenados.map((i) => i.id),
      [5, 4, 3, 2, 1, 6],
    );
  });

  it('mantém itens sem caixa (null, vazio, espaços) sempre por último em asc e desc', () => {
    const itens = [
      { id: 1, loja: 'Loja 1', caixa: null, artista: 'Zeca', titulo: 'Z' },
      { id: 2, loja: 'Loja 1', caixa: '2', artista: 'Caetano', titulo: 'C' },
      { id: 3, loja: 'Loja 1', caixa: '', artista: 'Ana', titulo: 'A' },
      { id: 4, loja: 'Loja 1', caixa: '10', artista: 'Beto', titulo: 'B' },
      { id: 5, loja: 'Loja 1', caixa: '   ', artista: 'Bia', titulo: 'D' },
    ];

    const asc = ordenarItensPorCaixa(itens, { direcao: 'asc' });
    assert.deepEqual(
      asc.map((i) => i.id),
      [2, 4, 3, 5, 1],
    );

    const desc = ordenarItensPorCaixa(itens, { direcao: 'desc' });
    assert.deepEqual(
      desc.map((i) => i.id),
      [4, 2, 3, 5, 1],
    );
  });

  it('desempata por artista e título em ordem crescente mesmo quando caixa está em desc', () => {
    const itens = [
      { id: 1, loja: 'Loja 1', caixa: '10', artista: 'Zeca', titulo: 'B' },
      { id: 2, loja: 'Loja 1', caixa: '10', artista: 'Ana', titulo: 'C' },
      { id: 3, loja: 'Loja 1', caixa: '10', artista: 'Ana', titulo: 'A' },
      { id: 4, loja: 'Loja 1', caixa: '1', artista: 'Beto', titulo: 'D' },
    ];

    const desc = ordenarItensPorCaixa(itens, { direcao: 'desc' });
    assert.deepEqual(
      desc.map((i) => i.id),
      [3, 2, 1, 4],
    );
  });

  it('funciona para vídeos sem artista (DVDs e VHS) e não muta o array original', () => {
    const itens = [
      { id: 2, loja: 'Loja 1', caixa: 'Caixa 10', titulo: 'Matrix' },
      { id: 1, loja: 'Loja 1', caixa: 'Caixa 2', titulo: 'Amadeus' },
      { id: 3, loja: 'Loja 1', caixa: 'Caixa 2', titulo: 'Alien' },
    ];
    const copiaOriginal = [...itens];

    const ordenados = ordenarItensPorCaixa(itens, { direcao: 'asc', isVideo: true });
    assert.deepEqual(ordenados.map((i) => i.id), [3, 1, 2]);
    assert.deepEqual(itens, copiaOriginal);
  });

  it('infere loja pelo formato quando loja está vazia e compara corretamente', () => {
    const chaveL1 = extrairChaveOrdemCaixa('5', '');
    const chaveL2 = extrairChaveOrdemCaixa('Caixa 5B', '');
    assert.equal(chaveL1.rankLoja, 0);
    assert.equal(chaveL2.rankLoja, 1);
    assert.ok(compararItensPorCaixa({ id: 1, caixa: '5' }, { id: 2, caixa: 'Caixa 5B' }) < 0);
  });
});
