import { supabase } from '@/lib/supabase';
import {
  removeAcentos,
  extractSearchTokens,
  accentInsensitivePattern,
} from '@/utils/stringUtils';
import { caixaService } from '@/services/caixaService';
import { createStockWriteService } from '@/services/stockWriteService.mjs';
import { createCatalogFetchService, isVideoCategory } from '@/services/catalogFetchService.mjs';

function avisarVitrine({ category, ids }) {
  fetch('/api/vitrine/revalidar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ categoria: category, ids }),
    keepalive: true,
  }).catch(() => {});
}

const catalogFetchService = createCatalogFetchService({
  from: (table) => supabase.from(table),
  getDistinctCaixas: (loja) => caixaService.getDistinctCaixasFast(loja),
});

const stockWriteService = createStockWriteService({
  rpc: (...args) => supabase.rpc(...args),
  invalidateCache: () => {
    caixaService.invalidateCache();
    catalogFetchService.invalidateOrderCache();
  },
  notifyChange: avisarVitrine,
});

async function buscarCopiasInativas(category, { titulo, artista, excludeId = null }) {
  if (!titulo || titulo.trim().length < 2) return [];

  const isVideo = isVideoCategory(category);
  const tituloLimpo = titulo.trim();
  const tituloSemAcento = removeAcentos(tituloLimpo);
  const { effectiveWords: palavrasTitulo } = extractSearchTokens(tituloLimpo);

  let colunas = 'id, titulo, preco, loja, caixa, ativo, ano';
  if (!isVideo) colunas += ', artista';

  let query = supabase.from(category).select(colunas).eq('deletado', false).eq('ativo', false);

  if (excludeId) {
    query = query.neq('id', excludeId);
  }

  palavrasTitulo.slice(0, 3).forEach((palavra) => {
    if (palavra.length >= 2) {
      query = query.filter('titulo', 'imatch', accentInsensitivePattern(palavra));
    }
  });

  let palavrasArtista = [];
  if (!isVideo && artista && artista.trim().length >= 2) {
    palavrasArtista = extractSearchTokens(artista).effectiveWords;
    palavrasArtista.slice(0, 2).forEach((palavra) => {
      if (palavra.length >= 2) {
        query = query.filter('artista', 'imatch', accentInsensitivePattern(palavra));
      }
    });
  }

  const { data: dadosItens, error } = await query.limit(10);
  if (error || !dadosItens) return [];

  return dadosItens.filter((item) => {
    const itemTitulo = removeAcentos(item.titulo || '');
    const matchTitulo =
      palavrasTitulo.length > 0
        ? palavrasTitulo.every((palavra) => itemTitulo.includes(palavra))
        : itemTitulo.includes(tituloSemAcento) || tituloSemAcento.includes(itemTitulo);

    if (isVideo) return matchTitulo;

    if (artista && artista.trim().length >= 2) {
      const itemArtista = removeAcentos(item.artista || '');
      const matchArtista =
        palavrasArtista.length > 0
          ? palavrasArtista.every((palavra) => itemArtista.includes(palavra))
          : true;
      return matchTitulo && matchArtista;
    }

    return matchTitulo;
  });
}

