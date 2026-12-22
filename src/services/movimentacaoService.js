import { supabase } from '@/lib/supabase';
import { createMovementPayload as buildMovementPayload, getMovementForeignKey } from '@/utils/movementPayload.mjs';
import { comporObservacao } from '@/utils/prensagemTag.mjs';
import { removeAcentos } from '@/utils/stringUtils';

const SELECT_MOVIMENTACOES = `
  id, tipo, observacao, criado_em,
  discos ( caixa, artista, titulo, loja ),
  dvds ( titulo, loja, caixa ),
  cds ( artista, titulo, loja, caixa ),
  vhs ( titulo, loja, caixa )
`;

function filtrarMovimentacaoPorTexto(movimentacao, termoNormalizado) {
  const item =
    movimentacao.discos ||
    movimentacao.dvds ||
    movimentacao.cds ||
    movimentacao.vhs;
  const artista = removeAcentos(movimentacao.discos?.artista || movimentacao.cds?.artista || '');
  const titulo = removeAcentos(item?.titulo || '');
  const observacao = removeAcentos(movimentacao.observacao || '');
  const caixa = removeAcentos(item?.caixa || '');

  return (
    artista.includes(termoNormalizado) ||
    titulo.includes(termoNormalizado) ||
    observacao.includes(termoNormalizado) ||
    caixa.includes(termoNormalizado)
  );
}

/**
 * Retorna a data de corte em formato ISO para o período especificado
 * @param {'hoje' | 'semana' | 'mes' | 'todos'} filtroPeriodo
 * @returns {string | null}
 */
function calcularDataInicioPeriodo(filtroPeriodo) {
  const agora = new Date();
  agora.setHours(0, 0, 0, 0);

  if (filtroPeriodo === 'hoje') {
    return agora.toISOString();
  }

  if (filtroPeriodo === 'semana') {
    const dataSemana = new Date(agora);
    dataSemana.setDate(dataSemana.getDate() - 7);
    return dataSemana.toISOString();
  }

  if (filtroPeriodo === 'mes') {
    const dataMes = new Date(agora);
    dataMes.setDate(dataMes.getDate() - 30);
    return dataMes.toISOString();
  }

  return null;
}

