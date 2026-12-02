const RE_CAIXA_NUMERICA =
  /^(?:(?:caixa|cx\.?)(?:\s*(?:n[°º.]?|#|-))?\s*|c\s*)?(\d+)(?:\s*[-/]?\s*([a-z]{1,2}))?$/i;
const RE_SUFIXO_B =
  /^(?:(?:caixa|cx\.?)(?:\s*(?:n[°º.]?|#|-))?\s*|c\s*)?(\d+)\s*[-/]?\s*b$/i;
const RE_NUMERO =
  /^(?:(?:caixa|cx\.?)(?:\s*(?:n[°º.]?|#|-))?\s*|c\s*)?(\d+)$/i;
const RE_CAIXA_VAZIA_PLACEHOLDER = /^[-—–]+$/;

const comparadorNatural = new Intl.Collator('pt-BR', {
  sensitivity: 'base',
  numeric: true,
  ignorePunctuation: true,
});

/**
 * Normaliza a prioridade da loja: Loja 1 (0) -> Loja 2 (1) -> outras lojas (2) -> vazia/nula (3).
 */
export function rankLoja(loja) {
  const normalizada = String(loja ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (normalizada === 'loja 1' || normalizada === 'loja1') return 0;
  if (normalizada === 'loja 2' || normalizada === 'loja2') return 1;
  if (normalizada) return 2;
  return 3;
}

/**
 * Infere a prioridade da loja do item (usando `loja` explícita e, quando ausente, o formato da caixa).
 */
export function rankLojaDoItem(item) {
  const rankExplicito = rankLoja(item?.loja);
  if (rankExplicito < 3) return rankExplicito;

  const raw = String(item?.caixa ?? '').trim();
  if (!raw || RE_CAIXA_VAZIA_PLACEHOLDER.test(raw)) return 3;
  if (RE_SUFIXO_B.test(raw)) return 1;
  if (RE_NUMERO.test(raw)) return 0;
  return 2;
}

function rankLojaDaCaixa(loja, raw) {
  const rankExplicito = rankLoja(loja);
  if (rankExplicito < 3) return rankExplicito;
  if (RE_SUFIXO_B.test(raw)) return 1;
  if (RE_NUMERO.test(raw)) return 0;
  return 2;
}

/**
 * Extrai a chave de ordenação natural de uma caixa/localização.
 * Caixas vazias ou nulas são marcadas para ficarem sempre ao final.
 */
export function extrairChaveOrdemCaixa(caixa, loja = '') {
  const raw = String(caixa ?? '').trim();
  if (!raw || RE_CAIXA_VAZIA_PLACEHOLDER.test(raw)) {
    return {
      vazia: true,
      rankLoja: rankLoja(loja),
      grupo: 2,
      numero: 0,
      sufixo: '',
      texto: '',
    };
  }

  const rankLojaValor = rankLojaDaCaixa(loja, raw);
  const matchNumerica = raw.match(RE_CAIXA_NUMERICA);

  if (matchNumerica) {
    const numero = Number.parseInt(matchNumerica[1], 10);
    let sufixo = (matchNumerica[2] || '').toLowerCase();
    if (rankLoja(loja) === 1 && !sufixo) {
      sufixo = 'b';
    }
    const texto = sufixo === 'b'
      ? `Caixa ${numero}B`
      : sufixo
        ? `Caixa ${numero}${sufixo.toUpperCase()}`
        : String(numero);

    return {
      vazia: false,
      rankLoja: rankLojaValor,
      grupo: 0,
      numero,
      sufixo,
      texto,
    };
  }

  return {
    vazia: false,
    rankLoja: rankLojaValor,
    grupo: 1,
    numero: 0,
    sufixo: '',
    texto: raw,
  };
}

/**
 * Compara duas chaves de caixa em ordem natural.
 * Itens sem caixa ficam sempre por último, tanto em 'asc' quanto em 'desc'.
 */
export function compararChavesCaixa(chaveA, chaveB, direcao = 'asc') {
  if (chaveA.vazia !== chaveB.vazia) {
    return chaveA.vazia ? 1 : -1;
  }
  if (chaveA.vazia && chaveB.vazia) {
    return chaveA.rankLoja - chaveB.rankLoja;
  }

  const cmp =
    (chaveA.rankLoja - chaveB.rankLoja) ||
    (chaveA.grupo - chaveB.grupo) ||
    (chaveA.numero - chaveB.numero) ||
    (chaveA.sufixo === chaveB.sufixo ? 0 : comparadorNatural.compare(chaveA.sufixo, chaveB.sufixo)) ||
    (chaveA.texto === chaveB.texto ? 0 : comparadorNatural.compare(chaveA.texto, chaveB.texto));

  return direcao === 'desc' ? -cmp : cmp;
}

function compararIds(idA, idB) {
  if (typeof idA === 'number' && typeof idB === 'number') {
    return idA - idB;
  }
  const sA = String(idA ?? '');
  const sB = String(idB ?? '');
  return sA === sB ? 0 : comparadorNatural.compare(sA, sB);
}

function compararDesempateItem(itemA, itemB, isVideo) {
  if (!isVideo) {
    const aArt = itemA.artista || '';
    const bArt = itemB.artista || '';
    if (aArt !== bArt) {
      const cmpArtista = comparadorNatural.compare(aArt, bArt);
      if (cmpArtista !== 0) return cmpArtista;
    }
  }
  const aTit = itemA.titulo || '';
  const bTit = itemB.titulo || '';
  if (aTit !== bTit) {
    const cmpTitulo = comparadorNatural.compare(aTit, bTit);
    if (cmpTitulo !== 0) return cmpTitulo;
  }
  return compararIds(itemA.id, itemB.id);
}

/**
 * Compara dois itens do catálogo por caixa (ordem natural) e desempata por artista/título/id.
 */
export function compararItensPorCaixa(itemA, itemB, { direcao = 'asc', isVideo = false } = {}) {
  const chaveA = extrairChaveOrdemCaixa(itemA?.caixa, itemA?.loja);
  const chaveB = extrairChaveOrdemCaixa(itemB?.caixa, itemB?.loja);
  const cmpCaixa = compararChavesCaixa(chaveA, chaveB, direcao);
  if (cmpCaixa !== 0) return cmpCaixa;
  return compararDesempateItem(itemA, itemB, isVideo);
}

/**
 * Ordena uma lista de itens por caixa sem mutar o array original.
 */
export function ordenarItensPorCaixa(itens = [], { direcao = 'asc', isVideo = false } = {}) {
  return itens
    .map((item) => ({
      item,
      chave: extrairChaveOrdemCaixa(item?.caixa, item?.loja),
    }))
    .sort((a, b) => {
      const cmpCaixa = compararChavesCaixa(a.chave, b.chave, direcao);
      if (cmpCaixa !== 0) return cmpCaixa;
      return compararDesempateItem(a.item, b.item, isVideo);
    })
    .map(({ item }) => item);
}
