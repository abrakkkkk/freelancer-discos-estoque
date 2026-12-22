'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import { MdLayers } from "react-icons/md";
import { FiSearch, FiCheck } from 'react-icons/fi';
import { IoCamera, IoClose } from 'react-icons/io5';
import { useCaixas } from '@/hooks/useCaixas';
import { itemService } from '@/services/itemService';
import { movimentacaoService } from '@/services/movimentacaoService';
import { supabase } from '@/lib/supabase';
import CategoryTabs from '@/components/CategoryTabs';
import CatalogPagination from '@/components/CatalogPagination';
import AlertMessage from '@/components/AlertMessage';
import ConfirmModal from '@/components/ConfirmModal';
import { CATEGORY_IDS, STORE_OPTIONS, getStoreColor, getStoreBadgeColor } from '@/constants/config';
import { extractSearchTokens, formatCaixa, normalizeCaixa } from '@/utils/stringUtils';
import {
  aplicarFiltroCaixaNaQuery,
  aplicarFiltroBuscaSql,
  filtrarItensPorTokens,
} from '@/services/catalogFetchService.mjs';
import { useUndo } from '@/contexts/UndoContext';
import SuccessModal from '@/components/SuccessModal';
import { useStore } from '@/contexts/StoreContext';
import { useTouchGuardTap } from '@/hooks/useTouchGuardTap';

const CoverScannerModal = dynamic(() => import('@/components/CoverScannerModal'), { ssr: false });

/**
 * Utilitários de persistência de sessão para o módulo de Lote
 */
const loteStorage = {
  get(key, defaultValue) {
    if (typeof window === 'undefined') return defaultValue;
    try {
      const savedItem = sessionStorage.getItem(`lote_${key}`);
      return savedItem !== null ? JSON.parse(savedItem) : defaultValue;
    } catch {
      return defaultValue;
    }
  },
  set(key, value) {
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.setItem(`lote_${key}`, JSON.stringify(value));
    } catch (error) {
      console.warn(`Erro ao salvar lote_${key} no sessionStorage:`, error);
    }
  },
  remove(key) {
    if (typeof window === 'undefined') return;
    sessionStorage.removeItem(`lote_${key}`);
  },
  clearFormDraft() {
    this.remove('novaLocalizacao');
    this.remove('lojaDestino');
  },
  clearSelection() {
    this.remove('selecionados');
    this.remove('selecionadosData');
  }
};

