import {
  removeAcentos,
  extractSearchTokens,
  createRelevanceScorer,
  accentInsensitivePattern,
  ehAnoDaBusca,
  bateAnoDoItem,
} from '../utils/stringUtils.js';
import {
  compararChavesCaixa,
  compararItensPorCaixa,
  extrairChaveOrdemCaixa,
  ordenarItensPorCaixa,
  rankLoja,
  rankLojaDoItem,
} from '../utils/caixaSort.mjs';

const SUPABASE_PAGE_SIZE = 1000;
const SEARCH_MAX_ROWS = 5000;
const IN_CLAUSE_CHUNK_SIZE = 500;
const ORDER_CACHE_TTL_MS = 5 * 60 * 1000;
const FAST_CAIXA_WINDOW_MAX = 250;

export const COLUNAS_ORDENACAO_PERMITIDAS = new Set([
  'caixa',
  'artista',
  'titulo',
  'ano',
  'loja',
  'preco',
]);

const comparadorTextoPtBr = new Intl.Collator('pt-BR', {
  sensitivity: 'base',
  numeric: true,
});

export const isVideoCategory = (category) => category === 'dvds' || category === 'vhs';

function normalizarOrdenacao(ordenarColuna, ordenarDirecao, isVideo) {
  const direcao = ordenarDirecao === 'asc' || ordenarDirecao === 'desc' ? ordenarDirecao : null;
  if (!direcao || typeof ordenarColuna !== 'string') {
    return { coluna: null, direcao: null, valida: false };
  }
  const colunaLimpa = ordenarColuna.trim();
  if (!COLUNAS_ORDENACAO_PERMITIDAS.has(colunaLimpa)) {
    return { coluna: null, direcao: null, valida: false };
  }
  const coluna = isVideo && colunaLimpa === 'artista' ? 'titulo' : colunaLimpa;
  return { coluna, direcao, valida: true };
}

function extrairNumeroAno(valor) {
  if (valor === null || valor === undefined) return null;
  const texto = String(valor).trim();
  if (!texto) return null;
  const matchAno = texto.match(/\b(1[0-9]{3}|2[0-9]{3})\b/);
  if (matchAno) return Number.parseInt(matchAno[1], 10);
  const numero = Number.parseInt(texto, 10);
  return Number.isNaN(numero) ? null : numero;
}

function extrairNumeroPreco(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}

function compararIds(idA, idB) {
  if (typeof idA === 'number' && typeof idB === 'number') {
    return idA - idB;
  }
  return comparadorTextoPtBr.compare(String(idA ?? ''), String(idB ?? ''));
}

function compararDesempatePadrao(itemA, itemB, isVideo) {
  const diffLoja = rankLojaDoItem(itemA) - rankLojaDoItem(itemB);
  if (diffLoja !== 0) return diffLoja;

  if (!isVideo) {
    const cmpArtista = comparadorTextoPtBr.compare(
      String(itemA?.artista ?? '').trim(),
      String(itemB?.artista ?? '').trim()
    );
    if (cmpArtista !== 0) return cmpArtista;
  }

  const cmpTitulo = comparadorTextoPtBr.compare(
    String(itemA?.titulo ?? '').trim(),
    String(itemB?.titulo ?? '').trim()
  );
  if (cmpTitulo !== 0) return cmpTitulo;

  return compararIds(itemA?.id, itemB?.id);
}

/**
 * Compara dois itens por uma coluna explícita (preco, ano, artista, titulo, loja, caixa).
 * Valores nulos/vazios ficam sempre ao final, em asc e desc, com desempate determinístico.
 */
export function compararItensPorColuna(itemA, itemB, { coluna, direcao = 'asc', isVideo = false } = {}) {
  if (coluna === 'caixa') {
    return compararItensPorCaixa(itemA, itemB, { direcao, isVideo });
  }

  const mult = direcao === 'desc' ? -1 : 1;
  let cmp = 0;

  if (coluna === 'preco') {
    const a = extrairNumeroPreco(itemA?.preco);
    const b = extrairNumeroPreco(itemB?.preco);
    if ((a === null) !== (b === null)) return a === null ? 1 : -1;
    if (a !== null && b !== null) cmp = (a - b) * mult;
  } else if (coluna === 'ano') {
    const a = extrairNumeroAno(itemA?.ano);
    const b = extrairNumeroAno(itemB?.ano);
    if ((a === null) !== (b === null)) return a === null ? 1 : -1;
    if (a !== null && b !== null) cmp = (a - b) * mult;
  } else if (coluna === 'loja') {
    const a = rankLoja(itemA?.loja);
    const b = rankLoja(itemB?.loja);
    const aVazio = a === 3;
    const bVazio = b === 3;
    if (aVazio !== bVazio) return aVazio ? 1 : -1;
    if (!aVazio && !bVazio) {
      const diffRank = a - b;
      cmp = (diffRank !== 0
        ? diffRank
        : comparadorTextoPtBr.compare(String(itemA?.loja ?? '').trim(), String(itemB?.loja ?? '').trim())
      ) * mult;
    }
  } else if (coluna === 'artista' || coluna === 'titulo') {
    const campo = isVideo && coluna === 'artista' ? 'titulo' : coluna;
    const a = String(itemA?.[campo] ?? '').trim();
    const b = String(itemB?.[campo] ?? '').trim();
    if ((!a) !== (!b)) return !a ? 1 : -1;
    if (a && b) cmp = comparadorTextoPtBr.compare(a, b) * mult;
  }

  if (cmp !== 0) return cmp;

  const cmpCaixa = compararItensPorCaixa(itemA, itemB, { direcao: 'asc', isVideo });
  if (cmpCaixa !== 0) return cmpCaixa;
  return compararDesempatePadrao(itemA, itemB, isVideo);
}

