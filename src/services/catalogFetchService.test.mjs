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
      head: false,
    };

    const query = {
      select(cols, opts = {}) {
        state.columns = cols;
        state.countExact = opts?.count === 'exact';
        state.head = Boolean(opts?.head);
        selectCalls.push({
          tableName,
          columns: cols,
          countExact: state.countExact,
          head: state.head,
        });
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

          resolve({ data: state.head ? null : rows, count: state.countExact ? total : null, error: null });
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

  it('ao pesquisar artista sem ordenação explícita, traz Loja 1 primeiro e depois Loja 2 mesmo com relevância maior na Loja 2', async () => {
    const discosArtista = [
      // Loja 2 com título homônimo (relevância bruta mais alta)
      { id: 1, titulo: 'Roberto Carlos', artista: 'Roberto Carlos', loja: 'Loja 2', caixa: 'Caixa 1B', preco: 90, ano: '1974', ativo: true, deletado: false },
      { id: 2, titulo: 'Detalhes', artista: 'Roberto Carlos', loja: 'Loja 2', caixa: 'Caixa 10B', preco: 60, ano: '1971', ativo: true, deletado: false },
      // Loja 1 com título diferente (relevância bruta menor que homônimo da Loja 2)
      { id: 3, titulo: 'Detalhes', artista: 'Roberto Carlos', loja: 'Loja 1', caixa: '10', preco: 50, ano: '1971', ativo: true, deletado: false },
      { id: 4, titulo: 'Emoções', artista: 'Roberto Carlos', loja: 'Loja 1', caixa: '2', preco: 40, ano: '1981', ativo: true, deletado: false },
      { id: 5, titulo: 'Roberto Carlos', artista: 'Roberto Carlos', loja: 'Loja 1', caixa: '20', preco: 80, ano: '1976', ativo: true, deletado: false },
      // Anexo deve vir depois da Loja 2
      { id: 6, titulo: 'Roberto Carlos', artista: 'Roberto Carlos', loja: 'Anexo', caixa: 'Reserva', preco: 30, ano: '1970', ativo: true, deletado: false },
    ];
    const cdsArtista = [
      { id: 10, titulo: 'Roberto Carlos', artista: 'Roberto Carlos', loja: 'Loja 2', caixa: 'Caixa 2B', preco: 25, ano: '1990', ativo: true, deletado: false },
      { id: 11, titulo: 'Acústico', artista: 'Roberto Carlos', loja: 'Loja 1', caixa: '3', preco: 35, ano: '2001', ativo: true, deletado: false },
    ];

    const { from } = createMockSupabase({ discos: discosArtista, cds: cdsArtista });
    const service = createCatalogFetchService({ from });

    const resDiscos = await service.fetchItems('discos', { busca: 'Roberto Carlos' });
    assert.equal(resDiscos.count, 6);
    // Loja 1 primeiro: homônimo (id 5) por relevância, depois caixa 2 (id 4) antes de caixa 10 (id 3);
    // depois Loja 2: homônimo (id 1), depois id 2; depois Anexo (id 6).
    assert.deepEqual(resDiscos.data.map((d) => d.id), [5, 4, 3, 1, 2, 6]);

    const resCds = await service.fetchItems('cds', { busca: 'Roberto Carlos' });
    assert.deepEqual(resCds.data.map((d) => d.id), [11, 10]);
  });

  it('ao pesquisar artista X e selecionar Por Caixa ou qualquer outra ordenação/filtro, ordena corretamente sem erros e com paginação', async () => {
    const discosBeatles = [
      { id: 1, titulo: 'Abbey Road', artista: 'The Beatles', loja: 'Loja 1', caixa: '10', preco: 200, ano: '1969', ativo: true, deletado: false },
      { id: 2, titulo: 'Help!', artista: 'The Beatles', loja: 'Loja 2', caixa: 'Caixa 2B', preco: 120, ano: '1965', ativo: true, deletado: false },
      { id: 3, titulo: 'Revolver', artista: 'The Beatles', loja: 'Loja 1', caixa: '2', preco: null, ano: null, ativo: true, deletado: false },
      { id: 4, titulo: 'Yellow Submarine', artista: 'The Beatles', loja: 'Loja 2', caixa: 'Caixa 10B', preco: 150, ano: '1969', ativo: true, deletado: false },
      { id: 5, titulo: 'Let It Be', artista: 'The Beatles', loja: 'Anexo', caixa: 'Reserva', preco: 120, ano: '1970', ativo: true, deletado: false },
      { id: 6, titulo: 'Rubber Soul', artista: 'The Beatles', loja: 'Loja 1', caixa: null, preco: 180, ano: '', ativo: true, deletado: false },
      { id: 7, titulo: 'Dark Side', artista: 'Pink Floyd', loja: 'Loja 1', caixa: '1', preco: 100, ano: '1973', ativo: true, deletado: false },
    ];
    const { from } = createMockSupabase({ discos: discosBeatles });
    const service = createCatalogFetchService({ from });

    // Por caixa asc (Loja 1: 2, 10 -> Loja 2: 2B, 10B -> Anexo: Reserva -> sem caixa por último)
    const porCaixaAsc = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'caixa',
      ordenarDirecao: 'asc',
    });
    assert.equal(porCaixaAsc.count, 6);
    assert.deepEqual(porCaixaAsc.data.map((d) => d.id), [3, 1, 2, 4, 5, 6]);

    // Por caixa desc (sem caixa continua por último!)
    const porCaixaDesc = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'caixa',
      ordenarDirecao: 'desc',
    });
    assert.deepEqual(porCaixaDesc.data.map((d) => d.id), [5, 4, 2, 1, 3, 6]);

    // Menor preço (null no fim; empate de R$ 120 desempata Loja 2 antes de Anexo)
    const precoAsc = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'preco',
      ordenarDirecao: 'asc',
    });
    assert.deepEqual(precoAsc.data.map((d) => d.id), [2, 5, 4, 6, 1, 3]);

    // Maior preço (null no fim)
    const precoDesc = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'preco',
      ordenarDirecao: 'desc',
    });
    assert.deepEqual(precoDesc.data.map((d) => d.id), [1, 6, 4, 2, 5, 3]);

    // Mais antigos (ano asc: vazios e nulos no fim; empate 1969 desempata Loja 1 antes de Loja 2)
    const anoAsc = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'ano',
      ordenarDirecao: 'asc',
    });
    assert.deepEqual(anoAsc.data.map((d) => d.id), [2, 1, 4, 5, 3, 6]);

    // Mais novos (ano desc: vazios e nulos no fim)
    const anoDesc = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'ano',
      ordenarDirecao: 'desc',
    });
    assert.deepEqual(anoDesc.data.map((d) => d.id), [5, 1, 4, 2, 3, 6]);

    // Título A-Z e Z-A com paginação
    const tituloAscP1 = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'titulo',
      ordenarDirecao: 'asc',
      pagina: 1,
      itensPorPagina: 3,
    });
    const tituloAscP2 = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'titulo',
      ordenarDirecao: 'asc',
      pagina: 2,
      itensPorPagina: 3,
    });
    assert.deepEqual(
      [...tituloAscP1.data, ...tituloAscP2.data].map((d) => d.id),
      [1, 2, 5, 3, 6, 4],
    );

    const tituloDesc = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'titulo',
      ordenarDirecao: 'desc',
    });
    assert.deepEqual(tituloDesc.data.map((d) => d.id), [4, 6, 3, 5, 2, 1]);

    // Artista A-Z (todos são "The Beatles" -> empate desempata por Loja 1 -> Loja 2 -> caixa)
    const artistaAsc = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'artista',
      ordenarDirecao: 'asc',
    });
    assert.deepEqual(artistaAsc.data.map((d) => d.id), [3, 1, 2, 4, 5, 6]);

    // Loja 1-2 (Loja 1 -> Loja 2 -> Anexo, NÃO alfabético com Anexo primeiro!)
    const lojaAsc = await service.fetchItems('discos', {
      busca: 'Beatles',
      ordenarColuna: 'loja',
      ordenarDirecao: 'asc',
    });
    assert.deepEqual(lojaAsc.data.map((d) => d.id), [3, 1, 6, 2, 4, 5]);

    // Busca + filtro de loja + ordenação por preço
    const buscaComLoja = await service.fetchItems('discos', {
      busca: 'Beatles',
      filtroLoja: 'Loja 2',
      ordenarColuna: 'preco',
      ordenarDirecao: 'desc',
    });
    assert.deepEqual(buscaComLoja.data.map((d) => d.id), [4, 2]);

    // Busca + filtro de caixa numérica da Loja 1 (não deve trazer Caixa 2B da Loja 2!)
    const buscaComCaixa = await service.fetchItems('discos', {
      busca: 'Beatles',
      filtroCaixa: '2',
      ordenarColuna: 'titulo',
      ordenarDirecao: 'asc',
    });
    assert.deepEqual(buscaComCaixa.data.map((d) => d.id), [3]);
  });

  it('pagina corretamente buscas com mais de 1000 resultados sem truncar no limite de 1000 do PostgREST', async () => {
    const muitos = [];
    for (let i = 1; i <= 1050; i++) {
      muitos.push({
        id: i,
        titulo: `Album ${i}`,
        artista: 'Legião Urbana',
        loja: i > 1045 ? 'Loja 1' : 'Loja 2',
        caixa: i > 1045 ? String(i - 1045) : `Caixa ${i}B`,
        preco: i,
        ativo: true,
        deletado: false,
      });
    }

    const { from } = createMockSupabase({ discos: muitos });
    const service = createCatalogFetchService({ from });

    // Os 5 discos da Loja 1 têm IDs 1046..1050 (além da 1ª página de 1000 do Supabase!)
    const res = await service.fetchItems('discos', {
      busca: 'Legião Urbana',
      pagina: 1,
      itensPorPagina: 5,
    });
    assert.equal(res.count, 1050);
    assert.deepEqual(res.data.map((d) => d.id), [1046, 1047, 1048, 1049, 1050]);
  });

  it('trata busca com apenas pontuação, coluna inválida e ordenação por artista em vídeos sem lançar erro', async () => {
    const dvds = [
      { id: 1, titulo: 'Zebra', loja: 'Loja 2', caixa: 'Caixa 2B', preco: 40, ativo: true, deletado: false },
      { id: 2, titulo: 'Alien', loja: 'Loja 1', caixa: '1', preco: 20, ativo: true, deletado: false },
    ];
    const { from } = createMockSupabase({ discos: sampleDiscos, dvds });
    const service = createCatalogFetchService({ from });

    const pontuacao = await service.fetchItems('discos', { busca: '---' });
    assert.deepEqual(pontuacao, { data: [], count: 0 });

    const colunaInvalida = await service.fetchItems('discos', {
      busca: 'Artista',
      ordenarColuna: 'coluna_inexistente',
      ordenarDirecao: 'asc',
    });
    assert.ok(colunaInvalida.count > 0);

    const dvdArtista = await service.fetchItems('dvds', {
      busca: 'a',
      ordenarColuna: 'artista',
      ordenarDirecao: 'asc',
    });
    assert.deepEqual(dvdArtista.data.map((d) => d.id), [2, 1]);
  });

  it('sem busca, ordenação por preço/ano mantém nulos por último e ordenação por loja respeita Loja 1 -> Loja 2 -> Anexo', async () => {
    const itens = [
      { id: 1, titulo: 'Sem Preco', artista: 'A', loja: 'Anexo', caixa: 'Reserva', preco: null, ano: null, ativo: true, deletado: false },
      { id: 2, titulo: 'Caro', artista: 'B', loja: 'Loja 2', caixa: 'Caixa 1B', preco: 100, ano: '1980', ativo: true, deletado: false },
      { id: 3, titulo: 'Barato', artista: 'C', loja: 'Loja 1', caixa: '1', preco: 20, ano: '1970', ativo: true, deletado: false },
    ];
    const { from } = createMockSupabase({ discos: itens });
    const service = createCatalogFetchService({ from });

    const precoAsc = await service.fetchItems('discos', { ordenarColuna: 'preco', ordenarDirecao: 'asc' });
    assert.deepEqual(precoAsc.data.map((d) => d.id), [3, 2, 1]);

    const lojaAsc = await service.fetchItems('discos', { ordenarColuna: 'loja', ordenarDirecao: 'asc' });
    assert.deepEqual(lojaAsc.data.map((d) => d.id), [3, 2, 1]);

    const lojaDesc = await service.fetchItems('discos', { ordenarColuna: 'loja', ordenarDirecao: 'desc' });
    assert.deepEqual(lojaDesc.data.map((d) => d.id), [1, 2, 3]);
  });

  it('caminho rápido por baldes carrega página 1 e 2 sem varrer o catálogo inteiro e respeita ordem exata', async () => {
    const grandesDiscos = [];
    // 25 caixas na Loja 1 com 100 discos cada (2500 itens) + item de Loja 2 com caixa "1" que não pode furar fila
    let id = 1;
    for (let cx = 25; cx >= 1; cx--) {
      for (let i = 1; i <= 100; i++) {
        grandesDiscos.push({
          id: id++,
          titulo: `Disco ${String(i).padStart(3, '0')}`,
          artista: `Artista ${String(i).padStart(3, '0')}`,
          loja: 'Loja 1',
          caixa: String(cx),
          preco: 50,
          ativo: true,
          deletado: false,
        });
      }
    }
    grandesDiscos.push({
      id: id++,
      titulo: 'Intruso Loja 2',
      artista: 'AAA Intruso',
      loja: 'Loja 2',
      caixa: '1',
      preco: 50,
      ativo: true,
      deletado: false,
    });

    const caixasDistintas = Array.from({ length: 25 }, (_, i) => ({
      caixa: String(i + 1),
      loja: 'Loja 1',
    })).concat([{ caixa: '1', loja: 'Loja 2' }]);

    const { from, selectCalls } = createMockSupabase({ discos: grandesDiscos });
    const service = createCatalogFetchService({
      from,
      getDistinctCaixas: async () => caixasDistintas,
    });

    const p1 = await service.fetchItems('discos', { pagina: 1, itensPorPagina: 50 });
    assert.equal(p1.count, 2501);
    assert.equal(p1.data.length, 50);
    assert.ok(p1.data.every((item) => item.loja === 'Loja 1' && item.caixa === '1'));
    // Apenas 1 query head:true (contagem) + 1 query de balde (2 consultas em paralelo, em vez de 4+ varrendo tudo)
    assert.equal(selectCalls.length, 2);
    assert.equal(selectCalls.filter((c) => c.countExact).length, 1);

    // Página 2 sai direto do cache de baldes (0 novas consultas)
    const p2 = await service.fetchItems('discos', { pagina: 2, itensPorPagina: 50 });
    assert.equal(p2.count, 2501);
    assert.equal(p2.data.length, 50);
    assert.ok(p2.data.every((item) => item.loja === 'Loja 1' && item.caixa === '1'));
    assert.equal(selectCalls.length, 2);

    // Página 3 (itens 101-150) avança o cursor incrementalmente buscando apenas a Caixa 2 (sem nova contagem)
    const p3 = await service.fetchItems('discos', { pagina: 3, itensPorPagina: 50 });
    assert.equal(p3.data.length, 50);
    assert.ok(p3.data.every((item) => item.loja === 'Loja 1' && item.caixa === '2'));
    assert.equal(selectCalls.length, 3);
    assert.equal(selectCalls.filter((c) => c.countExact).length, 1);

    // Página 4 (itens 151-200) sai direto do cache incremental da Caixa 2 (0 novas consultas)
    const p4 = await service.fetchItems('discos', { pagina: 4, itensPorPagina: 50 });
    assert.equal(p4.data.length, 50);
    assert.ok(p4.data.every((item) => item.loja === 'Loja 1' && item.caixa === '2'));
    assert.equal(selectCalls.length, 3);

    // Página 6 (itens 251-300, além de 250) continua incrementalmente sem varrer as 2501 linhas
    const p5 = await service.fetchItems('discos', { pagina: 5, itensPorPagina: 50 });
    assert.ok(p5.data.every((item) => item.loja === 'Loja 1' && item.caixa === '3'));
    const p6 = await service.fetchItems('discos', { pagina: 6, itensPorPagina: 50 });
    assert.ok(p6.data.every((item) => item.loja === 'Loja 1' && item.caixa === '3'));
    assert.equal(selectCalls.length, 4);
    assert.equal(selectCalls.filter((c) => c.countExact).length, 1);

    // Direção desc traz Caixa 1 da Loja 2 (ou última caixa) corretamente sem varrer tudo
    const desc1 = await service.fetchItems('discos', {
      pagina: 1,
      itensPorPagina: 50,
      ordenarColuna: 'caixa',
      ordenarDirecao: 'desc',
    });
    assert.equal(desc1.count, 2501);
    assert.equal(desc1.data[0].loja, 'Loja 2');
    assert.equal(desc1.data[1].caixa, '25');
  });

  it('caminho rápido funciona para Ativos+Inativos, somente Inativos e ordenação por Loja sem varrer o catálogo', async () => {
    const base = [];
    let id = 1;
    for (let cx = 1; cx <= 15; cx++) {
      for (let i = 1; i <= 80; i++) {
        base.push({
          id: id++,
          titulo: `Disco L1 ${cx}-${i}`,
          artista: `Artista ${String(i).padStart(2, '0')}`,
          loja: 'Loja 1',
          caixa: String(cx),
          preco: 40,
          ativo: true,
          deletado: false,
        });
      }
    }
    // Item inativo em uma caixa inicial exclusiva (Caixa 0) não listada no RPC ativo
    base.push({
      id: id++,
      titulo: 'Reserva Especial',
      artista: 'AAA Reserva',
      loja: 'Loja 1',
      caixa: '0',
      preco: 90,
      ativo: false,
      deletado: false,
    });
    base.push({
      id: id++,
      titulo: 'Disco L2',
      artista: 'Banda L2',
      loja: 'Loja 2',
      caixa: 'Caixa 1B',
      preco: 50,
      ativo: true,
      deletado: false,
    });

    const caixasRpc = Array.from({ length: 15 }, (_, i) => ({
      caixa: String(i + 1),
      loja: 'Loja 1',
    })).concat([{ caixa: 'Caixa 1B', loja: 'Loja 2' }]);

    const { from, selectCalls } = createMockSupabase({ discos: base });
    const service = createCatalogFetchService({
      from,
      getDistinctCaixas: async () => caixasRpc,
    });

    // Ativos + Inativos: deve detectar a Caixa 0 do inativo e colocá-lo em 1º lugar sem varrer todas as caixas
    const ativosEInativos = await service.fetchItems('discos', {
      pagina: 1,
      itensPorPagina: 50,
      mostrarAtivos: true,
      mostrarInativos: true,
    });
    assert.equal(ativosEInativos.count, 1202);
    assert.equal(ativosEInativos.data[0].caixa, '0');
    assert.equal(ativosEInativos.data[0].ativo, false);
    assert.equal(ativosEInativos.data[1].caixa, '1');

    // Somente Inativos: 1 única query direta
    selectCalls.length = 0;
    const soInativos = await service.fetchItems('discos', {
      pagina: 1,
      itensPorPagina: 50,
      mostrarAtivos: false,
      mostrarInativos: true,
    });
    assert.equal(soInativos.count, 1);
    assert.equal(soInativos.data[0].caixa, '0');
    assert.equal(selectCalls.length, 1);

    // Ordenação por Loja (asc): usa caminho rápido sem varrer o catálogo todo
    selectCalls.length = 0;
    const porLojaAsc = await service.fetchItems('discos', {
      pagina: 1,
      itensPorPagina: 50,
      ordenarColuna: 'loja',
      ordenarDirecao: 'asc',
    });
    assert.equal(porLojaAsc.count, 1201);
    assert.ok(porLojaAsc.data.every((item) => item.loja === 'Loja 1' && item.caixa === '1'));
    assert.equal(selectCalls.length, 2); // contagem + balde Loja 1 Caixa 1
  });

  it('com filtroCaixa específico busca tudo em 1 única ida ao banco e chunks extras no fallback não repetem count exact', async () => {
    const itens = [];
    for (let i = 1; i <= 1200; i++) {
      itens.push({
        id: i,
        titulo: `Album ${i}`,
        artista: `Artista ${i}`,
        loja: 'Loja 1',
        caixa: i <= 60 ? '5' : String((i % 20) + 1),
        preco: 40,
        ativo: true,
        deletado: false,
      });
    }

    const { from, selectCalls } = createMockSupabase({ discos: itens });
    const service = createCatalogFetchService({ from });

    // Filtro de caixa específica: 1 única query (sem segunda viagem .in('id'))
    const filtrada = await service.fetchItems('discos', { filtroCaixa: '5', pagina: 1, itensPorPagina: 50 });
    assert.equal(filtrada.count, 117);
    assert.equal(filtrada.data.length, 50);
    assert.equal(selectCalls.length, 1);

    // Fallback completo (>1000 itens sem getDistinctCaixas): count exact apenas na 1a fatia
    selectCalls.length = 0;
    const completa = await service.fetchItems('discos', { pagina: 1, itensPorPagina: 50 });
    assert.equal(completa.count, 1200);
    assert.equal(selectCalls.filter((c) => c.countExact).length, 1);
  });
});
