'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { itemService } from '@/services/itemService';
import { normalizeCaixa } from '@/utils/stringUtils';
import {
  formatarPrecoInteiro,
  lerPrecoInteiro,
  mascararPrecoDigitado,
  parsePrecoInteiro,
} from '@/utils/priceInput.mjs';

/**
 * Formata valor numérico ou texto para padrão de preço inteiro do estoque (ex: 50 -> "50", 1200 -> "1.200").
 * Preserva textos inválidos/com centavos para exibição de erro e correção pelo usuário.
 */
export const formatarPreco = (valorTexto) => {
  const { preco, erro } = lerPrecoInteiro(valorTexto);
  if (erro === null) {
    return preco === null ? '' : formatarPrecoInteiro(preco);
  }
  return mascararPrecoDigitado(valorTexto);
};

/**
 * Hook reutilizável para gerenciar o estado, validações e sugestões de formulários de itens
 */
export function useItemForm(estadoInicial, categoria) {
  const [form, setForm] = useState(estadoInicial);
  const [sugestoesArtista, setSugestoesArtista] = useState([]);
  const [mostrarSugestoesArtista, setMostrarSugestoesArtista] = useState(false);
  const [sugestoesTitulo, setSugestoesTitulo] = useState([]);
  const [mostrarSugestoesTitulo, setMostrarSugestoesTitulo] = useState(false);

  const timerBuscaRef = useRef(null);
  const buscaSeqRef = useRef(0);

  // Cancela timer e invalida respostas pendentes ao trocar de categoria ou desmontar
  useEffect(() => {
    buscaSeqRef.current += 1;
    if (timerBuscaRef.current) {
      clearTimeout(timerBuscaRef.current);
      timerBuscaRef.current = null;
    }
    return () => {
      buscaSeqRef.current += 1;
      if (timerBuscaRef.current) {
        clearTimeout(timerBuscaRef.current);
        timerBuscaRef.current = null;
      }
    };
  }, [categoria]);

  const handleChange = (evento) => {
    const { name, value } = evento.target;

    if (name === 'preco') {
      setForm((prev) => ({ ...prev, preco: mascararPrecoDigitado(value) }));
      return;
    }

    setForm((prev) => ({ ...prev, [name]: value }));

    if (name === 'artista' || name === 'titulo') {
      if (timerBuscaRef.current) {
        clearTimeout(timerBuscaRef.current);
      }
      timerBuscaRef.current = setTimeout(() => {
        buscarSugestoes(name, value);
      }, 300);
    }
  };

  const buscarSugestoes = async (campo, termo) => {
    const seqAtual = ++buscaSeqRef.current;
    try {
      const sugestoes = await itemService.searchSuggestions(categoria, campo, termo);
      if (seqAtual !== buscaSeqRef.current) return;

      if (campo === 'artista') {
        setSugestoesArtista(sugestoes);
        setMostrarSugestoesArtista(sugestoes.length > 0);
      } else if (campo === 'titulo') {
        setSugestoesTitulo(sugestoes);
        setMostrarSugestoesTitulo(sugestoes.length > 0);
      }
    } catch (erro) {
      if (seqAtual !== buscaSeqRef.current) return;
      console.warn(`Erro ao buscar sugestões para ${campo}:`, erro);
    }
  };

  const selectSuggestion = (sugestao, tipoCampo) => {
    if (tipoCampo === 'artista') {
      setForm((prev) => ({ ...prev, artista: sugestao }));
      setMostrarSugestoesArtista(false);
    } else if (tipoCampo === 'titulo') {
      let precoFormatado = '';
      if (sugestao.preco) {
        precoFormatado = formatarPreco(sugestao.preco);
      }

      setForm((prev) => ({
        ...prev,
        titulo: sugestao.titulo,
        artista: sugestao.artista || prev.artista,
        preco: precoFormatado || prev.preco,
        loja: prev.loja || sugestao.loja,
      }));
      setMostrarSugestoesTitulo(false);
    }
  };

  /**
   * Normaliza a caixa no evento onBlur (ex: '5b' -> 'Caixa 5B')
   */
  const handleCaixaBlur = useCallback((lojaContexto) => {
    setForm((prev) => {
      if (!prev.caixa) return prev;
      const caixaNormalizada = normalizeCaixa(prev.caixa, lojaContexto || prev.loja);
      if (caixaNormalizada !== prev.caixa) {
        return { ...prev, caixa: caixaNormalizada };
      }
      return prev;
    });
  }, []);

  const getUnmaskedPreco = () => {
    return parsePrecoInteiro(form.preco) ?? 0;
  };

  return {
    form,
    setForm,
    handleChange,
    handleCaixaBlur,
    sugestoesArtista,
    mostrarSugestoesArtista,
    setMostrarSugestoesArtista,
    sugestoesTitulo,
    mostrarSugestoesTitulo,
    setMostrarSugestoesTitulo,
    selectSuggestion,
    getUnmaskedPreco,
    formatarPreco,
  };
}