/**
 * Aplica filtros de caixa na query Supabase suportando variações de Loja 1 e Loja 2.
 */
export function aplicarFiltroCaixaNaQuery(query, filtroCaixa) {
  const valor = String(filtroCaixa ?? '').trim();
  if (!valor) return query;

  const matchSufixoB = valor.match(/^(?:(?:caixa|cx\.?)\s*|c\s*)?(\d+)\s*[-/]?\s*b$/i);
  const matchNumeroPuro = valor.match(/^(?:(?:caixa|cx\.?)\s*|c\s*)?(\d+)$/i);

  if (matchSufixoB) {
    const numero = matchSufixoB[1];
    const variacoes = [...new Set([
      `Caixa ${numero}B`,
      `Caixa ${numero}b`,
      `caixa ${numero}B`,
      `caixa ${numero}b`,
      `${numero}B`,
      `${numero}b`,
      valor,
    ])];
    return query.in('caixa', variacoes);
  }

  if (matchNumeroPuro) {
    const numero = matchNumeroPuro[1];
    const variacoes = [...new Set([
      numero,
      `Caixa ${numero}`,
      `caixa ${numero}`,
      valor,
    ])];
    return query.in('caixa', variacoes);
  }

  return query.eq('caixa', valor);
}

function aplicarFiltrosComuns(query, { mostrarAtivos, mostrarInativos, filtroCaixa, filtroLoja }) {
  let filtrada = query.eq('deletado', false);

  if (mostrarAtivos && !mostrarInativos) {
    filtrada = filtrada.eq('ativo', true);
  } else if (!mostrarAtivos && mostrarInativos) {
    filtrada = filtrada.eq('ativo', false);
  }

  filtrada = aplicarFiltroCaixaNaQuery(filtrada, filtroCaixa);
  if (filtroLoja) {
    filtrada = filtrada.eq('loja', filtroLoja);
  }

  return filtrada;
}

export function aplicarFiltroBuscaSql(query, effectiveWords, isVideo) {
  let filtrada = query;
  effectiveWords.forEach((palavra) => {
    const padrao = accentInsensitivePattern(palavra);
    const noAno = ehAnoDaBusca(palavra) ? `,ano.imatch."${palavra}"` : '';
    if (isVideo) {
      filtrada = noAno
        ? filtrada.or(`titulo.imatch."${padrao}"${noAno}`)
        : filtrada.filter('titulo', 'imatch', padrao);
    } else {
      filtrada = filtrada.or(
        `titulo.imatch."${padrao}",artista.imatch."${padrao}",caixa.imatch."${padrao}"${noAno}`
      );
    }
  });
  return filtrada;
}

export function filtrarItensPorTokens(itens, effectiveWords, isVideo) {
  return itens.filter((item) => {
    const tituloSemAcento = removeAcentos(item.titulo || '');
    const artistaSemAcento = removeAcentos(item.artista || '');
    const caixaSemAcento = removeAcentos(item.caixa || '');
    const caixaSemEspaco = caixaSemAcento.replace(/\s+/g, '');

    return effectiveWords.every((palavra) => {
      const palavraSemEspaco = palavra.replace(/\s+/g, '');
      if (bateAnoDoItem(palavra, item)) return true;
      if (isVideo) {
        return tituloSemAcento.includes(palavra);
      }
      return (
        tituloSemAcento.includes(palavra) ||
        artistaSemAcento.includes(palavra) ||
        caixaSemAcento.includes(palavra) ||
        (palavraSemEspaco && caixaSemEspaco.includes(palavraSemEspaco))
      );
    });
  });
}

function expandirVariantesBalde(chave, valoresBrutos) {
  const variantes = new Set(valoresBrutos);
  if (chave.grupo === 0) {
    const numero = String(chave.numero);
    if (chave.sufixo === 'b') {
      variantes.add(`Caixa ${numero}B`);
      variantes.add(`Caixa ${numero}b`);
      variantes.add(`caixa ${numero}B`);
      variantes.add(`caixa ${numero}b`);
      variantes.add(`${numero}B`);
      variantes.add(`${numero}b`);
    } else if (!chave.sufixo) {
      variantes.add(numero);
      variantes.add(`Caixa ${numero}`);
      variantes.add(`caixa ${numero}`);
    }
  }
  return Array.from(variantes);
}

