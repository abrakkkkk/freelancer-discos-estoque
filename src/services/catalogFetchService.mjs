import {
  removeAcentos,
  extractSearchTokens,
  createRelevanceScorer,
  accentInsensitivePattern,
  ehAnoDaBusca,
  bateAnoDoItem,
} from '../utils/stringUtils.js';
import { compararItensPorCaixa, ordenarItensPorCaixa } from '../utils/caixaSort.mjs';

const SUPABASE_PAGE_SIZE = 1000;
const IN_CLAUSE_CHUNK_SIZE = 500;
const ORDER_CACHE_TTL_MS = 60 * 1000;

export const isVideoCategory = (category) => category === 'dvds' || category === 'vhs';

/**
 * Aplica filtros de caixa na query Supabase suportando variações de Loja 1 e Loja 2.
 */
export function aplicarFiltroCaixaNaQuery(query, filtroCaixa) {
  const valor = String(filtroCaixa ?? '').trim();
  if (!valor) return query;

  const matchSufixoB = valor.match(/^(?:caixa|c)?\s*(\d+)\s*b$/i);
  const matchNumeroPuro = valor.match(/^(?:caixa|c)?\s*(\d+)$/i);

  if (matchSufixoB) {
    const numero = matchSufixoB[1];
    return query.in('caixa', [`Caixa ${numero}B`, `Caixa ${numero}b`, `${numero}B`, `${numero}b`]);
  }

  if (matchNumeroPuro) {
    const numero = matchNumeroPuro[1];
    return query.in('caixa', [numero, `Caixa ${numero}`]);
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

function aplicarFiltroBuscaSql(query, effectiveWords, isVideo) {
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

function filtrarItensPorTokens(itens, effectiveWords, isVideo) {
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

/**
 * Cria o serviço de leitura/ordenação do catálogo com injeção da função `from`.
 */
export function createCatalogFetchService({ from, now = () => Date.now() }) {
  const ordemCaixasCache = new Map();

  function invalidateOrderCache() {
    ordemCaixasCache.clear();
  }

  async function fetchIdsEmOrdemPorCaixa(category, filtros, direcao, isVideo, forceRefresh = false) {
    const cacheKey = [
      category,
      filtros.filtroCaixa,
      filtros.filtroLoja,
      filtros.mostrarAtivos,
      filtros.mostrarInativos,
      direcao,
    ].join('|');

    const cached = ordemCaixasCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > now()) {
      return cached.ids;
    }

    const colunasLeves = isVideo ? 'id, loja, caixa, titulo' : 'id, loja, caixa, titulo, artista';
    const consulta = (inicio) =>
      aplicarFiltrosComuns(from(category).select(colunasLeves, { count: 'exact' }), filtros)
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

    const ordenados = ordenarItensPorCaixa(linhas, { direcao, isVideo });
    const ids = ordenados.map((item) => item.id);

    ordemCaixasCache.set(cacheKey, {
      ids,
      expiresAt: now() + ORDER_CACHE_TTL_MS,
    });

    return ids;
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
    const ordenacaoValida = Boolean(
      ordenarColuna && (ordenarDirecao === 'asc' || ordenarDirecao === 'desc')
    );
    const ordemPorCaixaPadrao = !ordenacaoValida && category === 'discos';
    const ordemPorCaixaExplicita = ordenacaoValida && ordenarColuna === 'caixa';
    const usarOrdemPorCaixa = ordemPorCaixaPadrao || ordemPorCaixaExplicita;

    // Sem busca: ordenação natural por caixa precisa considerar todo o conjunto antes de paginar.
    if (!buscaLimpa && usarOrdemPorCaixa) {
      const direcaoCaixa = ordemPorCaixaExplicita ? ordenarDirecao : 'asc';
      const ids = await fetchIdsEmOrdemPorCaixa(category, filtros, direcaoCaixa, isVideo, forceRefresh);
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

    if (ordenacaoValida && !ordemPorCaixaExplicita) {
      const crescente = ordenarDirecao === 'asc';
      const colunaReal = isVideo && ordenarColuna === 'artista' ? 'titulo' : ordenarColuna;
      query = query.order(colunaReal, { ascending: crescente, nullsFirst: crescente });
    } else if (ordemPorCaixaExplicita) {
      query = query.order('id', { ascending: true });
    } else {
      if (!isVideo) query = query.order('artista');
      query = query.order('titulo');
    }

    let tokensBusca = null;
    if (buscaLimpa) {
      tokensBusca = extractSearchTokens(buscaLimpa);
      query = aplicarFiltroBuscaSql(query, tokensBusca.effectiveWords, isVideo).limit(5000);
    } else {
      query = query.range((paginaAtual - 1) * itensPorPagina, paginaAtual * itensPorPagina - 1);
    }

    const { data: dadosBrutos, count, error } = await query;
    if (error) throw error;

    let itensFiltrados = dadosBrutos || [];

    if (buscaLimpa && tokensBusca) {
      itensFiltrados = filtrarItensPorTokens(itensFiltrados, tokensBusca.effectiveWords, isVideo);

      if (ordemPorCaixaExplicita) {
        itensFiltrados = ordenarItensPorCaixa(itensFiltrados, {
          direcao: ordenarDirecao,
          isVideo,
        });
      } else if (!ordenacaoValida) {
        const pontuar = createRelevanceScorer(tokensBusca, isVideo);
        const pontuacoes = new Map(itensFiltrados.map((item) => [item, pontuar(item)]));
        itensFiltrados.sort((itemA, itemB) => {
          const diffScore = pontuacoes.get(itemB) - pontuacoes.get(itemA);
          if (diffScore !== 0) return diffScore;
          if (category === 'discos') {
            return compararItensPorCaixa(itemA, itemB, { direcao: 'asc', isVideo });
          }
          return 0;
        });
      }

      const indiceInicio = (paginaAtual - 1) * itensPorPagina;
      const itensPaginados = itensFiltrados.slice(indiceInicio, indiceInicio + itensPorPagina);
      return { data: itensPaginados, count: itensFiltrados.length };
    }

    return { data: itensFiltrados, count: count || 0 };
  }

  return {
    fetchItems,
    invalidateOrderCache,
  };
}
