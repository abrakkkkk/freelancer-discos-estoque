"use client";

import { createContext, useContext, useState, useCallback, useRef } from 'react';
import { itemService } from '@/services/itemService';
import { clearAlbumCoverCache } from '@/components/AlbumCover';

const UndoContext = createContext();

export function UndoProvider({ children }) {
  const [undoState, setUndoState] = useState(null);
  const [isUndoing, setIsUndoing] = useState(false);
  const undoIdCounterRef = useRef(0);

  /**
   * Registra uma ação que pode ser desfeita.
   * @param {string} tab - A tabela do supabase (ex: 'discos', 'dvds')
   * @param {Array} previousItemsArray - Array com os dados antigos dos itens antes da alteração
   * @param {Function} onUndoSuccess - Callback chamado quando o desfazer for concluído com sucesso
   * @param {Array} undoMovements - Movimentações de estorno
   * @param {Object} options - Opções adicionais (ex: { reposicaoTaskIds: [] })
   */
  const registerUndo = useCallback((tab, previousItemsArray, onUndoSuccess = null, undoMovements = [], options = {}) => {
    const nextUndoId = ++undoIdCounterRef.current;
    const reposicaoTaskIds = Array.isArray(options?.reposicaoTaskIds) ? options.reposicaoTaskIds : [];
    // Clona os dados para evitar referências mutáveis
    setUndoState({
      undoId: nextUndoId,
      tab,
      itens: JSON.parse(JSON.stringify(previousItemsArray)),
      undoMovements: JSON.parse(JSON.stringify(undoMovements)),
      reposicaoTaskIds: [...reposicaoTaskIds],
      onUndoSuccess
    });
  }, []);

  const clearUndo = useCallback(() => {
    setUndoState(null);
  }, []);

  const performUndo = async () => {
    if (!undoState || isUndoing) return;
    setIsUndoing(true);
    try {
      const movementById = new Map(
        (undoState.undoMovements || []).map((movement) => [String(movement.itemId), movement.payload])
      );
      const operations = undoState.itens.map((item) => {
        const patch = Object.fromEntries(
          Object.entries(item).filter(([key, value]) =>
            !['id', 'created_at', 'criado_em', 'updated_at', 'atualizado_em'].includes(key) && value !== undefined
          )
        );
        if (!Object.prototype.hasOwnProperty.call(patch, 'deletado')) patch.deletado = false;

        const operation = { id: item.id, patch };
        const movement = movementById.get(String(item.id));
        if (movement) operation.movement = movement;
        return operation;
      });

      await itemService.restoreItems(undoState.tab, operations);
      itemService.invalidateOrderCache?.();

      undoState.itens.forEach((item) => {
        if (item?.id !== undefined && item?.id !== null) {
          clearAlbumCoverCache(item.id);
          clearAlbumCoverCache(`${undoState.tab}_${item.id}`);
        }
      });

      if (typeof window !== 'undefined') {
        if (undoState.reposicaoTaskIds?.length > 0) {
          window.dispatchEvent(
            new CustomEvent('reposicao:remover', { detail: { ids: undoState.reposicaoTaskIds } })
          );
        }
        window.dispatchEvent(
          new CustomEvent('estoque:atualizado', { detail: { categoria: undoState.tab } })
        );
      }

      if (undoState.onUndoSuccess) {
        try {
          await undoState.onUndoSuccess();
        } catch (e) {
          // Closure pode referenciar componente desmontado se o usuário navegou; ignorar
          console.warn("Callback de undo falhou (componente pode ter sido desmontado):", e);
        }
      }

      // Limpa após sucesso
      setUndoState(null);
      return { success: true };
    } catch (err) {
      console.error("Erro ao desfazer:", err);
      return { success: false, error: err };
    } finally {
      setIsUndoing(false);
    }
  };

  return (
    <UndoContext.Provider value={{
      hasUndo: !!undoState,
      undoId: undoState?.undoId ?? 0,
      isUndoing,
      registerUndo,
      clearUndo,
      performUndo
    }}>
      {children}
    </UndoContext.Provider>
  );
}

export function useUndo() {
  const context = useContext(UndoContext);
  if (!context) {
    throw new Error('useUndo must be used within an UndoProvider');
  }
  return context;
}