function LoteCardRow({
  item,
  isItemSelecionado,
  toggleSelecionar,
  isVideo,
  activeStore,
}) {
  const touchProps = useTouchGuardTap(() => {
    toggleSelecionar(item.id);
  });

  const edicaoTag = item.observacao?.match(/^\[([^\]]+)\]/)?.[1] || null;
  const edicaoTemAno = Boolean(
    edicaoTag && (
      /\b(19\d{2}|20\d{2})\b/.test(edicaoTag) ||
      (item.ano && edicaoTag.includes(String(item.ano).trim()))
    )
  );
  const metaLote = [edicaoTag, !edicaoTemAno && item.ano].filter(Boolean).join(' · ');
  const mostrarLojaLote = !activeStore && item.loja;
  const corLoja = getStoreBadgeColor(item.loja);

  return (
    <tr
      key={item.id}
      {...touchProps}
      className={`lote-card ${isItemSelecionado ? 'lote-card-selected' : ''}`}
      style={{ opacity: item.ativo === false ? 0.6 : 1, cursor: 'pointer' }}
    >
      <td data-label="Selecionar" className="lote-card-select-col">
        <div className={`lote-checkbox-custom ${isItemSelecionado ? 'checked' : ''}`}>
          <input
            type="checkbox"
            checked={isItemSelecionado}
            onChange={() => {}}
            onClick={(e) => {
              e.stopPropagation();
              toggleSelecionar(item.id);
            }}
            aria-label={`Selecionar ${item.titulo || 'item'}`}
            className="lote-checkbox-input"
          />
          {isItemSelecionado && <FiCheck size={10} color="#ffffff" strokeWidth={3.5} />}
        </div>
      </td>

      {/* Card Info Mobile (estilo novo padronizado com o catálogo) */}
      <td data-label="Info" className="cell-disco-info lote-cell-info">
        <div className="disco-header-row lote-header-row">
          <span className="disco-titulo">{item.titulo || <span className="text-empty">—</span>}</span>
        </div>
        {!isVideo && item.artista && (
          <span className="disco-artista">{item.artista}</span>
        )}
        {(metaLote || item.ativo === false) && (
          <span className="disco-meta">
            {metaLote && (
              <span className="disco-meta-texto">
                {edicaoTag && <span className="edicao-dot" aria-hidden="true" />}
                {metaLote}
              </span>
            )}
            {item.ativo === false && <span className="disco-status-inativo">Inativo</span>}
          </span>
        )}
        <div className="disco-valores-row lote-valores-row">
          <span className="disco-valor-preco">
            {item.preco ? `R$ ${Number(item.preco).toFixed(2).replace('.', ',')}` : <span className="text-empty">—</span>}
          </span>
          {(item.caixa || mostrarLojaLote) && (
            <span className="disco-local" style={corLoja ? { '--loja-cor': corLoja } : undefined}>
              {[item.caixa && formatCaixa(item.caixa, item.loja), mostrarLojaLote && item.loja].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
      </td>

      {/* Células mantidas no DOM para renderização Desktop */}
      <td data-label="Local" className="desktop-only cell-desktop-col">{formatCaixa(item.caixa, item.loja)}</td>
      {!isVideo && (
        <td data-label="Artista" className={`desktop-only cell-desktop-col ${!item.artista ? 'empty-artist' : ''}`}>
          {item.artista || <span className="text-empty">—</span>}
        </td>
      )}
      <td data-label="Título" className="desktop-only cell-desktop-col">{item.titulo || <span className="text-empty">—</span>}</td>
      {!activeStore && (
        <td data-label="Loja" className="desktop-only cell-desktop-col">
          {item.loja ? (
            <span className={`cell-desktop-loja ${item.loja === 'Loja 1' ? 'loja-badge-1' : item.loja === 'Loja 2' ? 'loja-badge-2' : 'loja-badge-anexo'}`} style={{ whiteSpace: 'nowrap' }}>
              {item.loja}
            </span>
          ) : (
            <span className="text-empty">—</span>
          )}
        </td>
      )}
      <td data-label="Preço" className="desktop-only cell-desktop-col cell-desktop-preco" style={{ whiteSpace: 'nowrap' }}>
        {item.preco ? `R$ ${Number(item.preco).toFixed(2).replace('.', ',')}` : <span className="text-empty">—</span>}
      </td>
      <td data-label="Status" className="desktop-only cell-desktop-col">
        <span className={`badge ${item.ativo !== false ? 'badge-entrada' : 'badge-saida'}`}>
          {item.ativo !== false ? 'Ativo' : 'Inativo'}
        </span>
      </td>
    </tr>
  );
}

export default function AcoesEmLote() {
  const { activeStore } = useStore();
  const { registerUndo } = useUndo();

  // Estados principais de navegação e filtros
  const [activeTab, setActiveTab] = useState(() => loteStorage.get('activeTab', CATEGORY_IDS.DISCOS));
  const [caixaSelecionada, setCaixaSelecionada] = useState(() => loteStorage.get('caixaSelecionada', ''));
  const [filtroLoja, setFiltroLoja] = useState(activeStore || '');
  const [busca, setBusca] = useState(() => loteStorage.get('busca', ''));
  const [buscaDebounced, setBuscaDebounced] = useState(() => loteStorage.get('busca', ''));

  // Carregamento de caixas disponíveis para filtro
  const { caixas: listaCaixasFiltro } = useCaixas(filtroLoja || activeStore);

  // Estados de listagem e seleção
  const [itens, setItens] = useState([]);
  const [pagina, setPagina] = useState(1);
  const [previaSemFiltro, setPreviaSemFiltro] = useState(false);
  const [selecionados, setSelecionados] = useState(() => loteStorage.get('selecionados', []));
  const [selecionadosData, setSelecionadosData] = useState(() => loteStorage.get('selecionadosData', []));
  const [loading, setLoading] = useState(false);
  const [mensagem, setMensagem] = useState(null);

  // Estados de alteração em lote
  const [novaLocalizacao, setNovaLocalizacao] = useState(() => loteStorage.get('novaLocalizacao', ''));
  const [lojaDestino, setLojaDestino] = useState(() => loteStorage.get('lojaDestino', ''));
  const [modoCustomCaixa, setModoCustomCaixa] = useState(false);
  const { caixas: caixasDestino } = useCaixas(lojaDestino || filtroLoja || activeStore);

  // Estados de confirmação e modais
  const [confirmarExclusao, setConfirmarExclusao] = useState(false);
  const [confirmarExclusaoNaoSelecionados, setConfirmarExclusaoNaoSelecionados] = useState(false);
  const [successModalMessage, setSuccessModalMessage] = useState('');
  const [isCoverScannerOpen, setIsCoverScannerOpen] = useState(false);

  const requestIdRef = useRef(0);
  const prevActiveStoreRef = useRef(activeStore);
  const itensRef = useRef([]);
  const selecionadosCountRef = useRef(0);

  const isVideo = activeTab === CATEGORY_IDS.DVDS || activeTab === CATEGORY_IDS.VHS;

  const limparSelecao = useCallback(() => {
    setSelecionados([]);
    setSelecionadosData([]);
    loteStorage.clearSelection();
  }, []);

  useEffect(() => {
    itensRef.current = itens;
  }, [itens]);

  useEffect(() => {
    selecionadosCountRef.current = selecionados.length;
  }, [selecionados]);

  // Sincronização com loja global ativa e limpeza de seleção ao trocar de loja
  useEffect(() => {
    setFiltroLoja(activeStore || '');
    if (prevActiveStoreRef.current === activeStore) return;
    prevActiveStoreRef.current = activeStore;
    const tinhaSelecao = selecionadosCountRef.current > 0;
    limparSelecao();
    if (tinhaSelecao) {
      setMensagem({ tipo: 'info', texto: 'Seleção limpa ao trocar de loja.' });
    }
  }, [activeStore, limparSelecao]);

  // Debounce para busca de texto (250ms, alinhado ao Catálogo)
  useEffect(() => {
    const timer = setTimeout(() => {
      setBuscaDebounced(busca);
    }, 250);
    return () => clearTimeout(timer);
  }, [busca]);

  // Auto-dismiss para mensagens temporárias de feedback
  useEffect(() => {
    if (!mensagem) return;
    const timer = setTimeout(() => {
      setMensagem(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [mensagem]);

  // Persistência automática do rascunho no sessionStorage
  useEffect(() => {
    loteStorage.set('activeTab', activeTab);
    loteStorage.set('caixaSelecionada', caixaSelecionada);
    loteStorage.set('busca', busca);
    loteStorage.set('selecionados', selecionados);
    loteStorage.set('selecionadosData', selecionadosData);
    loteStorage.set('novaLocalizacao', novaLocalizacao);
    loteStorage.set('lojaDestino', lojaDestino);
  }, [activeTab, caixaSelecionada, busca, selecionados, selecionadosData, novaLocalizacao, lojaDestino]);

  /**
   * Constrói a consulta de itens no banco com paginação .range() e descarte de respostas obsoletas
   */
  const carregarItens = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setPagina(1);
    setMensagem((prev) => (prev?.tipo === 'error' ? null : prev));

    try {
      const PAGE_SIZE = 1000;
      const PREVIEW_LIMIT = 200;
      const MAX_PAGES = 25;
      const buscaLimpa = buscaDebounced.trim();
      const effectiveWords = buscaLimpa ? extractSearchTokens(buscaLimpa).effectiveWords : [];
      const temFiltroEspecifico = Boolean(caixaSelecionada) || effectiveWords.length > 0;

      const colunasLote = isVideo
        ? 'id, titulo, caixa, loja, preco, ativo, ano, observacao'
        : 'id, titulo, artista, caixa, loja, preco, ativo, ano, observacao';

      const buildQuery = () => {
        let query = supabase
          .from(activeTab)
          .select(colunasLote)
          .eq('deletado', false)
          .order('titulo', { ascending: true })
          .order('id', { ascending: true });

        query = aplicarFiltroCaixaNaQuery(query, caixaSelecionada);

        if (filtroLoja) {
          query = query.eq('loja', filtroLoja);
        }

        if (effectiveWords.length > 0) {
          query = aplicarFiltroBuscaSql(query, effectiveWords, isVideo);
        }

        return query;
      };

      // Sem busca nem caixa selecionada, carrega prévia rápida para não buscar/renderizar 12k+ linhas de uma vez
      if (!temFiltroEspecifico) {
        const { data: dadosPrevia, error } = await buildQuery().range(0, PREVIEW_LIMIT - 1);
        if (error) throw error;
        if (requestId !== requestIdRef.current) return;
        const listaPrevia = dadosPrevia || [];
        setItens(listaPrevia);
        setPreviaSemFiltro(listaPrevia.length >= PREVIEW_LIMIT);
        return;
      }

      setPreviaSemFiltro(false);
      let dadosAcumulados = [];
      let truncated = false;

      for (let page = 0; page < MAX_PAGES; page++) {
        const inicio = page * PAGE_SIZE;
        const { data: dadosPagina, error } = await buildQuery().range(inicio, inicio + PAGE_SIZE - 1);
        if (error) throw error;
        if (requestId !== requestIdRef.current) return;

        const lote = dadosPagina || [];
        dadosAcumulados = dadosAcumulados.concat(lote);
        if (lote.length < PAGE_SIZE) break;
        if (page === MAX_PAGES - 1) truncated = true;
      }

      const itensProcessados = effectiveWords.length > 0
        ? filtrarItensPorTokens(dadosAcumulados, effectiveWords, isVideo)
        : dadosAcumulados;

      if (requestId !== requestIdRef.current) return;
      setItens(itensProcessados);
      if (truncated) {
        setMensagem({
          tipo: 'info',
          texto: 'Exibindo os primeiros 25.000 itens. Refine os filtros para ver todos.',
        });
      }
    } catch (erroCarregamento) {
      if (requestId !== requestIdRef.current) return;
      console.error(erroCarregamento);
      setMensagem({ tipo: 'error', texto: 'Erro ao carregar itens: ' + erroCarregamento.message });
      setItens([]);
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [activeTab, caixaSelecionada, filtroLoja, buscaDebounced, isVideo]);

  useEffect(() => {
    carregarItens();
  }, [carregarItens]);

  /**
   * Limpa seleções e rascunhos ao mudar de categoria
   */
  const handleTabChange = (novaCategoria) => {
    if (novaCategoria === activeTab) return;
    const tinhaSelecao = selecionadosCountRef.current > 0;
    setItens([]);
    setActiveTab(novaCategoria);
    setBusca('');
    setBuscaDebounced('');
    setCaixaSelecionada('');
    limparSelecao();
    setMensagem(tinhaSelecao ? { tipo: 'info', texto: 'Seleção limpa ao trocar de categoria.' } : null);
  };

  /**
   * Preenche a busca do lote a partir da capa reconhecida pela câmera
   */
  const handleCoverRecognized = ({ artista, titulo, confianca }) => {
    if (!artista && !titulo) return;
    const baixaConfianca = String(confianca || '').toLowerCase() === 'baixa';
    const isVarious = !artista || /^(various|v[aá]rios(\s+artistas)?|trilha\s+sonora)$/i.test(artista);

    const queryBusca = (isVideo || isVarious)
      ? (titulo || artista || '').trim()
      : `${artista} ${titulo || ''}`.trim();

    setBusca(queryBusca);
    setBuscaDebounced(queryBusca);
    setMensagem({
      tipo: baixaConfianca ? 'error' : 'success',
      texto: baixaConfianca
        ? 'A identificação da capa ficou incerta. Revise os resultados antes de selecionar.'
        : `Capa identificada: "${[artista, titulo].filter(Boolean).join(' - ')}". Selecione o item abaixo.`,
    });
  };

  /**
   * Alterna a seleção de todos os itens atualmente visíveis
   */
  const toggleSelecionarTodos = () => {
    const idsVisiveis = itens.map((item) => item.id);
    if (idsVisiveis.length === 0) return;
    const idsVisiveisSet = new Set(idsVisiveis);
    const todosVisiveisSelecionados = idsVisiveis.every((id) => selecionados.includes(id));

    if (todosVisiveisSelecionados) {
      setSelecionados((prev) => prev.filter((id) => !idsVisiveisSet.has(id)));
      setSelecionadosData((prev) => prev.filter((item) => !idsVisiveisSet.has(item.id)));
    } else {
      setSelecionados((prev) => {
        const existentes = new Set(prev);
        const novos = idsVisiveis.filter((id) => !existentes.has(id));
        return [...prev, ...novos];
      });
      setSelecionadosData((prev) => {
        const existentes = new Set(prev.map((item) => item.id));
        const novosItens = itens.filter((item) => !existentes.has(item.id));
        return [...prev, ...novosItens];
      });
    }
  };

  /**
   * Alterna seleção de um item individual (referência estável)
   */
  const toggleSelecionar = useCallback((id) => {
    setSelecionados((prev) =>
      prev.includes(id)
        ? prev.filter((selectedId) => selectedId !== id)
        : [...prev, id]
    );
    setSelecionadosData((prev) => {
      if (prev.some((item) => item.id === id)) {
        return prev.filter((item) => item.id !== id);
      }
      const itemEncontrado = itensRef.current.find((item) => item.id === id);
      return itemEncontrado ? [...prev, itemEncontrado] : prev;
    });
  }, []);

  /**
   * Recarrega do banco o snapshot fresco dos itens alvo (deletado = false)
   */
  const buscarSnapshotFresco = async (ids) => {
    if (!ids || ids.length === 0) return { vivos: [], sumidos: 0 };
    const CHUNK_SIZE = 500;
    let vivos = [];

    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
      const slice = ids.slice(i, i + CHUNK_SIZE);
      const { data, error } = await supabase
        .from(activeTab)
        .select('*')
        .in('id', slice)
        .eq('deletado', false);
      if (error) throw error;
      vivos = vivos.concat(data || []);
    }

    const idsVivos = new Set(vivos.map((item) => item.id));
    const sumidos = ids.filter((id) => !idsVivos.has(id)).length;
    return { vivos, sumidos };
  };

  /**
   * Executor padronizado de ações em lote com snapshot fresco, Undo e reload
   */
  const handleBulkAction = async (
    idsAlvo,
    executarAcao,
    gerarMensagemSucesso,
    { gerarUndoMovements = null, limparFormulario = false, abrirModal = false } = {}
  ) => {
    if (!idsAlvo || idsAlvo.length === 0) return false;
    setLoading(true);
    try {
      const { vivos, sumidos } = await buscarSnapshotFresco(idsAlvo);

      if (vivos.length === 0) {
        const idsAlvoSet = new Set(idsAlvo);
        setSelecionados((prev) => prev.filter((id) => !idsAlvoSet.has(id)));
        setSelecionadosData((prev) => prev.filter((item) => !idsAlvoSet.has(item.id)));
        setMensagem({
          tipo: 'error',
          texto: 'Nenhum dos itens selecionados está mais disponível no estoque.',
        });
        await carregarItens();
        return false;
      }

      await executarAcao(vivos);

      const undoMovements = gerarUndoMovements ? gerarUndoMovements(vivos) : [];
      registerUndo(activeTab, vivos, () => {
        carregarItens();
      }, undoMovements);

      const avisoSumidos = sumidos > 0
        ? ` (${sumidos} ${sumidos === 1 ? 'item já removido foi ignorado' : 'itens já removidos foram ignorados'}).`
        : '';
      const mensagemSucesso = `${gerarMensagemSucesso(vivos.length)}${avisoSumidos}`;
      setMensagem({ tipo: 'success', texto: mensagemSucesso });

      if (abrirModal) {
        setSuccessModalMessage(mensagemSucesso);
      }

      limparSelecao();
      if (limparFormulario) {
        setNovaLocalizacao('');
        setLojaDestino('');
        loteStorage.clearFormDraft();
      }
      await carregarItens();
      return true;
    } catch (erroExecucao) {
      setMensagem({ tipo: 'error', texto: erroExecucao.message });
      return false;
    } finally {
      setLoading(false);
    }
  };

  /**
   * Aplica nova localização e/ou loja aos itens selecionados
   */
  const aplicarMudancas = async () => {
    if (!novaLocalizacao && !lojaDestino) {
      return setMensagem({ tipo: 'error', texto: 'Selecione uma loja ou digite uma localização para aplicar.' });
    }

    const payloadAtualizacao = {};
    if (novaLocalizacao) {
      payloadAtualizacao.caixa = normalizeCaixa(novaLocalizacao.trim(), lojaDestino || filtroLoja || activeStore);
    }
    if (lojaDestino) {
      payloadAtualizacao.loja = lojaDestino;
    }

    await handleBulkAction(
      selecionados,
      (vivos) => itemService.bulkUpdate(activeTab, vivos.map((item) => item.id), payloadAtualizacao),
      (quantidade) => `${quantidade} ${quantidade === 1 ? 'item atualizado' : 'itens atualizados'} com sucesso.`,
      { limparFormulario: true }
    );
  };

  /**
   * Altera status dos itens selecionados para inativo
   */
  const inativarSelecionados = async () => {
    await handleBulkAction(
      selecionados,
      (vivos) => itemService.bulkUpdate(activeTab, vivos.map((item) => item.id), { ativo: false }),
      (quantidade) => `${quantidade} ${quantidade === 1 ? 'item inativado' : 'itens inativados'}.`,
      { abrirModal: true }
    );
  };

  /**
   * Exclui itens marcados pelo usuário
   */
  const excluirSelecionados = async () => {
    await handleBulkAction(
      selecionados,
      (vivos) => itemService.bulkDeleteWithMovement(activeTab, vivos, 'Saída (Exclusão em lote)'),
      (quantidade) => `${quantidade} ${quantidade === 1 ? 'item excluído' : 'itens excluídos'}.`,
      {
        abrirModal: true,
        gerarUndoMovements: (vivos) =>
          vivos
            .filter((item) => item.ativo !== false)
            .map((item) => ({
              itemId: item.id,
              payload: movimentacaoService.createMovementPayload(
                activeTab,
                item.id,
                'entrada',
                item.quantidade || 1,
                'Estorno de saída (desfazer exclusão em lote)',
              ),
            })),
      }
    );
    setConfirmarExclusao(false);
  };

  /**
   * Exclui itens não selecionados pertencentes à caixa filtrada
   */
  const excluirNaoSelecionados = async () => {
    const idsNaoSelecionados = itens
      .filter((item) => !selecionados.includes(item.id))
      .map((item) => item.id);
    if (idsNaoSelecionados.length === 0) return;

    await handleBulkAction(
      idsNaoSelecionados,
      (vivos) => itemService.bulkDeleteWithMovement(activeTab, vivos, 'Saída (Exclusão não selecionados)'),
      (quantidade) => `${quantidade} ${quantidade === 1 ? 'item não selecionado excluído' : 'itens não selecionados excluídos'}.`,
      {
        abrirModal: true,
        gerarUndoMovements: (vivos) =>
          vivos
            .filter((item) => item.ativo !== false)
            .map((item) => ({
              itemId: item.id,
              payload: movimentacaoService.createMovementPayload(
                activeTab,
                item.id,
                'entrada',
                item.quantidade || 1,
                'Estorno de saída (desfazer exclusão em lote)',
              ),
            })),
      }
    );
    setConfirmarExclusaoNaoSelecionados(false);
  };

  // Bloco de chips de itens selecionados
  const blocoChipsSelecionados = useMemo(() => {
    if (selecionadosData.length === 0) return null;

    return (
      <div className="lote-chips-block">
        <div className="lote-chips-header">
          <span className="lote-chips-count">
            {selecionadosData.length} {selecionadosData.length === 1 ? 'selecionado' : 'selecionados'}
          </span>
          <button onClick={limparSelecao} className="lote-chips-clear">Limpar tudo</button>
        </div>
        <div className="lote-chips-list">
          {selecionadosData.map((item) => (
            <span key={item.id} className="lote-chip-item">
              <span className="lote-chip-text">
                {!isVideo && item.artista ? `${item.artista} — ` : ''}
                {item.titulo}
              </span>
              <button
                onClick={() => toggleSelecionar(item.id)}
                className="lote-chip-remove"
                title="Remover da seleção"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </div>
    );
  }, [selecionadosData, isVideo, toggleSelecionar, limparSelecao]);

  const selecionadosSet = useMemo(() => new Set(selecionados), [selecionados]);
  const todosVisiveisSelecionados = itens.length > 0 && itens.every((item) => selecionadosSet.has(item.id));
  const LOTE_PER_PAGE = 50;
  const totalPaginasLote = Math.max(1, Math.ceil(itens.length / LOTE_PER_PAGE));
  const paginaAtualLote = Math.min(pagina, totalPaginasLote);
  const itensPaginados = useMemo(() => {
    const inicio = (paginaAtualLote - 1) * LOTE_PER_PAGE;
    return itens.slice(inicio, inicio + LOTE_PER_PAGE);
  }, [itens, paginaAtualLote]);

  return (
    <div className="pageContainer">
      <div className="topHeader">
        <div className="titleGroup">
          <MdLayers size={28} color="var(--title-icon)" />
          <h1 className="page-title">Alteração em Lote</h1>
        </div>
      </div>

      <div className="mainCard">
        <CategoryTabs activeTab={activeTab} onTabChange={handleTabChange} />

        <div className="filterCard lote-filters-card">
          <div className={`filtersRow${activeStore ? ' filtersRow-store-selected' : ''}`}>
            <div className="filterGroup">
              <label>Buscar por {isVideo ? 'título' : 'artista ou título'}</label>
              <div className="search-bar-row">
                <div className="searchInputWrapper">
                  <FiSearch size={18} className="searchIconLeft" />
                  <input
                    type="text"
                    className="searchInputWithLeftIcon"
                    placeholder="Ex: Beatles..."
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                  />
                  {busca && (
                    <button
                      type="button"
                      onClick={() => setBusca('')}
                      className="search-clear-btn"
                      title="Limpar busca"
                      aria-label="Limpar busca"
                    >
                      <IoClose size={16} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setIsCoverScannerOpen(true)}
                  className="catalog-camera-btn"
                  title="Buscar item por foto da capa"
                  aria-label="Buscar item por foto da capa"
                >
                  <IoCamera size={20} />
                </button>
              </div>
            </div>

            <div className="filterGroup">
              <label>Filtrar por Localização</label>
              <select value={caixaSelecionada} onChange={(e) => setCaixaSelecionada(e.target.value)}>
                <option value="">Todas</option>
                {listaCaixasFiltro.map((caixaOption) => (
                  <option
                    key={`${caixaOption.caixa}-${caixaOption.loja}`}
                    value={caixaOption.caixa}
                    style={caixaOption.loja ? { color: getStoreColor(caixaOption.loja), fontWeight: '500' } : {}}
                  >
                    {caixaOption.label} {!activeStore && caixaOption.loja ? `(${caixaOption.loja})` : ''}
                  </option>
                ))}
              </select>
            </div>

            {!activeStore && (
              <div className="filterGroup">
                <label>Filtrar por loja</label>
                <select value={filtroLoja} onChange={(e) => setFiltroLoja(e.target.value)}>
                  <option value="">Todas</option>
                  {STORE_OPTIONS.map((storeOption) => (
                    <option
                      key={storeOption.value}
                      value={storeOption.value}
                      style={{ color: storeOption.color, fontWeight: '500' }}
                    >
                      {storeOption.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        <AlertMessage message={mensagem} onClose={() => setMensagem(null)} />

        <SuccessModal
          isOpen={!!successModalMessage}
          message={successModalMessage}
          onClose={() => setSuccessModalMessage('')}
        />

        <div className="hide-on-mobile">{blocoChipsSelecionados}</div>

        {loading && !itens.length && <p>Carregando...</p>}
        {!loading && itens.length === 0 && selecionadosData.length === 0 && (
          <div className="empty-state">Nenhum item encontrado.</div>
        )}

        {itens.length > 0 && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
              <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
                {busca || caixaSelecionada
                  ? (() => {
                      const n = itens.filter((item) => !selecionadosSet.has(item.id)).length;
                      return `${n} ${n === 1 ? 'resultado' : 'resultados'}`;
                    })()
                  : previaSemFiltro
                  ? `Prévia inicial (${itens.length} itens) — filtre por localização ou busque para listar tudo`
                  : null}
              </p>
              <button className="btn lote-select-all-btn" onClick={toggleSelecionarTodos}>
                {todosVisiveisSelecionados ? 'Desmarcar Todos' : 'Selecionar Todos'}
              </button>
            </div>

            <div className="table-responsive" style={{ marginBottom: '16px' }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: '40px', textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={todosVisiveisSelecionados}
                        onChange={toggleSelecionarTodos}
                        style={{ cursor: 'pointer', width: '18px', height: '18px', accentColor: 'var(--accent)' }}
                      />
                    </th>
                    <th>Localização</th>
                    {!isVideo && <th>Artista</th>}
                    <th>Título</th>
                    {!activeStore && <th>Loja</th>}
                    <th>Preço</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {itensPaginados.map((item) => (
                    <LoteCardRow
                      key={item.id}
                      item={item}
                      isItemSelecionado={selecionadosSet.has(item.id)}
                      toggleSelecionar={toggleSelecionar}
                      isVideo={isVideo}
                      activeStore={activeStore}
                    />
                  ))}
                </tbody>
              </table>
            </div>

            <CatalogPagination
              pagina={paginaAtualLote}
              totalPaginas={totalPaginasLote}
              onPageChange={setPagina}
              ariaLabel="Navegação entre páginas do lote"
            />

            <div className="hide-on-desktop">{blocoChipsSelecionados}</div>
            <div style={{ height: '120px' }}></div>
          </>
        )}

        {selecionados.length > 0 && (
          <div className="bulk-actions-panel">
            <div className="bulk-actions-content">
              <div className="bulk-actions-info">
                <button onClick={limparSelecao} className="bulk-close-btn" title="Cancelar seleção">✕</button>
                <div className="bulk-info-text">
                  <span className="bulk-count">
                    {selecionados.length} {selecionados.length === 1 ? 'selecionado' : 'selecionados'}
                  </span>
                  <span className="bulk-sub">Ações em lote</span>
                </div>
                <div className="hide-on-desktop bulk-mobile-actions">
                  <button className="btn lote-action-btn-secondary" onClick={inativarSelecionados} disabled={loading}>
                    Inativar
                  </button>
                  {confirmarExclusao ? (
                    <div className="lote-confirm-del-group">
                      <button className="btn lote-action-btn-danger-confirm" onClick={excluirSelecionados} disabled={loading}>
                        OK
                      </button>
                      <button className="btn lote-action-btn-secondary" onClick={() => setConfirmarExclusao(false)}>
                        ✕
                      </button>
                    </div>
                  ) : (
                    <button className="btn lote-action-btn-danger" onClick={() => setConfirmarExclusao(true)} disabled={loading}>
                      Excluir
                    </button>
                  )}
                </div>
              </div>

              <div className="bulk-actions-tools">
                <div className="bulk-move-group">
                  <select
                    className="bulk-input bulk-select-store"
                    value={lojaDestino}
                    onChange={(e) => setLojaDestino(e.target.value)}
                  >
                    <option value="" style={{ color: '#888' }}>Loja...</option>
                    {STORE_OPTIONS.map((storeOption) => (
                      <option
                        key={storeOption.value}
                        value={storeOption.value}
                        style={{ color: storeOption.color, fontWeight: '500' }}
                      >
                        {storeOption.label}
                      </option>
                    ))}
                  </select>

                  {!modoCustomCaixa ? (
                    <select
                      className="bulk-input bulk-select-caixa"
                      value={novaLocalizacao}
                      onChange={(e) => {
                        if (e.target.value === '__custom__') {
                          setModoCustomCaixa(true);
                          setNovaLocalizacao('');
                        } else {
                          setNovaLocalizacao(e.target.value);
                        }
                      }}
                    >
                      <option value="" style={{ color: '#888' }}>Caixa...</option>
                      {caixasDestino.map((caixaDestino) => (
                        <option
                          key={`${caixaDestino.caixa}-${caixaDestino.loja}`}
                          value={caixaDestino.caixa}
                          style={{ color: '#fff' }}
                        >
                          {caixaDestino.label}
                        </option>
                      ))}
                      <option value="__custom__" style={{ color: 'var(--accent-text)', fontWeight: 500 }}>
                        + Digitar...
                      </option>
                    </select>
                  ) : (
                    <div className="bulk-custom-caixa-input">
                      <input
                        type="text"
                        placeholder="Ex: 5b, 19b..."
                        value={novaLocalizacao}
                        onChange={(e) => setNovaLocalizacao(e.target.value)}
                        onBlur={(e) => {
                          const valorNormalizado = normalizeCaixa(e.target.value, lojaDestino || filtroLoja || activeStore);
                          if (valorNormalizado !== e.target.value) {
                            setNovaLocalizacao(valorNormalizado);
                          }
                        }}
                        className="bulk-input"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => setModoCustomCaixa(false)}
                        className="bulk-custom-caixa-btn"
                        title="Voltar para seleção por lista"
                      >
                        Lista
                      </button>
                    </div>
                  )}

                  <button className="btn btn-primary bulk-apply-btn" onClick={aplicarMudancas} disabled={loading}>
                    Aplicar
                  </button>
                </div>

                <div className="hide-on-mobile bulk-desktop-divider"></div>
                <button
                  type="button"
                  className="btn btn-secondary hide-on-mobile lote-action-btn-secondary"
                  onClick={inativarSelecionados}
                  disabled={loading}
                >
                  Inativar
                </button>
                <button
                  type="button"
                  className="btn btn-danger hide-on-mobile lote-action-btn-danger"
                  onClick={() => setConfirmarExclusao(true)}
                  disabled={loading}
                >
                  Excluir
                </button>

                {caixaSelecionada && (
                  <>
                    <div className="bulk-desktop-divider"></div>
                    <button
                      type="button"
                      className="btn btn-danger lote-action-btn-danger-all"
                      onClick={() => setConfirmarExclusaoNaoSelecionados(true)}
                      disabled={loading}
                    >
                      Apagar não marcados
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        <ConfirmModal
          isOpen={confirmarExclusao}
          title="Confirmar Exclusão em Lote"
          message={
            <span>
              Tem certeza que deseja excluir <strong>{selecionados.length === 1 ? '1 item selecionado' : `${selecionados.length} itens selecionados`}</strong>?
              <br />
              Itens ativos terão saída registrada no histórico. Itens inativos serão removidos sem registrar saída.
            </span>
          }
          confirmText="Sim, excluir selecionados"
          cancelText="Cancelar"
          variant="danger"
          isSubmitting={loading}
          onConfirm={excluirSelecionados}
          onClose={() => setConfirmarExclusao(false)}
        />

        <ConfirmModal
          isOpen={confirmarExclusaoNaoSelecionados}
          title="Confirmar Exclusão dos Não Marcados"
          message={
            <span>
              Tem certeza que deseja excluir todos os itens <strong>não marcados</strong> desta caixa?
              <br />
              Esta ação removerá os itens não selecionados do catálogo.
            </span>
          }
          confirmText="Sim, apagar não marcados"
          cancelText="Cancelar"
          variant="danger"
          isSubmitting={loading}
          onConfirm={excluirNaoSelecionados}
          onClose={() => setConfirmarExclusaoNaoSelecionados(false)}
        />

        <CoverScannerModal
          isOpen={isCoverScannerOpen}
          onClose={() => setIsCoverScannerOpen(false)}
          onRecognized={handleCoverRecognized}
          title="Buscar Item por Capa"
        />
      </div>
    </div>
  );
}