function agruparBaldesDeCaixas(caixas = [], direcao = 'asc') {
  const mapa = new Map();

  for (const entrada of caixas) {
    const raw = String(entrada?.caixa ?? '').trim();
    if (!raw) continue;
    const chave = extrairChaveOrdemCaixa(raw, entrada?.loja);
    if (chave.vazia) continue;

    const idBalde = [
      chave.rankLoja,
      chave.grupo,
      chave.numero,
      chave.sufixo,
      chave.grupo === 1 ? chave.texto.toLowerCase() : chave.texto,
    ].join('|');

    if (!mapa.has(idBalde)) {
      mapa.set(idBalde, { chave, valoresBrutos: new Set([raw]) });
    } else {
      mapa.get(idBalde).valoresBrutos.add(raw);
    }
  }

  return Array.from(mapa.values())
    .sort((a, b) => compararChavesCaixa(a.chave, b.chave, direcao))
    .map(({ chave, valoresBrutos }) => ({
      chave,
      valores: expandirVariantesBalde(chave, valoresBrutos),
    }));
}

function obterBaldeEspeculativoInicial(filtros, modoOrdem, direcao) {
  const loja = filtros.filtroLoja;

  if (modoOrdem === 'caixa') {
    if (direcao !== 'asc') return null;
    if (!loja || loja === 'Loja 1') {
      const chave = extrairChaveOrdemCaixa('1', 'Loja 1');
      return {
        chave,
        valores: expandirVariantesBalde(chave, ['1']),
        filtroLojaExtra: null,
      };
    }
    if (loja === 'Loja 2') {
      const chave = extrairChaveOrdemCaixa('Caixa 1B', 'Loja 2');
      return {
        chave,
        valores: expandirVariantesBalde(chave, ['Caixa 1B']),
        filtroLojaExtra: null,
      };
    }
    return null;
  }

  if (modoOrdem === 'loja') {
    if (direcao === 'asc') {
      if (!loja || loja === 'Loja 1') {
        const chave = extrairChaveOrdemCaixa('1', 'Loja 1');
        return {
          chave,
          valores: expandirVariantesBalde(chave, ['1']),
          filtroLojaExtra: loja ? null : 'Loja 1',
        };
      }
      if (loja === 'Loja 2') {
        const chave = extrairChaveOrdemCaixa('Caixa 1B', 'Loja 2');
        return {
          chave,
          valores: expandirVariantesBalde(chave, ['Caixa 1B']),
          filtroLojaExtra: null,
        };
      }
      return null;
    }

    if (direcao === 'desc') {
      if (!loja || loja === 'Loja 2') {
        const chave = extrairChaveOrdemCaixa('Caixa 1B', 'Loja 2');
        return {
          chave,
          valores: expandirVariantesBalde(chave, ['Caixa 1B']),
          filtroLojaExtra: loja ? null : 'Loja 2',
        };
      }
      if (loja === 'Loja 1') {
        const chave = extrairChaveOrdemCaixa('1', 'Loja 1');
        return {
          chave,
          valores: expandirVariantesBalde(chave, ['1']),
          filtroLojaExtra: null,
        };
      }
    }
  }

  return null;
}

function baldeCobertoPorEspeculacao(balde, spec) {
  if (!balde || !spec) return false;
  if (
    balde.chave.rankLoja !== spec.chave.rankLoja ||
    balde.chave.grupo !== spec.chave.grupo ||
    balde.chave.numero !== spec.chave.numero ||
    balde.chave.sufixo !== spec.chave.sufixo
  ) {
    return false;
  }
  const setSpec = new Set(spec.valores);
  return balde.valores.every((v) => setSpec.has(v));
}

/**
 * Cria o serviço de leitura/ordenação do catálogo com injeção da função `from`.
 */