export const itemService = {
  /**
   * Busca itens do catálogo com suporte a paginação, filtros, ordenação e pesquisa fonética
   */
  async fetchItems(category, options = {}) {
    return catalogFetchService.fetchItems(category, options);
  },

  invalidateOrderCache() {
    catalogFetchService.invalidateOrderCache();
  },

  /**
   * Busca um único item pelo ID
   */
  async getItemById(category, id) {
    const { data, error } = await supabase.from(category).select('*').eq('id', id).single();
    if (error) throw error;
    return data;
  },

  /**
   * Adiciona um novo item e invalida cache de caixas se aplicável
   */
  async addItem(category, insertData, movementPayload, observationPayload = null) {
    const result = await stockWriteService.addItem(category, insertData, movementPayload, observationPayload);
    catalogFetchService.invalidateOrderCache();
    return result;
  },

  /**
   * Atualiza dados de um item existente
   */
  async updateItem(category, id, updateData) {
    const { data, error } = await supabase
      .from(category)
      .update(updateData)
      .eq('id', id)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('O item não existe ou não está acessível. Atualize a tela e tente novamente.');
    if (updateData.caixa !== undefined || updateData.loja !== undefined) {
      caixaService.invalidateCache();
    }
    catalogFetchService.invalidateOrderCache();
    avisarVitrine({ category, ids: [id] });
  },

  async bulkUpdate(category, ids, updateData) {
    const result = await stockWriteService.bulkUpdate(category, ids, updateData);
    catalogFetchService.invalidateOrderCache();
    return result;
  },

  /**
   * Exclusão com registro automático de saída conforme Regra 1.2 (ativo gera saída, inativo não)
   */
  async deleteItemWithMovement(category, item, motivo = 'Saída (Excluído)') {
    const result = await stockWriteService.deleteItemWithMovement(category, item, motivo);
    catalogFetchService.invalidateOrderCache();
    return result;
  },

  /**
   * Exclusão em lote com registro de saída para os itens que eram ativos
   */
  async bulkDeleteWithMovement(category, itens, motivo = 'Saída em Lote') {
    const result = await stockWriteService.bulkDeleteWithMovement(category, itens, motivo);
    catalogFetchService.invalidateOrderCache();
    return result;
  },

  /**
   * Busca sugestões de autocompletar para artistas ou títulos diretamente no SQL
   */
  async searchSuggestions(category, campo, valor) {
    if (!valor || valor.trim().length < 2) return [];
    const termoLimpo = valor.trim().replace(/\s+/g, ' ');
    const padrao = accentInsensitivePattern(termoLimpo);

    if (campo === 'artista') {
      const { data, error } = await supabase
        .from(category)
        .select('artista')
        .eq('deletado', false)
        .filter('artista', 'imatch', padrao)
        .order('id', { ascending: false })
        .limit(50);

      if (error) throw error;

      return [...new Set((data || []).map((item) => item.artista).filter(Boolean))].slice(0, 20);
    }

    if (campo === 'titulo') {
      const isVideo = isVideoCategory(category);
      const colunas = isVideo ? 'titulo, preco, loja' : 'artista, titulo, preco, loja';

      const { data, error } = await supabase
        .from(category)
        .select(colunas)
        .eq('deletado', false)
        .filter('titulo', 'imatch', padrao)
        .order('id', { ascending: false })
        .limit(50);

      if (error) throw error;

      const sugestoesUnicas = [];
      const titulosVistos = new Set();

      for (const item of data || []) {
        if (sugestoesUnicas.length >= 30) break;
        const chave = isVideo ? item.titulo : `${item.artista}-${item.titulo}`;
        if (!titulosVistos.has(chave)) {
          titulosVistos.add(chave);
          sugestoesUnicas.push(item);
        }
      }
      return sugestoesUnicas;
    }

    return [];
  },

  /**
   * Busca cópias inativas (Estoque Superior) para reposição automática
   */
  async findReplacements(category, { titulo, artista, excludeId = null }) {
    return buscarCopiasInativas(category, { titulo, artista, excludeId });
  },

  /**
   * Restaura snapshots (Desfazer) passando pela camada de escrita: revalida vitrine e limpa caches.
   */
  async restoreItems(category, operations) {
    const result = await stockWriteService.restoreItems(category, operations);
    catalogFetchService.invalidateOrderCache();
    return result;
  },

  /**
   * Promove disco reserva do Estoque Superior (Inativo) para o chão de loja (Ativo)
   */
  async promoteReplacement(category, replacementId, targetCaixa, targetLoja, movementPayload) {
    const result = await stockWriteService.promoteReplacement(
      category,
      replacementId,
      targetCaixa,
      targetLoja,
      movementPayload
    );
    catalogFetchService.invalidateOrderCache();
    return result;
  },
};