export const movimentacaoService = {
  async addObservation(category, itemId, observation, tagAtual = '') {
    const foreignKey = getMovementForeignKey(category);
    const observacaoItem = comporObservacao(tagAtual, observation);

    const { data, error } = await supabase.rpc('stock_write_transaction', {
      p_action: 'add_observation',
      p_category: category,
      p_item_id: itemId,
      p_payload: { observacao: observacaoItem },
      p_observation: { [foreignKey]: itemId, observacao: observation },
    });
    if (error) throw error;
    return data;
  },

  async deleteObservation(category, itemId, observationId) {
    const { data, error } = await supabase.rpc('stock_write_transaction', {
      p_action: 'delete_observation',
      p_category: category,
      p_item_id: itemId,
      p_ids: [observationId],
    });
    if (error) throw error;
    return data;
  },

  /**
   * Paginação leve no servidor (50 linhas/página) para economizar Egress do Supabase.
   * Só carrega lotes maiores quando há filtro de loja ou busca textual ativa.
   */
  async fetchMovimentacoesPaginado({
    filtroPeriodo = 'semana',
    filtroTipoMov = '',
    filtroLoja = '',
    busca = '',
    pagina = 1,
    itensPorPagina = 50,
  } = {}) {
    const buscaLimpa = String(busca || '').trim();
    const paginaAtual = Math.max(1, Number(pagina) || 1);
    const dataInicioFiltro = calcularDataInicioPeriodo(filtroPeriodo);

    // Caminho rápido: sem filtro de loja nem busca textual, busca somente a página atual (50 linhas)
    if (!filtroLoja && !buscaLimpa) {
      const inicio = (paginaAtual - 1) * itensPorPagina;
      const fim = inicio + itensPorPagina - 1;

      const aplicarBase = (query) => {
        let q = query;
        if (dataInicioFiltro) q = q.gte('criado_em', dataInicioFiltro);
        return q;
      };

      let pageQuery = aplicarBase(
        supabase
          .from('movimentacoes')
          .select(SELECT_MOVIMENTACOES, { count: 'exact' })
      )
        .order('criado_em', { ascending: false })
        .order('id', { ascending: false })
        .range(inicio, fim);

      if (filtroTipoMov) {
        pageQuery = pageQuery.eq('tipo', filtroTipoMov);
      }

      if (filtroTipoMov) {
        const { data, count, error } = await pageQuery;
        if (error) throw error;
        const total = count ?? (data?.length || 0);
        return {
          data: data || [],
          total,
          totalEntradas: filtroTipoMov === 'entrada' ? total : 0,
          totalSaidas: filtroTipoMov === 'saida' ? total : 0,
          truncated: false,
          limit: 0,
        };
      }

      const [resPagina, resEntradas, resSaidas] = await Promise.all([
        pageQuery,
        aplicarBase(supabase.from('movimentacoes').select('id', { count: 'exact', head: true })).eq('tipo', 'entrada'),
        aplicarBase(supabase.from('movimentacoes').select('id', { count: 'exact', head: true })).eq('tipo', 'saida'),
      ]);

      if (resPagina.error) throw resPagina.error;
      const total = resPagina.count ?? (resPagina.data?.length || 0);
      return {
        data: resPagina.data || [],
        total,
        totalEntradas: resEntradas.count ?? 0,
        totalSaidas: resSaidas.count ?? 0,
        truncated: false,
        limit: 0,
      };
    }

    // Caminho filtrado (loja e/ou busca textual): carrega lotes enxutos e pagina o resultado filtrado
    const dados = await this.fetchMovimentacoes(filtroPeriodo, filtroTipoMov, filtroLoja);
    const filtrados = buscaLimpa
      ? dados.filter((m) => filtrarMovimentacaoPorTexto(m, removeAcentos(buscaLimpa)))
      : dados;

    let totalEntradas = 0;
    let totalSaidas = 0;
    for (const m of filtrados) {
      if (m.tipo === 'entrada') totalEntradas++;
      else if (m.tipo === 'saida') totalSaidas++;
    }

    const inicio = (paginaAtual - 1) * itensPorPagina;
    return {
      data: filtrados.slice(inicio, inicio + itensPorPagina),
      total: filtrados.length,
      totalEntradas,
      totalSaidas,
      truncated: Boolean(dados?.truncated),
      limit: Number(dados?.limit) || 0,
    };
  },

  /**
   * Busca histórico de movimentações com paginação automática e filtros de período, tipo e loja.
   * O array retornado expõe as propriedades não enumeráveis `truncated` (boolean) e `limit` (number).
   */
  async fetchMovimentacoes(filtroPeriodo = 'semana', filtroTipoMov = '', filtroLoja = '') {
    const dataInicioFiltro = calcularDataInicioPeriodo(filtroPeriodo);
    const limiteMaximoLinhas = filtroPeriodo === 'todos' ? 3000 : 2000;
    const limiteScanLinhas = Math.max(limiteMaximoLinhas * 3, 6000);
    const tamanhoPagina = 1000;

    const registrosFiltrados = [];
    let totalLidos = 0;
    let offset = 0;
    let truncated = false;

    while (true) {
      let query = supabase
        .from('movimentacoes')
        .select(SELECT_MOVIMENTACOES)
        .order('criado_em', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + tamanhoPagina - 1);

      if (dataInicioFiltro) {
        query = query.gte('criado_em', dataInicioFiltro);
      }

      if (filtroTipoMov) {
        query = query.eq('tipo', filtroTipoMov);
      }

      const { data: paginaRegistros, error } = await query;
      if (error) throw error;
      if (!paginaRegistros || paginaRegistros.length === 0) break;

      totalLidos += paginaRegistros.length;

      // Filtra por loja antes de aplicar o corte para não truncar registros da loja selecionada
      const candidatos = filtroLoja
        ? paginaRegistros.filter((movimentacao) => {
            const itemRelacionado =
              movimentacao.discos || movimentacao.dvds || movimentacao.cds || movimentacao.vhs;
            return itemRelacionado && itemRelacionado.loja === filtroLoja;
          })
        : paginaRegistros;

      for (const registro of candidatos) {
        if (registrosFiltrados.length >= limiteMaximoLinhas) {
          truncated = true;
          break;
        }
        registrosFiltrados.push(registro);
      }

      if (truncated || paginaRegistros.length < tamanhoPagina) break;
      if (totalLidos >= limiteScanLinhas) {
        truncated = true;
        break;
      }

      offset += tamanhoPagina;
    }

    Object.defineProperty(registrosFiltrados, 'truncated', { value: truncated, enumerable: false });
    Object.defineProperty(registrosFiltrados, 'limit', { value: limiteMaximoLinhas, enumerable: false });
    return registrosFiltrados;
  },

  /**
   * Constrói o payload padronizado da movimentação associando à chave estrangeira correta
   */
  createMovementPayload(category, itemId, tipo, quantidade, observacao) {
    return buildMovementPayload(category, itemId, tipo, quantidade, observacao);
  },
};