export function createCatalogFetchService({ from, getDistinctCaixas = null, now = () => Date.now() }) {
  const ordemIdsCache = new Map();
  const leadingCaixaCache = new Map();

  function invalidateOrderCache() {
    ordemIdsCache.clear();
    leadingCaixaCache.clear();
  }

  function buildOrderCacheKey(category, filtros, modoOrdem, direcao) {
    return [
      category,
      modoOrdem,
      filtros.filtroCaixa,
      filtros.filtroLoja,
      filtros.mostrarAtivos,
      filtros.mostrarInativos,
      direcao,
    ].join('|');
  }

  async function fetchPaginaPorCaixaRapida(
    category,
    colunas,
    filtros,
    modoOrdem,
    direcao,
    isVideo,
    paginaAtual,
    itensPorPagina,
    forceRefresh
  ) {
    if (typeof getDistinctCaixas !== 'function') return null;

    const indiceInicio = (paginaAtual - 1) * itensPorPagina;
    const alvoItens = indiceInicio + itensPorPagina;
    const cacheKey = buildOrderCacheKey(category, filtros, modoOrdem, direcao);
    const cached = !forceRefresh ? leadingCaixaCache.get(cacheKey) : null;
    const cacheValido = Boolean(cached && cached.expiresAt > now());

    if (cacheValido && (cached.completo || cached.itensOrdenados.length >= alvoItens)) {
      return {
        data: cached.itensOrdenados.slice(indiceInicio, indiceInicio + itensPorPagina),
        count: cached.totalCount,
      };
    }

    const podeContinuarIncremental = Boolean(
      cacheValido &&
      Array.isArray(cached.baldes) &&
      cached.cursor < cached.baldes.length &&
      (alvoItens - cached.itensOrdenados.length) <= FAST_CAIXA_WINDOW_MAX
    );

    if (!podeContinuarIncremental && alvoItens > FAST_CAIXA_WINDOW_MAX) {
      return null;
    }

    const direcaoBalde = modoOrdem === 'loja' ? 'asc' : direcao;
    const ordenarLote = (itens) => (
      modoOrdem === 'loja'
        ? [...itens].sort((a, b) => compararItensPorColuna(a, b, { coluna: 'loja', direcao, isVideo }))
        : ordenarItensPorCaixa(itens, { direcao, isVideo })
    );

    const buscarValoresBaldes = async (valores, filtroLojaExtra = null) => {
      if (valores.length === 0) return { data: [], error: null };
      const filtrosQuery = filtroLojaExtra
        ? { ...filtros, filtroLoja: filtroLojaExtra }
        : filtros;
      return aplicarFiltrosComuns(from(category).select(colunas), filtrosQuery)
        .in('caixa', valores)
        .range(0, SUPABASE_PAGE_SIZE - 1);
    };

    const buscarLoteBaldes = async (loteBaldes, filtroLojaExtra = null) => {
      const valores = [...new Set(loteBaldes.flatMap((b) => b.valores))];
      return buscarValoresBaldes(valores, filtroLojaExtra);
    };

    const filtrarItensDoLote = (dados, chaveInicio, chaveFim, idsVistos, rankLojaAlvo = null) => {
      const aceitos = [];
      for (const item of dados) {
        if (idsVistos.has(item.id)) continue;
        if (rankLojaAlvo !== null && rankLoja(item?.loja) !== rankLojaAlvo) continue;
        const chaveItem = extrairChaveOrdemCaixa(item?.caixa, item?.loja);
        if (chaveItem.vazia) continue;
        if (
          compararChavesCaixa(chaveItem, chaveInicio, direcaoBalde) >= 0 &&
          compararChavesCaixa(chaveItem, chaveFim, direcaoBalde) <= 0
        ) {
          idsVistos.add(item.id);
          aceitos.push(item);
        }
      }
      return aceitos;
    };

    let baldes;
    let totalCount;
    let itensOrdenados;
    let idsVistos;
    let cursor;
    let rankLojaAlvo = null;
    let filtroLojaExtra = null;

    if (podeContinuarIncremental) {
      baldes = cached.baldes;
      totalCount = cached.totalCount;
      itensOrdenados = [...cached.itensOrdenados];
      idsVistos = new Set(cached.idsVistos);
      cursor = cached.cursor;
      rankLojaAlvo = cached.rankLojaAlvo ?? null;
      filtroLojaExtra = cached.filtroLojaExtra ?? null;
    } else {
      const precisaChecarRank2 = modoOrdem === 'loja' && direcao === 'desc' && !filtros.filtroLoja;
      if (precisaChecarRank2) {
        const probe = from(category).select('id');
        if (typeof probe?.not !== 'function' || typeof probe?.neq !== 'function') {
          return null;
        }
      }

      const spec = paginaAtual === 1 ? obterBaldeEspeculativoInicial(filtros, modoOrdem, direcao) : null;

      const promessaCaixas = Promise.resolve()
        .then(() => getDistinctCaixas(filtros.filtroLoja))
        .catch(() => null);

      const promessaContagem = aplicarFiltrosComuns(
        from(category).select('id', { count: 'exact', head: true }),
        filtros
      );

      const promessaEspeculativa = spec
        ? buscarValoresBaldes(spec.valores, spec.filtroLojaExtra)
        : Promise.resolve(null);

      // Quando Ativos + Inativos estão marcados, busca também as caixas dos inativos em paralelo
      // para garantir que nenhum balde exclusivamente inativo fique de fora.
      const promessaCaixasInativos = filtros.mostrarAtivos && filtros.mostrarInativos
        ? aplicarFiltrosComuns(
            from(category).select('caixa, loja'),
            { ...filtros, mostrarAtivos: false, mostrarInativos: true }
          ).range(0, SUPABASE_PAGE_SIZE - 1)
        : Promise.resolve(null);

      const promessaRank2 = precisaChecarRank2
        ? aplicarFiltrosComuns(from(category).select('id'), filtros)
            .not('loja', 'in', '("Loja 1","Loja 2")')
            .not('loja', 'is', null)
            .neq('loja', '')
            .limit(1)
        : Promise.resolve(null);

      const [caixasBase, resContagem, resEspeculativa, resInativos, resRank2] = await Promise.all([
        promessaCaixas,
        promessaContagem,
        promessaEspeculativa,
        promessaCaixasInativos,
        promessaRank2,
      ]);

      if (resContagem.error) throw resContagem.error;
      totalCount = resContagem.count ?? 0;

      if (totalCount === 0) {
        leadingCaixaCache.set(cacheKey, {
          itensOrdenados: [],
          totalCount: 0,
          completo: true,
          cursor: 0,
          baldes: [],
          idsVistos: new Set(),
          rankLojaAlvo: null,
          filtroLojaExtra: null,
          expiresAt: now() + ORDER_CACHE_TTL_MS,
        });
        return { data: [], count: 0 };
      }

      if (!Array.isArray(caixasBase) || caixasBase.length === 0) return null;

      let caixasCombinadas = caixasBase;
      if (resInativos) {
        if (resInativos.error) throw resInativos.error;
        const dadosInativos = resInativos.data || [];
        if (dadosInativos.length >= SUPABASE_PAGE_SIZE) return null;
        if (dadosInativos.length > 0) {
          caixasCombinadas = [...caixasBase, ...dadosInativos];
        }
      }

      if (precisaChecarRank2) {
        if (resRank2?.error || (resRank2?.data && resRank2.data.length > 0)) {
          return null;
        }
        if (caixasCombinadas.some((c) => rankLoja(c?.loja) === 2)) {
          return null;
        }
      }

      const todosBaldes = agruparBaldesDeCaixas(caixasCombinadas, direcaoBalde);
      if (todosBaldes.length === 0) return null;

      if (modoOrdem === 'loja') {
        if (filtros.filtroLoja) {
          rankLojaAlvo = rankLoja(filtros.filtroLoja);
          baldes = todosBaldes.filter((b) => b.chave.rankLoja === rankLojaAlvo);
        } else if (direcao === 'asc') {
          rankLojaAlvo = 0;
          filtroLojaExtra = 'Loja 1';
          baldes = todosBaldes.filter((b) => b.chave.rankLoja === 0);
        } else {
          rankLojaAlvo = 1;
          filtroLojaExtra = 'Loja 2';
          baldes = todosBaldes.filter((b) => b.chave.rankLoja === 1);
        }
        if (baldes.length === 0) return null;
      } else {
        baldes = todosBaldes;
      }

      itensOrdenados = [];
      idsVistos = new Set();
      cursor = 0;

      if (
        spec &&
        resEspeculativa &&
        !resEspeculativa.error &&
        baldeCobertoPorEspeculacao(baldes[0], spec)
      ) {
        const dadosSpec = resEspeculativa.data || [];
        if (dadosSpec.length < SUPABASE_PAGE_SIZE) {
          const aceitos = filtrarItensDoLote(dadosSpec, baldes[0].chave, baldes[0].chave, idsVistos, rankLojaAlvo);
          itensOrdenados.push(...ordenarLote(aceitos));
          cursor = 1;

          const completo = modoOrdem === 'caixa' && cursor >= baldes.length && itensOrdenados.length === totalCount;
          if (itensOrdenados.length >= alvoItens || completo) {
            leadingCaixaCache.set(cacheKey, {
              itensOrdenados,
              totalCount,
              completo,
              cursor,
              baldes,
              idsVistos,
              rankLojaAlvo,
              filtroLojaExtra,
              expiresAt: now() + ORDER_CACHE_TTL_MS,
            });
            return {
              data: itensOrdenados.slice(indiceInicio, indiceInicio + itensPorPagina),
              count: totalCount,
            };
          }

          if (totalCount <= SUPABASE_PAGE_SIZE) {
            return null;
          }
        }
      }
    }

    const faltam = alvoItens - itensOrdenados.length;
    const primeiroTamanho =
      baldes[cursor]?.chave?.grupo === 1
        ? 2
        : faltam <= itensPorPagina
          ? 1
          : 2;
    const tamanhosLote = [primeiroTamanho, 3, 6];

    for (let tentativa = 0; tentativa < tamanhosLote.length && cursor < baldes.length; tentativa++) {
      let tamanho = Math.min(tamanhosLote[tentativa], baldes.length - cursor);
      let loteBaldes = baldes.slice(cursor, cursor + tamanho);

      const resLote = await buscarLoteBaldes(loteBaldes, filtroLojaExtra);
      if (resLote.error) throw resLote.error;
      let dadosLote = resLote.data || [];

      // Se um lote multi-caixa atingiu o teto de 1000 linhas, tenta apenas 1 caixa por vez.
      if (dadosLote.length >= SUPABASE_PAGE_SIZE && tamanho > 1) {
        tamanho = 1;
        loteBaldes = baldes.slice(cursor, cursor + 1);
        const resUnico = await buscarLoteBaldes(loteBaldes, filtroLojaExtra);
        if (resUnico.error) throw resUnico.error;
        dadosLote = resUnico.data || [];
      }

      if (dadosLote.length >= SUPABASE_PAGE_SIZE) {
        return null;
      }

      const chaveInicio = loteBaldes[0].chave;
      const chaveFim = loteBaldes[loteBaldes.length - 1].chave;
      const aceitos = filtrarItensDoLote(dadosLote, chaveInicio, chaveFim, idsVistos, rankLojaAlvo);
      if (aceitos.length > 0) {
        itensOrdenados.push(...ordenarLote(aceitos));
      }
      cursor += tamanho;

      const completo = modoOrdem === 'caixa' && cursor >= baldes.length && itensOrdenados.length === totalCount;
      if (itensOrdenados.length >= alvoItens || completo) {
        leadingCaixaCache.set(cacheKey, {
          itensOrdenados,
          totalCount,
          completo,
          cursor,
          baldes,
          idsVistos,
          rankLojaAlvo,
          filtroLojaExtra,
          expiresAt: now() + ORDER_CACHE_TTL_MS,
        });
        return {
          data: itensOrdenados.slice(indiceInicio, indiceInicio + itensPorPagina),
          count: totalCount,
        };
      }

      // Para categorias/filtros pequenos (<= 1000 itens), 1 única query direta é melhor que varrer baldes vazios.
      if (totalCount <= SUPABASE_PAGE_SIZE) {
        return null;
      }
    }

    return null;
  }

  async function fetchUnicoFiltroOrdenado(
    category,
    colunas,
    filtros,
    modoOrdem,
    direcao,
    isVideo,
    paginaAtual,
    itensPorPagina,
    forceRefresh = false
  ) {
    const cacheKey = buildOrderCacheKey(category, filtros, modoOrdem, direcao);
    const cached = !forceRefresh ? leadingCaixaCache.get(cacheKey) : null;
    if (cached && cached.expiresAt > now() && cached.completo) {
      const indiceInicio = (paginaAtual - 1) * itensPorPagina;
      return {
        data: cached.itensOrdenados.slice(indiceInicio, indiceInicio + itensPorPagina),
        count: cached.totalCount,
      };
    }

    const consulta = (inicio) =>
      aplicarFiltrosComuns(
        from(category).select(colunas, inicio === 0 ? { count: 'exact' } : undefined),
        filtros
      )
        .order('id', { ascending: true })
        .range(inicio, inicio + SUPABASE_PAGE_SIZE - 1);

    const primeira = await consulta(0);
    if (primeira.error) throw primeira.error;

    let linhas = primeira.data || [];
    const total = primeira.count ?? linhas.length;

    const restantes = [];
    for (let inicio = SUPABASE_PAGE_SIZE; inicio < total; inicio += SUPABASE_PAGE_SIZE) {
      restantes.push(consulta(inicio));
    }

    for (const res of await Promise.all(restantes)) {
      if (res.error) throw res.error;
      linhas = linhas.concat(res.data || []);
    }

    const ordenados = modoOrdem === 'loja'
      ? [...linhas].sort((a, b) => compararItensPorColuna(a, b, { coluna: 'loja', direcao, isVideo }))
      : ordenarItensPorCaixa(linhas, { direcao, isVideo });

    leadingCaixaCache.set(cacheKey, {
      itensOrdenados: ordenados,
      totalCount: ordenados.length,
      completo: true,
      cursor: 0,
      baldes: null,
      idsVistos: null,
      rankLojaAlvo: null,
      filtroLojaExtra: null,
      expiresAt: now() + ORDER_CACHE_TTL_MS,
    });

    const indiceInicio = (paginaAtual - 1) * itensPorPagina;
    return {
      data: ordenados.slice(indiceInicio, indiceInicio + itensPorPagina),
      count: ordenados.length,
    };
  }

  async function fetchIdsOrdenadosEmMemoria(category, filtros, modoOrdem, direcao, isVideo, forceRefresh = false) {
    const cacheKey = buildOrderCacheKey(category, filtros, modoOrdem, direcao);

    const cached = ordemIdsCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > now()) {
      return cached.ids;
    }

    const colunasLeves = isVideo ? 'id, loja, caixa, titulo' : 'id, loja, caixa, titulo, artista';
    const consulta = (inicio) =>
      aplicarFiltrosComuns(
        from(category).select(colunasLeves, inicio === 0 ? { count: 'exact' } : undefined),
        filtros
      )
        .order('id', { ascending: true })
        .range(inicio, inicio + SUPABASE_PAGE_SIZE - 1);

    const primeira = await consulta(0);
    if (primeira.error) throw primeira.error;

    let linhas = primeira.data || [];
    const total = primeira.count ?? linhas.length;

    const restantes = [];
    for (let inicio = SUPABASE_PAGE_SIZE; inicio < total; inicio += SUPABASE_PAGE_SIZE) {
      restantes.push(consulta(inicio));
    }

    for (const res of await Promise.all(restantes)) {
      if (res.error) throw res.error;
      linhas = linhas.concat(res.data || []);
    }

    const ordenados = modoOrdem === 'loja'
      ? [...linhas].sort((a, b) => compararItensPorColuna(a, b, { coluna: 'loja', direcao, isVideo }))
      : ordenarItensPorCaixa(linhas, { direcao, isVideo });
    const ids = ordenados.map((item) => item.id);

    ordemIdsCache.set(cacheKey, {
      ids,
      expiresAt: now() + ORDER_CACHE_TTL_MS,
    });

    return ids;
  }

  async function fetchTodosItensBusca(category, colunas, filtros, effectiveWords, isVideo) {
    const consulta = (inicio, comContagem = false) => {
      let q = aplicarFiltrosComuns(
        from(category).select(colunas, comContagem ? { count: 'exact' } : undefined),
        filtros
      );
      q = aplicarFiltroBuscaSql(q, effectiveWords, isVideo);
      return q
        .order('id', { ascending: true })
        .range(inicio, inicio + SUPABASE_PAGE_SIZE - 1);
    };

    // Evita count exact na 1ª página: 99% das buscas retornam < 1000 linhas em 1 única query leve.
    const primeira = await consulta(0, false);
    if (primeira.error) throw primeira.error;

    let linhas = primeira.data || [];
    if (linhas.length < SUPABASE_PAGE_SIZE) {
      return linhas;
    }

    const segunda = await consulta(SUPABASE_PAGE_SIZE, true);
    if (segunda.error) throw segunda.error;

    const dadosSegunda = segunda.data || [];
    linhas = linhas.concat(dadosSegunda);
    if (dadosSegunda.length < SUPABASE_PAGE_SIZE) {
      return linhas;
    }

    const total = Math.min(segunda.count ?? linhas.length, SEARCH_MAX_ROWS);
    const restantes = [];
    for (let inicio = SUPABASE_PAGE_SIZE * 2; inicio < total; inicio += SUPABASE_PAGE_SIZE) {
      restantes.push(consulta(inicio, false));
    }

    for (const res of await Promise.all(restantes)) {
      if (res.error) throw res.error;
      linhas = linhas.concat(res.data || []);
    }

    return linhas;
  }

  async function fetchItems(category, {
    pagina = 1,
    itensPorPagina = 50,
    filtroCaixa = '',
    filtroLoja = '',
    busca = '',
    mostrarAtivos = true,
    mostrarInativos = false,
    ordenarColuna = null,
    ordenarDirecao = null,
    forceRefresh = false,
  } = {}) {
    if (!mostrarAtivos && !mostrarInativos) {
      return { data: [], count: 0 };
    }

    const paginaAtual = Number.isInteger(Number(pagina)) && Number(pagina) >= 1 ? Number(pagina) : 1;
    const isVideo = isVideoCategory(category);

    let colunas = 'id, titulo, preco, ativo, loja, observacao, caixa, ano, capa_url, condicoes';
    if (!isVideo) colunas += ', artista';

    const filtros = {
      mostrarAtivos,
      mostrarInativos,
      filtroCaixa: String(filtroCaixa ?? '').trim(),
      filtroLoja: String(filtroLoja ?? '').trim(),
    };

    const buscaLimpa = typeof busca === 'string' ? busca.trim() : '';
    const ordenacao = normalizarOrdenacao(ordenarColuna, ordenarDirecao, isVideo);
    const ordemPorCaixaPadrao = !ordenacao.valida && category === 'discos';
    const ordemPorCaixaExplicita = ordenacao.valida && ordenacao.coluna === 'caixa';
    const ordemPorLojaExplicita = ordenacao.valida && ordenacao.coluna === 'loja';
    const usarOrdemEmMemoriaSemBusca = ordemPorCaixaPadrao || ordemPorCaixaExplicita || ordemPorLojaExplicita;

    // Com busca: busca paginada até SEARCH_MAX_ROWS (evitando teto de 1000 linhas do Supabase),
    // filtra tokens e ordena em memória com regras consistentes para TODOS os modos.
    if (buscaLimpa) {
      const tokensBusca = extractSearchTokens(buscaLimpa);
      if (tokensBusca.effectiveWords.length === 0) {
        return { data: [], count: 0 };
      }

      const dadosBrutos = await fetchTodosItensBusca(
        category,
        colunas,
        filtros,
        tokensBusca.effectiveWords,
        isVideo
      );
      let itensFiltrados = filtrarItensPorTokens(dadosBrutos, tokensBusca.effectiveWords, isVideo);

      if (ordemPorCaixaExplicita) {
        itensFiltrados = ordenarItensPorCaixa(itensFiltrados, {
          direcao: ordenacao.direcao,
          isVideo,
        });
      } else if (ordenacao.valida) {
        itensFiltrados = [...itensFiltrados].sort((itemA, itemB) =>
          compararItensPorColuna(itemA, itemB, {
            coluna: ordenacao.coluna,
            direcao: ordenacao.direcao,
            isVideo,
          })
        );
      } else {
        // Ordem padrão na busca: Loja 1 primeiro, depois Loja 2, depois demais;
        // dentro de cada loja ordena por relevância e desempata por caixa (discos) ou artista/título.
        const pontuar = createRelevanceScorer(tokensBusca, isVideo);
        const pontuacoes = new Map(itensFiltrados.map((item) => [item, pontuar(item)]));
        itensFiltrados = [...itensFiltrados].sort((itemA, itemB) => {
          const diffLoja = rankLojaDoItem(itemA) - rankLojaDoItem(itemB);
          if (diffLoja !== 0) return diffLoja;

          const diffScore = pontuacoes.get(itemB) - pontuacoes.get(itemA);
          if (diffScore !== 0) return diffScore;

          if (category === 'discos') {
            return compararItensPorCaixa(itemA, itemB, { direcao: 'asc', isVideo });
          }
          return compararDesempatePadrao(itemA, itemB, isVideo);
        });
      }

      const indiceInicio = (paginaAtual - 1) * itensPorPagina;
      const itensPaginados = itensFiltrados.slice(indiceInicio, indiceInicio + itensPorPagina);
      return { data: itensPaginados, count: itensFiltrados.length };
    }

    // Sem busca: ordenação natural por caixa ou lógica por loja considera o conjunto todo antes de paginar.
    if (usarOrdemEmMemoriaSemBusca) {
      const modoOrdem = ordemPorLojaExplicita ? 'loja' : 'caixa';
      const direcao = (ordemPorCaixaExplicita || ordemPorLojaExplicita) ? ordenacao.direcao : 'asc';
      const cacheKey = buildOrderCacheKey(category, filtros, modoOrdem, direcao);
      const temIdsEmCache = !forceRefresh && ordemIdsCache.has(cacheKey) && ordemIdsCache.get(cacheKey).expiresAt > now();

      // Caminho rápido 1: conjuntos menores (filtro de caixa, somente inativos ou abas menores como CDs/DVDs/VHS)
      // são buscados completos em 1 única ida ao banco e cacheados para paginação instantânea.
      const usarBuscaUnica =
        Boolean(filtros.filtroCaixa) ||
        category !== 'discos' ||
        (!filtros.mostrarAtivos && filtros.mostrarInativos);

      if (!temIdsEmCache && usarBuscaUnica) {
        return fetchUnicoFiltroOrdenado(
          category,
          colunas,
          filtros,
          modoOrdem,
          direcao,
          isVideo,
          paginaAtual,
          itensPorPagina,
          forceRefresh
        );
      }

      // Caminho rápido 2: em discos (ordenado por caixa ou por loja), busca apenas os baldes iniciais
      // em paralelo com a contagem e estende o cursor incrementalmente ao avançar páginas.
      if (!temIdsEmCache && !filtros.filtroCaixa) {
        const paginaRapida = await fetchPaginaPorCaixaRapida(
          category,
          colunas,
          filtros,
          modoOrdem,
          direcao,
          isVideo,
          paginaAtual,
          itensPorPagina,
          forceRefresh
        );
        if (paginaRapida) {
          return paginaRapida;
        }
      }

      const ids = await fetchIdsOrdenadosEmMemoria(category, filtros, modoOrdem, direcao, isVideo, forceRefresh);
      const indiceInicio = (paginaAtual - 1) * itensPorPagina;
      const idsPagina = ids.slice(indiceInicio, indiceInicio + itensPorPagina);

      if (idsPagina.length === 0) {
        return { data: [], count: ids.length };
      }

      let itensBrutos = [];
      for (let i = 0; i < idsPagina.length; i += IN_CLAUSE_CHUNK_SIZE) {
        const loteIds = idsPagina.slice(i, i + IN_CLAUSE_CHUNK_SIZE);
        const { data, error } = await from(category).select(colunas).in('id', loteIds);
        if (error) throw error;
        if (data) itensBrutos = itensBrutos.concat(data);
      }

      const porId = new Map(itensBrutos.map((item) => [item.id, item]));
      const itensPagina = idsPagina.filter((id) => porId.has(id)).map((id) => porId.get(id));
      return { data: itensPagina, count: ids.length };
    }

    let query = aplicarFiltrosComuns(from(category).select(colunas, { count: 'exact' }), filtros);

    if (ordenacao.valida) {
      const crescente = ordenacao.direcao === 'asc';
      query = query.order(ordenacao.coluna, { ascending: crescente, nullsFirst: false });
      if (!isVideo && ordenacao.coluna !== 'artista') {
        query = query.order('artista', { ascending: true, nullsFirst: false });
      }
      if (ordenacao.coluna !== 'titulo') {
        query = query.order('titulo', { ascending: true, nullsFirst: false });
      }
      query = query.order('id', { ascending: true });
    } else {
      if (!isVideo) query = query.order('artista', { ascending: true, nullsFirst: false });
      query = query.order('titulo', { ascending: true, nullsFirst: false });
      query = query.order('id', { ascending: true });
    }

    query = query.range((paginaAtual - 1) * itensPorPagina, paginaAtual * itensPorPagina - 1);

    const { data: dadosBrutos, count, error } = await query;
    if (error) throw error;

    return { data: dadosBrutos || [], count: count || 0 };
  }

  return {
    fetchItems,
    invalidateOrderCache,
  };
}
