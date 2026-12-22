'use client';

import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { itemService } from '@/services/itemService';
import { movimentacaoService } from '@/services/movimentacaoService';
import { formatCaixa } from '@/utils/stringUtils';

const STORAGE_KEY = 'freelancer_tarefas_reposicao';

const ReposicaoContext = createContext({
  tarefas: [],
  totalPendentes: 0,
  adicionarTarefa: () => {},
  removerTarefa: () => {},
  executarReposicao: async () => {},
  limparTodas: () => {},
});

export function ReposicaoProvider({ children }) {
  const [tarefas, setTarefas] = useState([]);
  const [isLoaded, setIsLoaded] = useState(false);

  // Carrega do localStorage no mount
  useEffect(() => {
    try {
      const salvo = localStorage.getItem(STORAGE_KEY);
      if (salvo) {
        const parsed = JSON.parse(salvo);
        if (Array.isArray(parsed)) {
          setTarefas(parsed);
        }
      }
    } catch (e) {
      console.warn('Erro ao carregar tarefas de reposição:', e);
    } finally {
      setIsLoaded(true);
    }
  }, []);

  // Salva no localStorage quando alterado
  useEffect(() => {
    if (!isLoaded) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tarefas));
    } catch (e) {
      console.warn('Erro ao salvar tarefas de reposição:', e);
    }
  }, [tarefas, isLoaded]);

  // Remove tarefas automaticamente quando uma saída é desfeita pelo UndoContext
  useEffect(() => {
    const handleRemoverPorUndo = (e) => {
      const ids = e?.detail?.ids;
      if (!Array.isArray(ids) || ids.length === 0) return;
      const idSet = new Set(ids);
      setTarefas((prev) =>
        prev.filter((t) => !idSet.has(t.id) && !idSet.has(`${t.categoria}_${t.reserva?.id}`))
      );
    };
    window.addEventListener('reposicao:remover', handleRemoverPorUndo);
    return () => window.removeEventListener('reposicao:remover', handleRemoverPorUndo);
  }, []);

  const adicionarTarefa = useCallback(({ itemSaida, reserva, totalReservas = 1, categoria = 'discos' }) => {
    if (!itemSaida || !reserva) return;

    setTarefas(prev => {
      // Evita duplicatas da mesma sugestão de reserva
      const jaExiste = prev.some(t => t.reserva?.id === reserva.id && t.categoria === categoria);
      if (jaExiste) return prev;

      const novaTarefa = {
        id: `${categoria}_${reserva.id}`,
        categoria,
        itemSaida: {
          id: itemSaida.id,
          titulo: itemSaida.titulo,
          artista: itemSaida.artista || '',
          caixa: itemSaida.caixa || '',
          loja: itemSaida.loja || '',
          preco: itemSaida.preco,
        },
        reserva: {
          id: reserva.id,
          titulo: reserva.titulo,
          artista: reserva.artista || '',
          caixa: reserva.caixa || '',
          loja: reserva.loja || '',
          preco: reserva.preco,
        },
        totalReservas,
        criadoEm: Date.now(),
      };

      return [novaTarefa, ...prev];
    });
  }, []);

  const removerTarefa = useCallback((id) => {
    setTarefas(prev => prev.filter(t => t.id !== id && `${t.categoria}_${t.reserva?.id}` !== id));
  }, []);

  const limparTodas = useCallback(() => {
    setTarefas([]);
  }, []);

  const executarReposicao = useCallback(async (id) => {
    const tarefa = tarefas.find(t => t.id === id);
    if (!tarefa) throw new Error('Tarefa de reposição não encontrada.');

    const { categoria, reserva, itemSaida } = tarefa;

    // A promoção e o histórico são gravados juntos no banco.
    const destinoLocal = itemSaida.caixa ? formatCaixa(itemSaida.caixa, itemSaida.loja) : 'estoque ativo';
    const movData = movimentacaoService.createMovementPayload(
      categoria,
      reserva.id,
      'entrada',
      1,
      `Ativação de cópia reserva para ${destinoLocal}`
    );
    try {
      await itemService.promoteReplacement(
        categoria,
        reserva.id,
        itemSaida.caixa,
        itemSaida.loja,
        movData,
      );
    } catch (err) {
      if (String(err?.message || '').includes('A cópia reserva não está mais disponível')) {
        setTarefas(prev => prev.filter(t => t.id !== id));
      }
      throw err;
    }

    // 3. Remover tarefa cumprida e avisar telas abertas
    setTarefas(prev => prev.filter(t => t.id !== id));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('estoque:atualizado', { detail: { categoria } }));
    }

    return {
      success: true,
      titulo: reserva.titulo,
      caixa: itemSaida.caixa,
    };
  }, [tarefas]);

  return (
    <ReposicaoContext.Provider
      value={{
        tarefas,
        totalPendentes: tarefas.length,
        adicionarTarefa,
        removerTarefa,
        executarReposicao,
        limparTodas,
      }}
    >
      {children}
    </ReposicaoContext.Provider>
  );
}

export function useReposicao() {
  return useContext(ReposicaoContext);
}
