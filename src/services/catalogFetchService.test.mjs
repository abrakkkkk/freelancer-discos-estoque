import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createCatalogFetchService } from './catalogFetchService.mjs';

function createMockSupabase(tables) {
  const selectCalls = [];

  function evaluateCondition(row, cond) {
    const dot1 = cond.indexOf('.');
    const dot2 = cond.indexOf('.', dot1 + 1);
    const col = cond.slice(0, dot1);
    const op = cond.slice(dot1 + 1, dot2);
    let val = cond.slice(dot2 + 1);
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);

    if (op === 'imatch') {
      return new RegExp(val, 'i').test(String(row[col] ?? ''));
    }
    return true;
  }

  function from(tableName) {
    const state = {
      columns: '*',
      filters: [],
      orders: [],
      rangeStart: null,
      rangeEnd: null,
      limitCount: null,
      countExact: false,
    };

    const query = {
      select(cols, opts = {}) {
        state.columns = cols;
        state.countExact = opts.count === 'exact';
        selectCalls.push({ tableName, columns: cols });
        return query;
      },
      eq(col, val) {
        state.filters.push((row) => row[col] === val);
        return query;
      },
      in(col, vals) {
        const set = new Set(vals);
        state.filters.push((row) => set.has(row[col]));
        return query;
      },
      filter(col, op, val) {
        if (op === 'imatch') {
          const re = new RegExp(val, 'i');
          state.filters.push((row) => re.test(String(row[col] ?? '')));
        }
        return query;
      },
      or(expr) {
        const parts = expr.split(',');
        state.filters.push((row) => parts.some((p) => evaluateCondition(row, p)));
        return query;
      },
      order(col, { ascending = true, nullsFirst } = {}) {
        state.orders.push({ col, ascending, nullsFirst });
        return query;
      },
      range(start, end) {
        state.rangeStart = start;
        state.rangeEnd = end;
        return query;
      },
      limit(n) {
        state.limitCount = n;
        return query;
      },
      then(resolve, reject) {
        try {
          const source = (tables[tableName] || []).map((r) => ({ ...r }));
          let rows = source.filter((row) => state.filters.every((fn) => fn(row)));

          if (state.orders.length > 0) {
            rows.sort((a, b) => {
              for (const { col, ascending, nullsFirst } of state.orders) {
                const va = a[col];
                const vb = b[col];
                const aNull = va === null || va === undefined;
                const bNull = vb === null || vb === undefined;
                if (aNull !== bNull) {
                  const first = nullsFirst ?? !ascending;
                  return aNull ? (first ? -1 : 1) : (first ? 1 : -1);
                }
                if (aNull && bNull) continue;
                let cmp = 0;
                if (typeof va === 'number' && typeof vb === 'number') cmp = va - vb;
                else cmp = String(va) < String(vb) ? -1 : String(va) > String(vb) ? 1 : 0;
                if (cmp !== 0) return ascending ? cmp : -cmp;
              }
              return 0;
            });
          }

          const total = rows.length;
          if (state.rangeStart !== null && state.rangeEnd !== null) {
            rows = rows.slice(state.rangeStart, state.rangeEnd + 1);
          } else if (state.limitCount !== null) {
            rows = rows.slice(0, state.limitCount);
          }

          // Verifica que não foram pedidas colunas inexistentes (ex.: artista em vídeos)
          if (tableName === 'dvds' || tableName === 'vhs') {
            if (state.columns.split(',').map((c) => c.trim()).includes('artista')) {
              resolve({ data: null, count: null, error: new Error(`column ${tableName}.artista does not exist`) });
              return;
            }
          }

          resolve({ data: rows, count: state.countExact ? total : null, error: null });
        } catch (err) {
          if (reject) reject(err);
          else resolve({ data: null, count: null, error: err });
        }
      },
    };

    return query;
  }

  return { from, selectCalls };
}

