import { useState, useEffect, useCallback, useRef } from 'react';
import { itemService } from '@/services/itemService';
import { PAGINATION } from '@/constants/config';
import { COLUNAS_ORDENACAO_PERMITIDAS, isVideoCategory } from '@/services/catalogFetchService.mjs';

const getStorageItem = (key, defaultValue) => {
  if (typeof window === 'undefined') return defaultValue;
  const saved = sessionStorage.getItem(`catalog_${key}`);
  if (saved !== null) {
    try {
      return JSON.parse(saved);
    } catch (e) {
      return saved;
    }
  }
  return defaultValue;
};

const sanitizarOrdenacao = (coluna, direcao, tab) => {
  const dirValida = direcao === 'asc' || direcao === 'desc' ? direcao : null;
  if (!dirValida || typeof coluna !== 'string' || !COLUNAS_ORDENACAO_PERMITIDAS.has(coluna)) {
    return { coluna: null, direcao: null };
  }
  if (isVideoCategory(tab) && coluna === 'artista') {
    return { coluna: null, direcao: null };
  }
  return { coluna, direcao: dirValida };
};

export function useCatalog(initialCategory = 'discos', { initialLoja = null } = {}) {
  const [activeTab, setActiveTab] = useState(() => getStorageItem('activeTab', initialCategory));
  const [itens, setItens] = useState([]);
  const [total, setTotal] = useState(0);
  const [pagina, setPagina] = useState(() => getStorageItem('pagina', 1));
  const [filtroCaixa, setFiltroCaixa] = useState(() => getStorageItem('filtroCaixa', ''));
  const [filtroLoja, setFiltroLoja] = useState(() =>
    initialLoja ? initialLoja : getStorageItem('filtroLoja', '')
  );
  const [busca, setBusca] = useState(() => getStorageItem('busca', ''));
  const [mostrarAtivos, setMostrarAtivos] = useState(() => getStorageItem('mostrarAtivos', true));
  const [mostrarInativos, setMostrarInativos] = useState(() => getStorageItem('mostrarInativos', false));
  const [ordenarColuna, setOrdenarColuna] = useState(() => {
    const tab = getStorageItem('activeTab', initialCategory);
    const col = getStorageItem('ordenarColuna', null);
    const dir = getStorageItem('ordenarDirecao', null);
    return sanitizarOrdenacao(col, dir, tab).coluna;
  });
  const [ordenarDirecao, setOrdenarDirecao] = useState(() => {
    const tab = getStorageItem('activeTab', initialCategory);
    const col = getStorageItem('ordenarColuna', null);
    const dir = getStorageItem('ordenarDirecao', null);
    return sanitizarOrdenacao(col, dir, tab).direcao;
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const requestIdRef = useRef(0);
  const prevBuscaRef = useRef(busca);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('catalog_activeTab', JSON.stringify(activeTab));
      sessionStorage.setItem('catalog_pagina', JSON.stringify(pagina));
      sessionStorage.setItem('catalog_filtroCaixa', JSON.stringify(filtroCaixa));
      sessionStorage.setItem('catalog_filtroLoja', JSON.stringify(filtroLoja));
      sessionStorage.setItem('catalog_busca', JSON.stringify(busca));
      sessionStorage.setItem('catalog_mostrarAtivos', JSON.stringify(mostrarAtivos));
      sessionStorage.setItem('catalog_mostrarInativos', JSON.stringify(mostrarInativos));
      sessionStorage.setItem('catalog_ordenarColuna', JSON.stringify(ordenarColuna));
      sessionStorage.setItem('catalog_ordenarDirecao', JSON.stringify(ordenarDirecao));
    }
  }, [activeTab, pagina, filtroCaixa, filtroLoja, busca, mostrarAtivos, mostrarInativos, ordenarColuna, ordenarDirecao]);

  const fetchCatalogItems = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const { data, count } = await itemService.fetchItems(activeTab, {
        pagina,
        itensPorPagina: PAGINATION.ITEMS_PER_PAGE,
        filtroCaixa,
        filtroLoja,
        busca,
        mostrarAtivos,
        mostrarInativos,
        ordenarColuna,
        ordenarDirecao
      });
      if (requestId !== requestIdRef.current) return;
      setItens(data || []);
      setTotal(count || 0);
      setError(null);
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      console.error("Erro ao buscar itens:", error);
      setItens([]);
      setTotal(0);
      setError('Não foi possível carregar o estoque. Verifique a conexão e tente novamente.');
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [activeTab, pagina, filtroCaixa, filtroLoja, busca, mostrarAtivos, mostrarInativos, ordenarColuna, ordenarDirecao]);

  useEffect(() => {
    const buscaMudou = prevBuscaRef.current !== busca;

    // Aplica debounce apenas ao digitar busca; carga inicial, paginação, filtros e limpeza rodam na hora.
    if (buscaMudou && typeof busca === 'string' && busca.trim()) {
      const delay = setTimeout(() => {
        prevBuscaRef.current = busca;
        fetchCatalogItems();
      }, 250);

      return () => clearTimeout(delay);
    }

    prevBuscaRef.current = busca;
    fetchCatalogItems();
  }, [fetchCatalogItems, busca]);

  // Seletor "Ordenar" dos filtros: coluna e direção de uma vez (null volta à ordem padrão).
  const definirOrdenacao = (coluna, direcao) => {
    const { coluna: colLimpa, direcao: dirLimpa } = sanitizarOrdenacao(coluna, direcao, activeTab);
    setOrdenarColuna(colLimpa);
    setOrdenarDirecao(dirLimpa);
    setPagina(1);
  };

  const toggleOrdenacao = (coluna) => {
    if (!COLUNAS_ORDENACAO_PERMITIDAS.has(coluna)) return;
    if (isVideoCategory(activeTab) && coluna === 'artista') return;
    if (ordenarColuna === coluna) {
      if (ordenarDirecao === 'asc') setOrdenarDirecao('desc');
      else {
        setOrdenarColuna(null);
        setOrdenarDirecao(null);
      }
    } else {
      setOrdenarColuna(coluna);
      setOrdenarDirecao('asc');
    }
    setPagina(1);
  };

  const changeTab = (newTab) => {
    if (newTab === activeTab) return;

    // Salva o estado da aba atual para restaurar se o usuário voltar
    try {
      const tabMemory = JSON.parse(sessionStorage.getItem('catalog_tab_memory') || '{}');
      tabMemory[activeTab] = {
        pagina,
        filtroCaixa,
        busca,
        ordenarColuna,
        ordenarDirecao
      };
      sessionStorage.setItem('catalog_tab_memory', JSON.stringify(tabMemory));

      // Restaura o estado anterior da nova aba se já tiver sido visitada
      const savedNewTab = tabMemory[newTab];
      if (savedNewTab) {
        const ordemRestaurada = sanitizarOrdenacao(savedNewTab.ordenarColuna, savedNewTab.ordenarDirecao, newTab);
        setPagina(savedNewTab.pagina || 1);
        setFiltroCaixa(savedNewTab.filtroCaixa || '');
        setBusca(savedNewTab.busca || '');
        setOrdenarColuna(ordemRestaurada.coluna);
        setOrdenarDirecao(ordemRestaurada.direcao);
      } else {
        setPagina(1);
        setFiltroCaixa('');
        setBusca('');
        setOrdenarColuna(null);
        setOrdenarDirecao(null);
      }
    } catch (e) {
      setPagina(1);
      setFiltroCaixa('');
      setBusca('');
      setOrdenarColuna(null);
      setOrdenarDirecao(null);
    }

    // Limpa itens/total antes de trocar a aba para evitar renders intermediários com o `tipo` novo.
    setItens([]);
    setTotal(0);
    setLoading(true);
    setActiveTab(newTab);
  };

  const refresh = useCallback(() => {
    itemService.invalidateOrderCache?.();
    return fetchCatalogItems();
  }, [fetchCatalogItems]);

  return {
    activeTab,
    changeTab,
    itens,
    total,
    pagina,
    setPagina,
    filtroCaixa,
    setFiltroCaixa: (val) => { setFiltroCaixa(val); setPagina(1); },
    filtroLoja,
    setFiltroLoja: (val) => { setFiltroLoja(val); setPagina(1); },
    busca,
    setBusca: (val) => { setBusca(val); setPagina(1); },
    mostrarAtivos,
    setMostrarAtivos: (val) => { setMostrarAtivos(val); setPagina(1); },
    mostrarInativos,
    setMostrarInativos: (val) => { setMostrarInativos(val); setPagina(1); },
    ordenarColuna,
    ordenarDirecao,
    toggleOrdenacao,
    definirOrdenacao,
    loading,
    error,
    refresh,
    setItens,
    setTotal
  };
}
