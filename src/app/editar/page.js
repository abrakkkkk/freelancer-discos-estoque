'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams, useRouter } from 'next/navigation';
import { TbTools } from 'react-icons/tb';
import { FaMagnifyingGlass, FaBarcode } from 'react-icons/fa6';
import { MdDocumentScanner, MdInventory2 } from 'react-icons/md';
import { PiMusicNotesSimple } from 'react-icons/pi';
import { IoCamera } from 'react-icons/io5';

import { supabase } from '@/lib/supabase';
import { useCaixas } from '@/hooks/useCaixas';
import { itemService } from '@/services/itemService';
import { movimentacaoService } from '@/services/movimentacaoService';
import { uploadCapaPropria } from '@/services/capaService';
import { useItemForm } from '@/hooks/useItemForm';
import { useDiscogsSearch } from '@/hooks/useDiscogsSearch';
import { useUndo } from '@/contexts/UndoContext';
import { useStore } from '@/contexts/StoreContext';
import { useReposicao } from '@/contexts/ReposicaoContext';
import { useMobileLeaveConfirm } from '@/hooks/useMobileLeaveConfirm';

import CategoryTabs from '@/components/CategoryTabs';
import AlertMessage from '@/components/AlertMessage';
import StatusSwitch from '@/components/StatusSwitch';
import ConfirmModal from '@/components/ConfirmModal';
import AlbumCover, { setAlbumCoverCache, clearAlbumCoverCache } from '@/components/AlbumCover';
import DiscogsSearchSection from '@/components/DiscogsSearchSection';
import PrensagemSelector from '@/components/PrensagemSelector';
import CondicaoSelector from '@/components/CondicaoSelector';
import ItemObservacoesSection from '@/components/ItemObservacoesSection';

import { CATEGORY_IDS, STORE_OPTIONS } from '@/constants/config';
import { formatCaixa, normalizeCaixa, formatDiscogsQuery } from '@/utils/stringUtils';
import {
  formatarPrecoInteiro,
  lerPrecoInteiro,
  mensagemErroPreco,
  normalizarPrecoNoBlur,
} from '@/utils/priceInput.mjs';
import {
  comporObservacao,
  montarTagPrensagem,
  separarTagPrensagem,
} from '@/utils/prensagemTag.mjs';

const BarcodeScannerModal = dynamic(() => import('@/components/BarcodeScannerModal'), { ssr: false });
const OcrScannerModal = dynamic(() => import('@/components/OcrScannerModal'), { ssr: false });
const CoverScannerModal = dynamic(() => import('@/components/CoverScannerModal'), { ssr: false });

function EditarExcluirContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { activeStore } = useStore();
  const { adicionarTarefa } = useReposicao();
  const { registerUndo } = useUndo();

  const [tipo, setTipo] = useState(searchParams.get('tipo') || CATEGORY_IDS.DISCOS);
  const [tela, setTela] = useState('busca');
  useMobileLeaveConfirm(tela === 'edicao');

  const [termo, setTermo] = useState('');
  const [resultados, setResultados] = useState([]);
  const [mostrarInativos, setMostrarInativos] = useState(false);
  const [mensagem, setMensagem] = useState(null);
  const [confirmarExclusao, setConfirmarExclusao] = useState(null);

  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isOcrOpen, setIsOcrOpen] = useState(false);
  const [isCoverScannerOpen, setIsCoverScannerOpen] = useState(false);
  const [customCaixaMode, setCustomCaixaMode] = useState(false);
  const [scannerTarget, setScannerTarget] = useState('busca'); // 'busca' ou 'discogs'

  const [loadedWithId] = useState(!!searchParams.get('id'));
  const [itemEditando, setItemEditando] = useState(null);
  const [selectedCover, setSelectedCover] = useState(null);
  const [seloPrensagem, setSeloPrensagem] = useState('');
  const [anoPrensagem, setAnoPrensagem] = useState('');

  const [observacoes, setObservacoes] = useState([]);
  const [novaObservacao, setNovaObservacao] = useState('');
  const [loadingObs, setLoadingObs] = useState(false);

  const [erroPreco, setErroPreco] = useState('');
  const [isSalvando, setIsSalvando] = useState(false);
  const [isExcluindo, setIsExcluindo] = useState(false);
  const [scannerBuscaResultados, setScannerBuscaResultados] = useState([]);
  const [scannerBuscaCodigo, setScannerBuscaCodigo] = useState('');
  const jaBuscouRef = useRef(false);

  // Pré-carrega o leitor de código de barras
  useEffect(() => {
    import('@/components/BarcodeScannerModal');
  }, []);

  // Auto-dismiss do feedback
  useEffect(() => {
    if (!mensagem) return;
    const timer = setTimeout(() => {
      setMensagem(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [mensagem]);

  const {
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
  } = useItemForm(
    {
      artista: '',
      titulo: '',
      ano: '',
      caixa: '',
      preco: '',
      loja: '',
      ativo: true,
    },
    tipo
  );

  const {
    queryDiscogs,
    setQueryDiscogs,
    isSearchingDiscogs,
    discogsResults,
    showDiscogsDropdown,
    setShowDiscogsDropdown,
    searchByQuery,
    searchByBarcode,
    searchByCatno,
    resetDiscogs,
    parseDiscogsItem,
  } = useDiscogsSearch();

  const { caixas } = useCaixas(form.loja || activeStore);

  const tipoNome =
    tipo === CATEGORY_IDS.DISCOS
      ? 'Disco'
      : tipo === CATEGORY_IDS.DVDS
      ? 'DVD'
      : tipo === CATEGORY_IDS.VHS
      ? 'VHS'
      : 'CD';
  const temArtista = tipo !== CATEGORY_IDS.DVDS && tipo !== CATEGORY_IDS.VHS;
  const suportaDiscogs = tipo === CATEGORY_IDS.DISCOS || tipo === CATEGORY_IDS.CDS;

  async function carregarItemPorId(id, categoriaAlvo = tipo) {
    try {
      const data = await itemService.getItemById(categoriaAlvo, id);
      if (data) {
        setResultados([data]);
        abrirEdicao(data, categoriaAlvo);
      } else {
        setMensagem({ tipo: 'error', texto: `Item #${id} não encontrado em ${categoriaAlvo}.` });
      }
    } catch (err) {
      console.error('Erro ao carregar item:', err);
      setMensagem({
        tipo: 'error',
        texto: `Não foi possível carregar o item #${id}: ${err.message || 'erro desconhecido'}.`,
      });
    }
  }

  useEffect(() => {
    const paramTipo = searchParams.get('tipo');
    const urlTipo = paramTipo || CATEGORY_IDS.DISCOS;
    const idParam = searchParams.get('id');
    if (paramTipo) {
      setTipo(urlTipo);
    }
    if (idParam) {
      const parsedId = parseInt(idParam, 10);
      if (!Number.isNaN(parsedId)) {
        carregarItemPorId(parsedId, urlTipo);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const buscar = async (
    termoParaBuscar = termo,
    incluirInativos = mostrarInativos,
    { preservarMensagem = false } = {}
  ) => {
    const termoLimpo = (typeof termoParaBuscar === 'string' ? termoParaBuscar : termo)?.trim();
    if (!termoLimpo) return;
    jaBuscouRef.current = true;
    try {
      const { data } = await itemService.fetchItems(tipo, {
        busca: termoLimpo,
        mostrarAtivos: true,
        mostrarInativos: incluirInativos,
        filtroLoja: activeStore,
      });
      setResultados(data || []);
      if (!preservarMensagem) {
        setMensagem(null);
      }
      setConfirmarExclusao(null);
    } catch (err) {
      console.error('Erro na busca de itens:', err);
      setMensagem({ tipo: 'error', texto: `Erro ao buscar itens: ${err.message}` });
    }
  };

  const formatarMoeda = (valor) => {
    if (valor == null || valor === '') return '';
    const { preco, erro } = lerPrecoInteiro(valor);
    if (!erro) return preco === null ? '' : formatarPrecoInteiro(preco);
    return String(valor).replace('.', ',');
  };

  const handleSelectDiscogsResult = (resultado) => {
    const normalizado = parseDiscogsItem(resultado);
    if (!normalizado) return;

    if (normalizado.thumb || normalizado.cover) {
      setSelectedCover({
        thumb: normalizado.thumb,
        cover: normalizado.cover,
      });
    }

    if (normalizado.seloPrensagem) {
      setSeloPrensagem(normalizado.seloPrensagem);
    }
    if (normalizado.anoPrensagem) {
      setAnoPrensagem(normalizado.anoPrensagem);
    }

    setForm((prev) => ({
      ...prev,
      artista: normalizado.artista || prev.artista,
      titulo: normalizado.titulo || prev.titulo,
      ano: normalizado.ano || prev.ano,
    }));

    setShowDiscogsDropdown(false);
    setQueryDiscogs('');
  };

  const aplicarResultadoScannerNaBusca = async (resultado, origemCodigo) => {
    const parsed = parseDiscogsItem(resultado);
    const termoFinal = parsed?.titulo || origemCodigo;
    setScannerBuscaResultados([]);
    setScannerBuscaCodigo('');
    setTermo(termoFinal);
    setMensagem({
      tipo: 'success',
      texto: `Buscando "${termoFinal}" no estoque (${resultado.title || origemCodigo}).`,
    });
    await buscar(termoFinal, mostrarInativos, { preservarMensagem: true });
  };

  const handleBarcodeScan = async (codigoBarras) => {
    if (!codigoBarras) return;

    if (scannerTarget === 'discogs') {
      await searchByBarcode(codigoBarras, {
        onSingleResult: (resultado) => {
          handleSelectDiscogsResult(resultado);
          setMensagem({ tipo: 'success', texto: `Código ${codigoBarras} identificado: ${resultado.title}` });
        },
        onResults: (res) => {
          setMensagem({
            tipo: 'success',
            texto: `Código ${codigoBarras}: ${res.length} edições encontradas. Escolha uma abaixo.`,
          });
        },
        onError: (msg) => setMensagem({ tipo: 'error', texto: msg }),
      });
    } else {
      const results = await searchByBarcode(codigoBarras, {
        onSingleResult: () => {},
      });
      if (results.length === 1) {
        await aplicarResultadoScannerNaBusca(results[0], codigoBarras);
      } else if (results.length > 1) {
        setScannerBuscaResultados(results);
        setScannerBuscaCodigo(codigoBarras);
        setMensagem({
          tipo: 'success',
          texto: `Código ${codigoBarras}: ${results.length} edições encontradas no Discogs. Selecione uma abaixo para buscar no estoque.`,
        });
      } else {
        setScannerBuscaResultados([]);
        setScannerBuscaCodigo('');
        setTermo(codigoBarras);
        setMensagem({
          tipo: 'error',
          texto: `Nenhum resultado no Discogs para "${codigoBarras}". Buscando o código no estoque...`,
        });
        await buscar(codigoBarras, mostrarInativos, { preservarMensagem: true });
      }
    }
  };

  const handleOcrScan = async (codigoTexto) => {
    if (!codigoTexto) return;

    if (scannerTarget === 'discogs') {
      await searchByCatno(codigoTexto, {
        onSingleResult: (resultado) => {
          handleSelectDiscogsResult(resultado);
          setMensagem({ tipo: 'success', texto: `Catálogo "${codigoTexto}" identificado: ${resultado.title}` });
        },
        onResults: (res) => {
          setMensagem({
            tipo: 'success',
            texto: `Catálogo "${codigoTexto}": ${res.length} edições encontradas.`,
          });
        },
        onError: (msg) => setMensagem({ tipo: 'error', texto: msg }),
      });
    } else {
      const results = await searchByCatno(codigoTexto, {
        onSingleResult: () => {},
      });
      if (results.length === 1) {
        await aplicarResultadoScannerNaBusca(results[0], codigoTexto);
      } else if (results.length > 1) {
        setScannerBuscaResultados(results);
        setScannerBuscaCodigo(codigoTexto);
        setMensagem({
          tipo: 'success',
          texto: `Catálogo "${codigoTexto}": ${results.length} edições encontradas no Discogs. Selecione uma abaixo para buscar no estoque.`,
        });
      } else {
        setScannerBuscaResultados([]);
        setScannerBuscaCodigo('');
        setTermo(codigoTexto);
        setMensagem({
          tipo: 'error',
          texto: `Nenhum resultado no Discogs para "${codigoTexto}". Buscando o código no estoque...`,
        });
        await buscar(codigoTexto, mostrarInativos, { preservarMensagem: true });
      }
    }
  };

  const handleOwnPhoto = async (base64) => {
    const url = await uploadCapaPropria(base64, tipo);
    setSelectedCover({ cover: url, thumb: url });
    setMensagem({ tipo: 'success', texto: 'Foto da capa adicionada. Salve para gravar.' });
  };

  const handleCoverRecognized = async ({ artista, titulo, ano, preco, confianca }) => {
    if (!artista && !titulo && !ano && !preco) return;
    const baixaConfianca = String(confianca || '').toLowerCase() === 'baixa';

    let artistaNormalizado = (artista || '').trim();
    if (/^(v[aá]rios(\s+artistas)?|various(\s+artists)?|trilha\s+sonora(\s+original)?)$/i.test(artistaNormalizado)) {
      artistaNormalizado = 'Various';
    }

    const termoBusca = formatDiscogsQuery(artistaNormalizado, titulo);
    const precoFormatado = preco ? formatarMoeda(preco) : '';

    if (precoFormatado && !lerPrecoInteiro(precoFormatado).erro) {
      setErroPreco('');
    }

    setForm((prev) => ({
      ...prev,
      artista: artistaNormalizado || prev.artista,
      titulo: titulo || prev.titulo,
      ano: ano || prev.ano,
      ...(precoFormatado ? { preco: precoFormatado } : {}),
    }));

    setQueryDiscogs(termoBusca);
    setMensagem({
      tipo: baixaConfianca ? 'error' : 'success',
      texto: baixaConfianca
        ? `A identificação da capa ficou incerta. Revise artista e título antes de buscar.${precoFormatado ? ` Preço reconhecido: R$ ${precoFormatado}.` : ''}`
        : `Capa reconhecida: "${termoBusca}"${ano ? ` (${ano})` : ''}${precoFormatado ? ` • Preço: R$ ${precoFormatado}` : ''}. Buscando prensagens...`,
    });

    if (termoBusca && !baixaConfianca) {
      if (tela === 'busca') {
        setTermo(termoBusca);
        await buscar(termoBusca, mostrarInativos, { preservarMensagem: true });
      } else {
        await searchByQuery(termoBusca, {
          onResults: () => {
            setMensagem({
              tipo: 'success',
              texto: `Capa reconhecida: "${termoBusca}"${precoFormatado ? ` • Preço: R$ ${precoFormatado}` : ''}. Selecione a prensagem correta abaixo ou confirme os dados.`,
            });
          },
          onError: () => {
            setMensagem({
              tipo: 'success',
              texto: `Capa reconhecida: "${termoBusca}"${precoFormatado ? ` • Preço: R$ ${precoFormatado}` : ''}. Nenhuma prensagem encontrada no Discogs; campos preenchidos.`,
            });
          },
        });
      }
    }
  };

  function abrirEdicao(item, categoriaAlvo = tipo) {
    setItemEditando(item);
    setSelectedCover(null);
    setErroPreco('');

    // Extrai selo e ano de prensagem caso já estejam na observação [Selo • Ano]
    let selo = '';
    let anoP = '';
    const { tag } = separarTagPrensagem(item.observacao);
    if (tag) {
      const conteudo = tag.slice(1, -1);
      const parts = conteudo.split('•').map((p) => p.trim());
      if (parts.length === 2) {
        selo = parts[0];
        anoP = parts[1];
      } else if (parts.length === 1) {
        if (/^\d{4}$/.test(parts[0])) {
          anoP = parts[0];
        } else {
          selo = parts[0];
        }
      }
    }
    setSeloPrensagem(selo);
    setAnoPrensagem(anoP);

    setForm({
      artista: item.artista || '',
      titulo: item.titulo || '',
      ano: item.ano || '',
      caixa: item.caixa || '',
      preco: formatarMoeda(item.preco),
      loja: item.loja || '',
      ativo: item.ativo !== false,
      condicoes: item.condicoes || [],
    });
    setMensagem(null);
    setNovaObservacao('');
    setTela('edicao');
    carregarObservacoes(item.id, item, categoriaAlvo);

    // Discos: pré-busca sugestões no Discogs
    if (categoriaAlvo === CATEGORY_IDS.DISCOS) {
      const termoBusca = formatDiscogsQuery(item.artista, item.titulo);
      if (termoBusca.trim()) {
        setQueryDiscogs(termoBusca);
        searchByQuery(termoBusca, { isAuto: true });
      }
    } else {
      resetDiscogs();
    }
  }

  const voltarParaBusca = () => {
    if (loadedWithId) {
      router.push('/');
    } else {
      setItemEditando(null);
      setSelectedCover(null);
      setSeloPrensagem('');
      setAnoPrensagem('');
      setNovaObservacao('');
      setTela('busca');
      resetDiscogs();
    }
  };

  const salvar = async () => {
    if (isSalvando) return;
    if (!form.titulo?.trim()) {
      return setMensagem({ tipo: 'error', texto: 'O Título é obrigatório.' });
    }
    if (form.ativo !== false && !form.loja) {
      return setMensagem({ tipo: 'error', texto: 'Selecione uma loja para itens ativos.' });
    }

    const { preco: precoSemMascara, erro: erroPrecoValidacao } = lerPrecoInteiro(form.preco);
    if (erroPrecoValidacao) {
      const textoErro = mensagemErroPreco(erroPrecoValidacao);
      setErroPreco(textoErro);
      return setMensagem({ tipo: 'error', texto: textoErro });
    }
    if (form.ativo !== false && !(precoSemMascara > 0)) {
      return setMensagem({ tipo: 'error', texto: 'Informe o preço para itens ativos.' });
    }

    const caixaNormalizada = form.caixa?.trim()
      ? normalizeCaixa(form.caixa.trim(), form.loja || activeStore)
      : null;
    const urlCapaEscolhida = selectedCover
      ? selectedCover.cover || selectedCover.thumb
      : itemEditando?.capa_url ?? null;

    const payloadAtualizacao = {
      titulo: form.titulo.trim(),
      preco: precoSemMascara ?? 0,
      loja: form.loja || null,
      caixa: caixaNormalizada,
      ano: form.ano?.trim() || null,
      ativo: form.ativo !== false,
      capa_url: urlCapaEscolhida ?? null,
      condicoes: form.condicoes?.length ? form.condicoes : null,
    };

    if (temArtista) {
      payloadAtualizacao.artista = form.artista;
    }

    const obsPendente = novaObservacao.trim();
    const tagPrensagemAtual = tipo === CATEGORY_IDS.DISCOS
      ? montarTagPrensagem(seloPrensagem, anoPrensagem)
      : '';

    if (tipo === CATEGORY_IDS.DISCOS) {
      const { texto: observacaoExistente } = separarTagPrensagem(itemEditando?.observacao);
      payloadAtualizacao.observacao = comporObservacao(tagPrensagemAtual, obsPendente || observacaoExistente);
    } else if (obsPendente) {
      payloadAtualizacao.observacao = obsPendente;
    }

    setIsSalvando(true);
    try {
      const snapshotAntes = JSON.parse(JSON.stringify(itemEditando));
      await itemService.updateItem(tipo, itemEditando.id, payloadAtualizacao);

      if (obsPendente) {
        const obsCriada = await movimentacaoService.addObservation(
          tipo,
          itemEditando.id,
          obsPendente,
          tagPrensagemAtual
        );
        const observationRecord = {
          id: obsCriada.id,
          observacao: obsPendente,
          criado_em: new Date().toISOString(),
        };
        setObservacoes((prev) => [observationRecord, ...prev.filter((o) => !o.isLegacy)]);
        setNovaObservacao('');
      }

      const itemAtualizado = { ...itemEditando, ...payloadAtualizacao };
      setItemEditando(itemAtualizado);
      setSelectedCover(null);
      setErroPreco('');

      // Sincronização de cache de capa
      if (suportaDiscogs) {
        const anoLimpo = (payloadAtualizacao.ano || '').trim();
        const chaveBuscaCapa = `${(payloadAtualizacao.artista || '').trim()} ${(payloadAtualizacao.titulo || '').trim()} ${anoLimpo}`
          .trim()
          .toLowerCase();

        if (urlCapaEscolhida) {
          setAlbumCoverCache(`${tipo}_${itemEditando.id}`, chaveBuscaCapa, urlCapaEscolhida);
          setAlbumCoverCache(itemEditando.id, chaveBuscaCapa, urlCapaEscolhida);
          if (typeof window !== 'undefined') {
            try {
              sessionStorage.setItem(`cover_${tipo}_${itemEditando.id}_${chaveBuscaCapa}`, urlCapaEscolhida);
              sessionStorage.setItem(`cover_${itemEditando.id}_${chaveBuscaCapa}`, urlCapaEscolhida);
              sessionStorage.setItem(`cover_${chaveBuscaCapa}`, urlCapaEscolhida);
              sessionStorage.setItem(`cover_${tipo}_${itemEditando.id}`, urlCapaEscolhida);
              sessionStorage.setItem(`cover_${itemEditando.id}`, urlCapaEscolhida);
            } catch (_) {}
          }

          try {
            await fetch('/api/cover', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: itemEditando.id,
                tipo: tipo,
                artista: payloadAtualizacao.artista || '',
                titulo: payloadAtualizacao.titulo || '',
                ano: payloadAtualizacao.ano || '',
                cover: urlCapaEscolhida,
                thumb: urlCapaEscolhida,
              }),
            });
          } catch (erroCapa) {
            console.warn('Erro ao sincronizar capa no servidor:', erroCapa);
          }
        } else {
          clearAlbumCoverCache(`${tipo}_${itemEditando.id}`);
          clearAlbumCoverCache(itemEditando.id);
          if (typeof window !== 'undefined') {
            try {
              const exactKeys = new Set([`cover_${itemEditando.id}`, `cover_${tipo}_${itemEditando.id}`]);
              const prefixoTipo = `cover_${tipo}_${itemEditando.id}_`;
              const prefixoLegado = `cover_${itemEditando.id}_`;
              Object.keys(sessionStorage).forEach((k) => {
                if (exactKeys.has(k) || k.startsWith(prefixoTipo) || k.startsWith(prefixoLegado)) {
                  sessionStorage.removeItem(k);
                }
              });
            } catch (_) {}
          }
        }
      }

      setMensagem({ tipo: 'success', texto: `${tipoNome} atualizado com sucesso!` });
      setResultados((prev) => prev.map((d) => (d.id === itemEditando.id ? itemAtualizado : d)));
      registerUndo(tipo, [snapshotAntes], () => {
        carregarItemPorId(itemEditando.id, tipo);
        buscar();
      });
    } catch (err) {
      setMensagem({ tipo: 'error', texto: err.message });
    } finally {
      setIsSalvando(false);
    }
  };

  const excluir = async (id) => {
    setIsExcluindo(true);
    try {
      const itemParaExcluir = resultados.find((d) => d.id === id) || itemEditando;
      const snapshotAntes = JSON.parse(JSON.stringify(itemParaExcluir));
      const isAtivo = itemParaExcluir?.ativo !== false;
      const reposicaoTaskIds = [];

      await itemService.deleteItemWithMovement(tipo, itemParaExcluir, 'Saída (Excluído via Edição)');

      if (isAtivo) {
        setMensagem({ tipo: 'success', texto: `Saída do ${tipoNome} registrada.` });

        // REGRA 1.3: Reposição automática para itens ativos
        try {
          const reposicoes = await itemService.findReplacements(tipo, {
            titulo: itemParaExcluir?.titulo,
            artista: itemParaExcluir?.artista,
            excludeId: id,
          });
          if (reposicoes && reposicoes.length > 0) {
            adicionarTarefa({
              itemSaida: itemParaExcluir,
              reserva: reposicoes[0],
              totalReservas: reposicoes.length,
              categoria: tipo,
            });
            reposicaoTaskIds.push(`${tipo}_${reposicoes[0].id}`);
          }
        } catch (e) {
          console.warn('Erro ao buscar reposições após exclusão:', e);
        }
      } else {
        setMensagem({ tipo: 'success', texto: `${tipoNome} (Inativo) excluído com sucesso.` });
      }

      setConfirmarExclusao(null);
      setResultados((prev) => prev.filter((d) => d.id !== id));
      const undoMovements = isAtivo
        ? [{
            itemId: id,
            payload: movimentacaoService.createMovementPayload(
              tipo,
              id,
              'entrada',
              itemParaExcluir.quantidade || 1,
              'Estorno de saída (desfazer exclusão)',
            ),
          }]
        : [];
      registerUndo(
        tipo,
        [snapshotAntes],
        () => {
          if (itemEditando && itemEditando.id === id) {
            carregarItemPorId(id, tipo);
          }
          buscar();
        },
        undoMovements,
        reposicaoTaskIds.length > 0 ? { reposicaoTaskIds } : undefined
      );
      return true;
    } catch (err) {
      setConfirmarExclusao(null);
      setMensagem({ tipo: 'error', texto: err.message });
      return false;
    } finally {
      setIsExcluindo(false);
    }
  };

  const getCampoIdObservacao = (categoriaAlvo = tipo) =>
    categoriaAlvo === 'discos'
      ? 'disco_id'
      : categoriaAlvo === 'dvds'
      ? 'dvd_id'
      : categoriaAlvo === 'cds'
      ? 'cd_id'
      : 'vhs_id';

  const getTagPrensagemAtual = () => {
    if (tipo !== CATEGORY_IDS.DISCOS) return '';
    return (
      montarTagPrensagem(seloPrensagem, anoPrensagem) ||
      separarTagPrensagem(itemEditando?.observacao).tag
    );
  };

  const carregarObservacoes = async (id, itemFallback, categoriaAlvo = tipo) => {
    setLoadingObs(true);
    try {
      const { data } = await supabase
        .from('observacoes_disco')
        .select('*')
        .eq(getCampoIdObservacao(categoriaAlvo), id)
        .order('criado_em', { ascending: false });

      let lista = data || [];
      const itemAlvo = itemFallback || itemEditando;
      const { texto: textoSemTag } = separarTagPrensagem(itemAlvo?.observacao);
      if (lista.length === 0 && textoSemTag) {
        lista = [
          {
            id: `legado_${id}`,
            observacao: textoSemTag,
            criado_em: itemAlvo.created_at || itemAlvo.criado_em || new Date().toISOString(),
            isLegacy: true,
          },
        ];
      }
      setObservacoes(lista);
    } catch (err) {
      console.error('Erro ao carregar observações:', err);
      setObservacoes([]);
    } finally {
      setLoadingObs(false);
    }
  };

  const adicionarObservacao = async () => {
    if (!novaObservacao.trim()) return;
    try {
      const observationText = novaObservacao.trim();
      const tagAtual = getTagPrensagemAtual();
      const data = await movimentacaoService.addObservation(tipo, itemEditando.id, observationText, tagAtual);
      const observationRecord = {
        id: data.id,
        observacao: observationText,
        criado_em: new Date().toISOString(),
      };
      const obsComposta = comporObservacao(tagAtual, observationText);
      setObservacoes((prev) => [observationRecord, ...prev.filter((o) => !o.isLegacy)]);
      setNovaObservacao('');
      setItemEditando((prev) => ({ ...prev, observacao: obsComposta }));
    } catch (err) {
      if (err.message && err.message.includes('disco_id') && err.message.includes('not-null')) {
        setMensagem({
          tipo: 'error',
          texto:
            'O banco ainda não está preparado para observações de todas as categorias. Aplique a migration 20261022_atomic_stock_operations.sql antes de publicar esta versão.',
        });
      } else {
        setMensagem({ tipo: 'error', texto: `Erro ao adicionar observação: ${err.message}` });
      }
    }
  };

  const excluirObservacao = async (obsOrId) => {
    const id = typeof obsOrId === 'object' ? obsOrId.id : obsOrId;
    const isLegacy = typeof obsOrId === 'object' ? obsOrId.isLegacy : String(id).startsWith('legado_');
    const tagAtual = getTagPrensagemAtual();
    try {
      if (isLegacy) {
        const observacaoPreservada = comporObservacao(tagAtual, null);
        await itemService.updateItem(tipo, itemEditando.id, { observacao: observacaoPreservada });
        setObservacoes((prev) => prev.filter((o) => o.id !== id));
        setItemEditando((prev) => ({ ...prev, observacao: observacaoPreservada }));
      } else {
        await movimentacaoService.deleteObservation(tipo, itemEditando.id, id);
        const remaining = observacoes.filter((observation) => observation.id !== id && !observation.isLegacy);
        const nextObsComp = comporObservacao(tagAtual, remaining[0]?.observacao || null);
        // Rede de segurança enquanto a migration SQL não estiver aplicada
        await itemService.updateItem(tipo, itemEditando.id, { observacao: nextObsComp });
        setObservacoes((prev) => prev.filter((o) => o.id !== id));
        setItemEditando((prev) => ({ ...prev, observacao: nextObsComp }));
      }
    } catch (err) {
      setMensagem({ tipo: 'error', texto: `Erro ao excluir observação: ${err.message}` });
    }
  };

  if (tela === 'edicao' && itemEditando) {
    return (
      <div className="pageContainer">
        <div
          className="topHeader"
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-start',
            gap: '16px',
            flexWrap: 'wrap',
          }}
        >
          <button className="btn btn-secondary btn-back" style={{ flexShrink: 0 }} onClick={voltarParaBusca}>
            ← Voltar
          </button>
          <div
            className="titleGroup"
            style={{ flex: 1, minWidth: '200px', display: 'flex', alignItems: 'center', gap: '12px' }}
          >
            {(suportaDiscogs || selectedCover || itemEditando?.capa_url) && (
              <AlbumCover
                artista={form.artista}
                titulo={form.titulo}
                ano={form.ano}
                id={itemEditando?.id}
                capaUrl={
                  selectedCover ? selectedCover.thumb || selectedCover.cover : itemEditando?.capa_url
                }
                size={48}
                tipo={tipo}
              />
            )}
            <div>
              <h1 className="page-title" style={{ textAlign: 'left', margin: 0, fontSize: '20px' }}>
                Editando {tipoNome}
              </h1>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                ID #{itemEditando.id} • {itemEditando.loja || 'Sem loja'}
              </span>
            </div>
          </div>
        </div>

        <AlertMessage message={mensagem} onClose={() => setMensagem(null)} />

        <div className="mainCard">
          <div className="form-container-desktop" style={{ marginTop: '16px' }}>
            <div className="form-two-columns">
              {/* Bloco 1: Identificação da Obra */}
            <div className="form-section-card">
              <div className="form-section-header">
                <PiMusicNotesSimple size={18} color="var(--accent-text)" />
                <h3 className="form-section-title">Identificação da Obra</h3>
              </div>

              {suportaDiscogs && (
                <DiscogsSearchSection
                  query={queryDiscogs}
                  onQueryChange={setQueryDiscogs}
                  onSearch={() =>
                    searchByQuery(queryDiscogs, {
                      onError: (msg) => setMensagem({ tipo: 'error', texto: msg }),
                    })
                  }
                  isSearching={isSearchingDiscogs}
                  results={discogsResults}
                  showDropdown={showDiscogsDropdown}
                  onCloseDropdown={() => setShowDiscogsDropdown(false)}
                  onSelectResult={handleSelectDiscogsResult}
                  onOpenCoverScanner={() => setIsCoverScannerOpen(true)}
                  onOpenBarcodeScanner={() => {
                    setScannerTarget('discogs');
                    setIsScannerOpen(true);
                  }}
                  onOpenOcrScanner={() => {
                    setScannerTarget('discogs');
                    setIsOcrOpen(true);
                  }}
                />
              )}

              {!suportaDiscogs && (
                <div className="discogs-scanners-row">
                  <button type="button" onClick={() => setIsCoverScannerOpen(true)} className="discogs-scanner-chip">
                    <IoCamera size={15} /> {selectedCover ? 'Trocar foto da capa' : 'Foto da capa'}
                  </button>
                </div>
              )}

              <div
                className="form-row"
                style={{
                  position: 'relative',
                  zIndex: mostrarSugestoesArtista || mostrarSugestoesTitulo ? 50 : 1,
                }}
              >
                {temArtista && (
                  <div
                    className="form-group"
                    style={{ position: 'relative', zIndex: mostrarSugestoesArtista ? 60 : 1 }}
                  >
                    <label>Artista</label>
                    <input
                      name="artista"
                      value={form.artista}
                      onChange={handleChange}
                      onFocus={() => {
                        if (sugestoesArtista.length > 0) setMostrarSugestoesArtista(true);
                      }}
                      onBlur={() => setTimeout(() => setMostrarSugestoesArtista(false), 200)}
                      autoComplete="off"
                    />
                    {mostrarSugestoesArtista && (
                      <ul className="sugestoes-dropdown">
                        {sugestoesArtista.map((sug, idx) => (
                          <li
                            key={idx}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              selectSuggestion(sug, 'artista');
                            }}
                          >
                            {sug}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <div
                  className="form-group"
                  style={{ position: 'relative', zIndex: mostrarSugestoesTitulo ? 60 : 1 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label style={{ marginBottom: 0 }}>Título *</label>
                    {temArtista && (
                      <button
                        type="button"
                        onClick={() => setForm((prev) => ({ ...prev, titulo: prev.artista }))}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--accent-text)',
                          cursor: 'pointer',
                          fontSize: '12px',
                        }}
                        title="Copiar artista para o campo título"
                      >
                        Usar Artista
                      </button>
                    )}
                  </div>
                  <input
                    name="titulo"
                    value={form.titulo}
                    onChange={handleChange}
                    onFocus={() => {
                      if (sugestoesTitulo.length > 0) setMostrarSugestoesTitulo(true);
                    }}
                    onBlur={() => setTimeout(() => setMostrarSugestoesTitulo(false), 200)}
                    autoComplete="off"
                  />
                  {mostrarSugestoesTitulo && (
                    <ul className="sugestoes-dropdown">
                      {sugestoesTitulo.map((sug, idx) => (
                        <li
                          key={idx}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectSuggestion(sug, 'titulo');
                          }}
                        >
                          {temArtista && sug.artista ? `${sug.artista} — ${sug.titulo}` : sug.titulo}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="form-row">
                <div className="form-group" style={{ maxWidth: '200px' }}>
                  <label>Ano</label>
                  <input
                    name="ano"
                    type="text"
                    value={form.ano || ''}
                    onChange={handleChange}
                    placeholder="Ex: 1982"
                  />
                </div>
              </div>

              {tipo === CATEGORY_IDS.DISCOS && (
                <PrensagemSelector
                  selo={seloPrensagem}
                  onSeloChange={setSeloPrensagem}
                  anoPrensagem={anoPrensagem}
                  onAnoPrensagemChange={setAnoPrensagem}
                />
              )}

              <CondicaoSelector
                condicoes={form.condicoes || []}
                ehDisco={tipo === CATEGORY_IDS.DISCOS}
                onChange={(condicoes) => setForm((prev) => ({ ...prev, condicoes }))}
              />
            </div>

              {/* Bloco 2: Estoque & Localização */}
              <div className="form-section-card">
              <div className="form-section-header">
                <MdInventory2 size={18} color="var(--accent-text)" />
                <h3 className="form-section-title">Estoque & Localização</h3>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Loja {form.ativo !== false ? '*' : '(Opcional)'}</label>
                  <select name="loja" value={form.loja || ''} onChange={handleChange} aria-required={form.ativo !== false}>
                    <option value="">Nenhuma / Sem Loja</option>
                    {STORE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '4px',
                    }}
                  >
                    <label style={{ marginBottom: 0 }}>
                      {(form.loja === 'Loja 1' || form.loja === 'Loja 2') && tipo === CATEGORY_IDS.DISCOS
                        ? 'Caixa'
                        : 'Localização'}
                    </label>
                    {(form.loja === 'Loja 1' || form.loja === 'Loja 2') &&
                      tipo === CATEGORY_IDS.DISCOS && (
                        <button
                          type="button"
                          onClick={() => setCustomCaixaMode(!customCaixaMode)}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: 'var(--accent-text)',
                            cursor: 'pointer',
                            fontSize: '12px',
                            fontWeight: 500,
                          }}
                        >
                          {customCaixaMode ? '← Selecionar da lista' : '+ Digitar outra'}
                        </button>
                      )}
                  </div>

                  {(form.loja === 'Loja 1' || form.loja === 'Loja 2') &&
                  tipo === CATEGORY_IDS.DISCOS &&
                  !customCaixaMode ? (
                    <select name="caixa" value={form.caixa || ''} onChange={handleChange}>
                      <option value="">Selecione a caixa</option>
                      {caixas.map((c) => (
                        <option key={`${c.caixa}-${c.loja}`} value={c.caixa}>
                          {c.label}
                        </option>
                      ))}
                      {form.caixa && !caixas.some((c) => c.caixa === form.caixa) && (
                        <option value={form.caixa}>{form.caixa} (Personalizada)</option>
                      )}
                    </select>
                  ) : (
                    <>
                      <input
                        name="caixa"
                        type="text"
                        list="caixas-list"
                        value={form.caixa || ''}
                        onChange={handleChange}
                        onBlur={() => handleCaixaBlur(form.loja || activeStore)}
                        placeholder={
                          form.loja === 'Loja 2'
                            ? 'Ex: Caixa 5B, 5b...'
                            : form.loja === 'Loja 1' && tipo === CATEGORY_IDS.DISCOS
                            ? 'Ex: 15'
                            : 'Ex: 15, Estante A...'
                        }
                        autoComplete="off"
                      />
                      <datalist id="caixas-list">
                        {caixas.map((c) => (
                          <option key={`${c.caixa}-${c.loja}`} value={c.caixa}>
                            {c.label} {!activeStore && c.loja ? `(${c.loja})` : ''}
                          </option>
                        ))}
                      </datalist>
                    </>
                  )}
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Preço (R$) {form.ativo !== false ? '*' : '(Opcional)'}</label>
                  <input
                    name="preco"
                    type="text"
                    inputMode="numeric"
                    value={form.preco}
                    onChange={(e) => {
                      handleChange(e);
                      if (erroPreco && !lerPrecoInteiro(e.target.value).erro) {
                        setErroPreco('');
                      }
                    }}
                    onBlur={() => {
                      const { texto, erro } = normalizarPrecoNoBlur(form.preco);
                      if (texto !== form.preco) {
                        setForm((prev) => ({ ...prev, preco: texto }));
                      }
                      setErroPreco(mensagemErroPreco(erro));
                    }}
                    aria-required={form.ativo !== false}
                    aria-invalid={erroPreco ? 'true' : undefined}
                    placeholder="Ex: 50"
                  />
                  {erroPreco && (
                    <span role="alert" style={{ color: 'var(--danger)', fontSize: '12px', display: 'block', marginTop: '4px' }}>
                      {erroPreco}
                    </span>
                  )}
                </div>
                <div
                  className="form-group"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'flex-end',
                    marginBottom: '8px',
                  }}
                >
                  <StatusSwitch
                    ativo={form.ativo !== false}
                    onChange={(novoAtivo) => setForm((prev) => ({ ...prev, ativo: novoAtivo }))}
                  />
                </div>
              </div>
            </div>

            </div>

            {/* Bloco 3: Observações em Largura Total */}
            <ItemObservacoesSection
              tipoNome={tipoNome}
              observacoes={observacoes}
              novaObservacao={novaObservacao}
              onNovaObservacaoChange={setNovaObservacao}
              onAdicionarObservacao={adicionarObservacao}
              onExcluirObservacao={excluirObservacao}
              loading={loadingObs}
            />

            {/* Ações de Edição */}
            <div className="edit-actions">
              <button
                type="button"
                className="btn btn-danger btn-delete-item"
                onClick={() => setConfirmarExclusao(itemEditando.id)}
              >
                Excluir este item
              </button>
              <button
                type="button"
                className="btn btn-primary btn-save-item"
                onClick={salvar}
                disabled={isSalvando}
              >
                {isSalvando ? 'Salvando...' : 'Salvar Alterações'}
              </button>
            </div>
          </div>
        </div>

        <ConfirmModal
          isOpen={!!confirmarExclusao}
          title={itemEditando?.ativo !== false ? 'Confirmar Saída' : 'Confirmar Exclusão'}
          message={
            <span>
              Tem certeza que deseja {itemEditando?.ativo !== false ? 'registrar a saída de' : 'excluir o item reserva'}{' '}
              <strong>
                {temArtista && itemEditando?.artista ? `${itemEditando.artista} — ` : ''}
                {itemEditando?.titulo}
              </strong>
              ?<br />
              {itemEditando?.ativo !== false
                ? 'Esta ação atualizará o estoque físico e registrará a saída no histórico.'
                : 'Esta ação removerá o item inativo do estoque.'}
            </span>
          }
          confirmText={itemEditando?.ativo !== false ? 'Sim, registrar saída' : 'Sim, excluir'}
          cancelText="Cancelar"
          variant="danger"
          isSubmitting={isExcluindo}
          onConfirm={async () => {
            const id = confirmarExclusao;
            const ok = await excluir(id);
            if (ok) {
              voltarParaBusca();
            }
          }}
          onClose={() => {
            if (!isExcluindo) setConfirmarExclusao(null);
          }}
        />

        <BarcodeScannerModal
          isOpen={isScannerOpen}
          onClose={() => setIsScannerOpen(false)}
          onScan={handleBarcodeScan}
        />

        <OcrScannerModal
          isOpen={isOcrOpen}
          onClose={() => setIsOcrOpen(false)}
          onScan={handleOcrScan}
        />

        <CoverScannerModal
          isOpen={isCoverScannerOpen}
          onClose={() => setIsCoverScannerOpen(false)}
          onCoverRecognized={suportaDiscogs ? handleCoverRecognized : undefined}
          onOwnPhoto={handleOwnPhoto}
        />
      </div>
    );
  }

  return (
    <div className="pageContainer">
      <div className="topHeader">
        <div className="titleGroup">
          <TbTools size={28} color="var(--title-icon)" />
          <h1 className="page-title">Editar ou Excluir</h1>
        </div>
      </div>

      <div className="mainCard">
        <CategoryTabs
          activeTab={tipo}
          onTabChange={(novaTab) => {
            setTipo(novaTab);
            setResultados([]);
            setScannerBuscaResultados([]);
            setScannerBuscaCodigo('');
            jaBuscouRef.current = false;
            setMensagem(null);
            setItemEditando(null);
            setTela('busca');
          }}
        />
        <AlertMessage message={mensagem} onClose={() => setMensagem(null)} />

        <div className="filterCard" style={{ marginTop: '16px' }}>
          <div className="form-group" style={{ width: '100%', marginBottom: '10px', position: 'relative' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <FaMagnifyingGlass /> Buscar por{' '}
              {tipo === CATEGORY_IDS.DVDS || tipo === CATEGORY_IDS.VHS ? 'título' : 'artista ou título'}
            </label>
            <div className="discogs-search-row">
              <input
                value={termo}
                onChange={(e) => setTermo(e.target.value)}
                placeholder="Ex: Beatles..."
                onKeyDown={(e) => e.key === 'Enter' && buscar()}
              />
              <button type="button" className="discogs-btn-buscar" onClick={() => buscar()}>
                <FaMagnifyingGlass size={13} /> Buscar
              </button>
            </div>
            <div className="discogs-scanners-row">
              <button
                type="button"
                onClick={() => {
                  setScannerTarget('busca');
                  setIsScannerOpen(true);
                }}
                className="discogs-scanner-chip discogs-scanner-chip--mobile-only"
                title="Escanear código de barras para localizar no estoque"
              >
                <FaBarcode size={14} /> Barras
              </button>
              <button
                type="button"
                onClick={() => {
                  setScannerTarget('busca');
                  setIsOcrOpen(true);
                }}
                className="discogs-scanner-chip discogs-scanner-chip--mobile-only"
                title="Ler código de catálogo com a câmera (OCR)"
              >
                <MdDocumentScanner size={16} /> OCR
              </button>
            </div>
            {scannerBuscaResultados.length > 0 && (
              <ul
                className="sugestoes-dropdown"
                style={{ position: 'relative', top: 0, left: 0, right: 0, marginTop: '8px', maxHeight: '260px', overflowY: 'auto' }}
              >
                <li
                  className="sugestoes-header"
                  style={{
                    background: 'var(--bg-card)',
                    padding: '8px 10px',
                    fontSize: '12px',
                    borderBottom: '1px solid var(--border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                  }}
                >
                  <span>Edições para &quot;{scannerBuscaCodigo}&quot;:</span>
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                    <button
                      type="button"
                      onClick={() => {
                        const cod = scannerBuscaCodigo;
                        setScannerBuscaResultados([]);
                        setScannerBuscaCodigo('');
                        setTermo(cod);
                        buscar(cod);
                      }}
                      style={{
                        color: 'var(--accent-text)',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: '12px',
                      }}
                    >
                      Buscar código bruto
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setScannerBuscaResultados([]);
                        setScannerBuscaCodigo('');
                      }}
                      style={{
                        color: 'var(--text-muted)',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      Fechar (X)
                    </button>
                  </div>
                </li>
                {scannerBuscaResultados.map((res) => (
                  <li
                    key={res.id}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      aplicarResultadoScannerNaBusca(res, scannerBuscaCodigo);
                    }}
                    style={{ padding: '8px 10px', cursor: 'pointer' }}
                  >
                    <span className="sugestoes-title" style={{ fontWeight: 500, display: 'block' }}>
                      {res.title}
                    </span>
                    <span className="sugestoes-meta" style={{ fontSize: '12px' }}>
                      {[res.year, res.catno, res.country].filter(Boolean).join(' • ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input
              type="checkbox"
              id="mostrarInativos"
              checked={mostrarInativos}
              onChange={(e) => {
                const checked = e.target.checked;
                setMostrarInativos(checked);
                if (jaBuscouRef.current && termo.trim()) {
                  buscar(termo, checked);
                }
              }}
              style={{ width: 'auto', accentColor: 'var(--accent)' }}
            />
            <label
              htmlFor="mostrarInativos"
              style={{ fontSize: '13px', cursor: 'pointer', color: 'var(--text)' }}
            >
              Incluir inativos na busca
            </label>
          </div>
        </div>

        {resultados.length > 0 && (
          <div className="table-responsive">
            <table>
              <thead>
                <tr>
                  <th>Localização</th>
                  {temArtista && <th>Artista</th>}
                  <th>Título</th>
                  <th style={{ whiteSpace: 'nowrap' }}>Loja</th>
                  <th style={{ whiteSpace: 'nowrap' }}>Preço</th>
                  <th>Status</th>
                  <th style={{ width: '80px' }}>Ação</th>
                </tr>
              </thead>
              <tbody>
                {resultados
                  .filter((item) => mostrarInativos || item.ativo !== false)
                  .map((item) => (
                    <tr key={item.id} style={item.ativo === false ? { opacity: 0.5 } : {}}>
                      <td data-label="Local">{formatCaixa(item.caixa, item.loja)}</td>
                      {temArtista && <td data-label="Artista">{item.artista}</td>}
                      <td data-label="Título">{item.titulo}</td>
                      <td data-label="Loja" style={{ whiteSpace: 'nowrap' }}>
                        {item.loja ? (
                          <span className={`loja-badge ${item.loja === 'Loja 1' ? 'loja-badge-1' : item.loja === 'Loja 2' ? 'loja-badge-2' : ''}`}>
                            {item.loja}
                          </span>
                        ) : '—'}
                      </td>
                      <td data-label="Preço" style={{ whiteSpace: 'nowrap', color: 'var(--price)', fontWeight: 500 }}>
                        R$ {Number(item.preco || 0).toFixed(2).replace('.', ',')}
                      </td>
                      <td data-label="Status">
                        <span className={`badge ${item.ativo !== false ? 'badge-entrada' : 'badge-saida'}`}>
                          {item.ativo !== false ? 'Ativo' : 'Inativo'}
                        </span>
                      </td>
                      <td data-label="Ação">
                        <button className="btn btn-primary" onClick={() => abrirEdicao(item)}>
                          Editar
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <BarcodeScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={handleBarcodeScan}
      />

      <OcrScannerModal
        isOpen={isOcrOpen}
        onClose={() => setIsOcrOpen(false)}
        onScan={handleOcrScan}
      />

      <CoverScannerModal
        isOpen={isCoverScannerOpen}
        onClose={() => setIsCoverScannerOpen(false)}
        onCoverRecognized={handleCoverRecognized}
      />
    </div>
  );
}

export default function EditarExcluir() {
  return (
    <Suspense fallback={<p>Carregando...</p>}>
      <EditarExcluirContent />
    </Suspense>
  );
}
