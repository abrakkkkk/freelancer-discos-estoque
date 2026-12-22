import { supabase } from '@/lib/supabase';
import * as XLSX from 'xlsx';

export async function exportarEstoqueCompleto(filtroLoja = '') {
  async function fetchAll(table, select, orderBy) {
    let allData = [];
    let from = 0;
    const step = 1000;
    while (true) {
      let query = supabase
        .from(table)
        .select(select)
        .eq('deletado', false)
        .order(orderBy)
        .order('id', { ascending: true })
        .range(from, from + step - 1);
      
      if (filtroLoja) query = query.eq('loja', filtroLoja);
        
      const { data, error } = await query;
      if (error) throw error;
      if (!data || data.length === 0) break;
      
      allData = allData.concat(data);
      if (data.length < step) break;
      from += step;
    }
    return allData;
  }

  const [ discos, dvds, cds, vhs ] = await Promise.all([
    fetchAll('discos', 'id, caixa, artista, titulo, loja, preco, ativo, deletado, ano, condicoes, observacao', 'artista'),
    fetchAll('dvds', 'id, caixa, titulo, loja, preco, ativo, deletado, ano, condicoes, observacao', 'titulo'),
    fetchAll('cds', 'id, caixa, artista, titulo, loja, preco, ativo, deletado, ano, condicoes, observacao', 'artista'),
    fetchAll('vhs', 'id, caixa, titulo, loja, preco, ativo, deletado, ano, condicoes, observacao', 'titulo')
  ]);

  const formataStatus = (item) => {
    if (item.ativo === false && item.deletado === false) return 'Reserva (inativo)';
    return item.ativo !== false ? 'Ativo (Em Estoque)' : 'Inativo';
  };
  const formataPreco = (preco) => preco ? `R$ ${Number(preco).toFixed(2).replace('.', ',')}` : 'R$ 0,00';
  const formataCondicoes = (condicoes) => {
    if (Array.isArray(condicoes) && condicoes.length > 0) return condicoes.join(', ');
    if (typeof condicoes === 'string' && condicoes.trim()) return condicoes.trim();
    return '-';
  };

  const toRow = (item, comArtista, incluirCondicoes, incluirObservacao) => ({
    'Localização': item.caixa || '-',
    ...(comArtista && { 'Artista': item.artista || '-' }),
    'Título': item.titulo || '-',
    'Ano': item.ano || '-',
    'Loja': item.loja || '-',
    'Preço': formataPreco(item.preco),
    'Status': formataStatus(item),
    ...(incluirCondicoes && { 'Condições': formataCondicoes(item.condicoes) }),
    ...(incluirObservacao && { 'Observação': item.observacao || '-' }),
  });

  const planilhas = [
    { nome: 'Discos de Vinil', itens: discos, comArtista: true },
    { nome: 'DVDs', itens: dvds, comArtista: false },
    { nome: 'CDs', itens: cds, comArtista: true },
    { nome: 'VHS', itens: vhs, comArtista: false },
  ];

  const wb = XLSX.utils.book_new();
  planilhas.forEach(({ nome, itens, comArtista }) => {
    const incluirCondicoes = itens.some((item) => item && Object.prototype.hasOwnProperty.call(item, 'condicoes'));
    const incluirObservacao = itens.some((item) => item && Object.prototype.hasOwnProperty.call(item, 'observacao'));
    const ws = XLSX.utils.json_to_sheet(
      itens.map((item) => toRow(item, comArtista, incluirCondicoes, incluirObservacao))
    );
    const cols = [
      { wch: 15 },
      ...(comArtista ? [{ wch: 35 }] : []),
      { wch: 45 },
      { wch: 10 },
      { wch: 15 },
      { wch: 12 },
      { wch: 25 },
      ...(incluirCondicoes ? [{ wch: 28 }] : []),
      ...(incluirObservacao ? [{ wch: 40 }] : []),
    ];
    ws['!cols'] = cols;
    XLSX.utils.book_append_sheet(wb, ws, nome);
  });

  const hoje = new Date().toLocaleDateString('pt-BR').replace(/\//g, '-');
  const suffix = filtroLoja ? `_${filtroLoja.replace(/\s+/g, '_')}` : '';
  XLSX.writeFile(wb, `Estoque_FreelancerDiscos${suffix}_${hoje}.xlsx`);
}
