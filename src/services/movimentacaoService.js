import { supabase } from '@/lib/supabase';
import { createMovementPayload as buildMovementPayload, getMovementForeignKey } from '@/utils/movementPayload.mjs';
import { comporObservacao } from '@/utils/prensagemTag.mjs';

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
   * Busca histórico de movimentações com paginação automática e filtros de período, tipo e loja.
   * O array retornado expõe as propriedades não enumeráveis `truncated` (boolean) e `limit` (number).
   */
  async fetchMovimentacoes(filtroPeriodo = 'semana', filtroTipoMov = '', filtroLoja = '') {
    const dataInicioFiltro = calcularDataInicioPeriodo(filtroPeriodo);
    const limiteMaximoLinhas = filtroPeriodo === 'todos' ? 10000 : 5000;
    const limiteScanLinhas = Math.max(limiteMaximoLinhas * 4, 20000);
    const tamanhoPagina = 1000;

    const registrosFiltrados = [];
    let totalLidos = 0;
    let offset = 0;
    let truncated = false;

    while (true) {
      let query = supabase
        .from('movimentacoes')
        .select(`
          id, tipo, observacao, criado_em,
          discos ( caixa, artista, titulo, loja ),
          dvds ( titulo, loja, caixa ),
          cds ( artista, titulo, loja, caixa ),
          vhs ( titulo, loja, caixa )
        `)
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