describe('catalogFetchService', () => {
  const sampleDiscos = [
    { id: 1, titulo: 'Disco Dez', artista: 'Artista A', loja: 'Loja 1', caixa: '10', preco: 50, ativo: true, deletado: false },
    { id: 2, titulo: 'Disco Dois', artista: 'Artista B', loja: 'Loja 1', caixa: '2', preco: 30, ativo: true, deletado: false },
    { id: 3, titulo: 'Disco Um', artista: 'Artista C', loja: 'Loja 1', caixa: '1', preco: 20, ativo: true, deletado: false },
    { id: 4, titulo: 'Sem Caixa', artista: 'Artista D', loja: 'Loja 1', caixa: null, preco: 40, ativo: true, deletado: false },
    { id: 5, titulo: 'Caixa Vazia', artista: 'Artista E', loja: 'Loja 1', caixa: '', preco: 10, ativo: true, deletado: false },
    { id: 6, titulo: 'Loja 2 Dez', artista: 'Artista F', loja: 'Loja 2', caixa: 'Caixa 10B', preco: 60, ativo: true, deletado: false },
    { id: 7, titulo: 'Loja 2 Dois', artista: 'Artista G', loja: 'Loja 2', caixa: 'Caixa 2B', preco: 70, ativo: true, deletado: false },
    { id: 8, titulo: 'Painel Dez', artista: 'Artista H', loja: 'Loja 1', caixa: 'Painel 10', preco: 80, ativo: true, deletado: false },
    { id: 9, titulo: 'Painel Dois', artista: 'Artista I', loja: 'Loja 1', caixa: 'Painel 2', preco: 90, ativo: true, deletado: false },
    { id: 10, titulo: 'Inativo', artista: 'Artista J', loja: 'Loja 1', caixa: '1', preco: 15, ativo: false, deletado: false },
    { id: 11, titulo: 'Deletado', artista: 'Artista K', loja: 'Loja 1', caixa: '1', preco: 15, ativo: true, deletado: true },
  ];

  it('ordena discos na ordem padrão ("Por caixa" / ordenarColuna = null) em ordem natural com paginação', async () => {
    const { from } = createMockSupabase({ discos: sampleDiscos });
    const service = createCatalogFetchService({ from });

    const p1 = await service.fetchItems('discos', { pagina: 1, itensPorPagina: 3 });
    const p2 = await service.fetchItems('discos', { pagina: 2, itensPorPagina: 3 });
    const p3 = await service.fetchItems('discos', { pagina: 3, itensPorPagina: 3 });
    const p4 = await service.fetchItems('discos', { pagina: 4, itensPorPagina: 3 });

    assert.equal(p1.count, 9);
    assert.deepEqual(p1.data.map((d) => d.id), [3, 2, 1]); // 1, 2, 10
    assert.deepEqual(p2.data.map((d) => d.id), [9, 8, 7]); // Painel 2, Painel 10, Caixa 2B
    assert.deepEqual(p3.data.map((d) => d.id), [6, 4, 5]); // Caixa 10B, null, ''
    assert.deepEqual(p4.data, []);
  });

  it('busca múltiplas páginas de 1000 itens do Supabase para ordenar globalmente antes de paginar', async () => {
    const muitosDiscos = [];
    for (let i = 1; i <= 1005; i++) {
      // IDs crescentes com caixas invertidas para forçar ordenação global atravessando blocos de 1000
      muitosDiscos.push({
        id: i,
        titulo: `Album ${i}`,
        artista: 'Banda',
        loja: 'Loja 1',
        caixa: String(1006 - i),
        ativo: true,
        deletado: false,
      });
    }
    const { from } = createMockSupabase({ discos: muitosDiscos });
    const service = createCatalogFetchService({ from });

    const p1 = await service.fetchItems('discos', { pagina: 1, itensPorPagina: 4 });
    assert.equal(p1.count, 1005);
    assert.deepEqual(p1.data.map((d) => d.caixa), ['1', '2', '3', '4']);

    const pUltima = await service.fetchItems('discos', { pagina: 252, itensPorPagina: 4 });
    assert.deepEqual(pUltima.data.map((d) => d.caixa), ['1005']);
  });

  it('ordena por caixa asc e desc explicitamente em todas as abas (incluindo cds/dvds/vhs sem coluna artista)', async () => {
    const dvds = [
      { id: 1, titulo: 'Zebra', loja: 'Loja 1', caixa: '10', ativo: true, deletado: false },
      { id: 2, titulo: 'Amadeus', loja: 'Loja 1', caixa: null, ativo: true, deletado: false },
      { id: 3, titulo: 'Alien', loja: 'Loja 1', caixa: '2', ativo: true, deletado: false },
    ];
    const cds = [
      { id: 1, titulo: 'Cd 10', artista: 'A', loja: 'Loja 1', caixa: 'Caixa 10', ativo: true, deletado: false },
      { id: 2, titulo: 'Cd 2', artista: 'B', loja: 'Loja 1', caixa: 'Caixa 2', ativo: true, deletado: false },
      { id: 3, titulo: 'Cd Null', artista: 'C', loja: 'Loja 1', caixa: null, ativo: true, deletado: false },
    ];

    const { from } = createMockSupabase({ dvds, cds });
    const service = createCatalogFetchService({ from });

    const dvdAsc = await service.fetchItems('dvds', { ordenarColuna: 'caixa', ordenarDirecao: 'asc' });
    assert.deepEqual(dvdAsc.data.map((d) => d.id), [3, 1, 2]);

    const dvdDesc = await service.fetchItems('dvds', { ordenarColuna: 'caixa', ordenarDirecao: 'desc' });
    assert.deepEqual(dvdDesc.data.map((d) => d.id), [1, 3, 2]);

    const cdAsc = await service.fetchItems('cds', { ordenarColuna: 'caixa', ordenarDirecao: 'asc' });
    assert.deepEqual(cdAsc.data.map((d) => d.id), [2, 1, 3]);
  });

  it('ordena resultados da busca por caixa quando ordenarColuna="caixa" e desempata relevância por caixa em discos', async () => {
    const discosBusca = [
      { id: 1, titulo: 'Rock 10', artista: 'Banda X', loja: 'Loja 1', caixa: '10', ativo: true, deletado: false },
      { id: 2, titulo: 'Rock 2', artista: 'Banda X', loja: 'Loja 1', caixa: '2', ativo: true, deletado: false },
      { id: 3, titulo: 'Rock 1', artista: 'Banda X', loja: 'Loja 1', caixa: '1', ativo: true, deletado: false },
      { id: 4, titulo: 'Rock Sem Caixa', artista: 'Banda X', loja: 'Loja 1', caixa: null, ativo: true, deletado: false },
    ];
    const { from } = createMockSupabase({ discos: discosBusca });
    const service = createCatalogFetchService({ from });

    const buscaPorCaixa = await service.fetchItems('discos', {
      busca: 'Banda X',
      ordenarColuna: 'caixa',
      ordenarDirecao: 'asc',
      pagina: 1,
      itensPorPagina: 2,
    });
    assert.equal(buscaPorCaixa.count, 4);
    assert.deepEqual(buscaPorCaixa.data.map((d) => d.id), [3, 2]);

    const buscaPorCaixaP2 = await service.fetchItems('discos', {
      busca: 'Banda X',
      ordenarColuna: 'caixa',
      ordenarDirecao: 'asc',
      pagina: 2,
      itensPorPagina: 2,
    });
    assert.deepEqual(buscaPorCaixaP2.data.map((d) => d.id), [1, 4]);

    const buscaPadraoRelevancia = await service.fetchItems('discos', {
      busca: 'Banda X',
      ordenarColuna: null,
      ordenarDirecao: null,
    });
    assert.deepEqual(buscaPadraoRelevancia.data.map((d) => d.id), [3, 2, 1, 4]);
  });

  it('reaproveita cache de ordenação entre páginas e limpa ao invalidar', async () => {
    const { from, selectCalls } = createMockSupabase({ discos: sampleDiscos });
    const service = createCatalogFetchService({ from });

    await service.fetchItems('discos', { pagina: 1, itensPorPagina: 3 });
    const callsAfterP1 = selectCalls.length;
    await service.fetchItems('discos', { pagina: 2, itensPorPagina: 3 });
    assert.equal(selectCalls.length, callsAfterP1 + 1); // só a consulta pelos IDs da página 2

    service.invalidateOrderCache();
    await service.fetchItems('discos', { pagina: 2, itensPorPagina: 3 });
    assert.equal(selectCalls.length, callsAfterP1 + 3); // refaz a varredura leve + página
  });

  it('retorna vazio imediatamente quando mostrarAtivos e mostrarInativos são false', async () => {
    const { from, selectCalls } = createMockSupabase({ discos: sampleDiscos });
    const service = createCatalogFetchService({ from });

    const res = await service.fetchItems('discos', { mostrarAtivos: false, mostrarInativos: false });
    assert.deepEqual(res, { data: [], count: 0 });
    assert.equal(selectCalls.length, 0);
  });
});
