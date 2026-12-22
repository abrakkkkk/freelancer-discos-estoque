'use client';

import { useState, useEffect } from 'react';
import { MdHistory } from 'react-icons/md';
import { movimentacaoService } from '@/services/movimentacaoService';
import { useStore } from '@/contexts/StoreContext';
import MovimentacoesFilters from '@/components/MovimentacoesFilters';
import MovimentacoesList from '@/components/MovimentacoesList';
import CatalogPagination from '@/components/CatalogPagination';

const ITENS_POR_PAGINA = 50;

export default function Movimentacoes() {
  const [itensPaginados, setItensPaginados] = useState([]);
  const [totalItens, setTotalItens] = useState(0);
  const [totais, setTotais] = useState({ entradas: 0, saidas: 0 });
  const [filtroTipoMov, setFiltroTipoMov] = useState('');
  const [filtroPeriodo, setFiltroPeriodo] = useState('semana');
  const [filtroLoja, setFiltroLoja] = useState('');
  const [busca, setBusca] = useState('');
  const [buscaDebounced, setBuscaDebounced] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [truncamento, setTruncamento] = useState({ truncated: false, limit: 0 });
  const [reloadCount, setReloadCount] = useState(0);
  const [pagina, setPagina] = useState(1);
  const { activeStore } = useStore();

  // Sincroniza loja ativa com o contexto global
  useEffect(() => {
    setFiltroLoja(activeStore || '');
  }, [activeStore]);

  // Debounce para busca textual evitar consultas a cada tecla
  useEffect(() => {
    const timer = setTimeout(() => {
      setBuscaDebounced(busca);
    }, 300);
    return () => clearTimeout(timer);
  }, [busca]);

  // Reseta página para a primeira sempre que qualquer filtro se altera
  useEffect(() => {
    setPagina(1);
  }, [filtroTipoMov, filtroPeriodo, filtroLoja, buscaDebounced]);

  // Carrega somente a página atual do histórico (50 itens por vez sem filtro de loja/busca)
  useEffect(() => {
    let ativo = true;
    const carregarHistorico = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const resultado = await movimentacaoService.fetchMovimentacoesPaginado({
          filtroPeriodo,
          filtroTipoMov,
          filtroLoja,
          busca: buscaDebounced,
          pagina,
          itensPorPagina: ITENS_POR_PAGINA,
        });
        if (ativo) {
          setItensPaginados(resultado.data || []);
          setTotalItens(resultado.total || 0);
          setTotais({
            entradas: resultado.totalEntradas || 0,
            saidas: resultado.totalSaidas || 0,
          });
          setTruncamento({
            truncated: Boolean(resultado.truncated),
            limit: Number(resultado.limit) || 0,
          });
          setLoadError(null);
        }
      } catch (erro) {
        console.error('Erro ao buscar histórico de movimentações:', erro);
        if (ativo) {
          setItensPaginados([]);
          setTotalItens(0);
          setTotais({ entradas: 0, saidas: 0 });
          setTruncamento({ truncated: false, limit: 0 });
          setLoadError('Não foi possível carregar o histórico. Verifique a conexão e tente novamente.');
        }
      } finally {
        if (ativo) {
          setLoading(false);
        }
      }
    };

    carregarHistorico();

    return () => {
      ativo = false;
    };
  }, [filtroTipoMov, filtroPeriodo, filtroLoja, buscaDebounced, pagina, reloadCount]);

  const totalPaginas = Math.max(1, Math.ceil(totalItens / ITENS_POR_PAGINA));
  const temFiltrosAtivos = Boolean(buscaDebounced || filtroTipoMov || filtroPeriodo !== 'semana');

  return (
    <div className="pageContainer mov-page">
      {/* Cabeçalho minimalista */}
      <div className="mov-header-clean">
        <h1>
          <MdHistory size={22} color="var(--title-icon)" />
          Histórico de Movimentações
        </h1>
        {!loading && totalItens > 0 && (
          <div className="mov-header-counter">
            <span>
              <strong style={{ color: 'var(--success)', fontWeight: 500 }}>{totais.entradas}</strong> entradas
            </span>
            <span style={{ opacity: 0.35 }}>•</span>
            <span>
              <strong style={{ color: 'var(--danger)', fontWeight: 500 }}>{totais.saidas}</strong> saídas
            </span>
          </div>
        )}
      </div>

      <div className="mov-panel-clean">
        {/* Barra de Filtros */}
        <MovimentacoesFilters
          busca={busca}
          onBuscaChange={setBusca}
          filtroTipoMov={filtroTipoMov}
          onFiltroTipoMovChange={setFiltroTipoMov}
          filtroPeriodo={filtroPeriodo}
          onFiltroPeriodoChange={setFiltroPeriodo}
          filtroLoja={filtroLoja}
          onFiltroLojaChange={setFiltroLoja}
          activeStore={activeStore}
        />

        {loadError ? (
          <div className="alert alert-error" role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
            <span>{loadError}</span>
            <button type="button" className="btn btn-secondary" onClick={() => setReloadCount((count) => count + 1)}>
              Tentar novamente
            </button>
          </div>
        ) : (
          <>
            {!loading && truncamento.truncated && (
              <div className="alert alert-warning" role="status" style={{ marginBottom: '12px' }}>
                Histórico limitado aos {truncamento.limit.toLocaleString('pt-BR')} registros mais recentes.
                Refine o período ou a loja para consultar registros mais antigos.
              </div>
            )}

            {/* Listagem (feed mobile e tabela desktop) */}
            <MovimentacoesList
              itens={itensPaginados}
              loading={loading}
              totalItens={totalItens}
              temFiltrosAtivos={temFiltrosAtivos}
              activeStore={activeStore}
              filtroLoja={filtroLoja}
            />

            {/* Paginação Reutilizável */}
            <CatalogPagination
              pagina={pagina}
              totalPaginas={totalPaginas}
              onPageChange={setPagina}
              ariaLabel="Navegação entre páginas do histórico"
            />
          </>
        )}
      </div>
    </div>
  );
}
