const RE_CAIXA_NUMERICA = /^(?:caixa|c)?\s*(\d+)\s*([a-z]*)$/i;
const RE_SUFIXO_B = /^(?:caixa|c)?\s*(\d+)\s*b$/i;
const RE_NUMERO = /^(?:caixa|c)?\s*(\d+)$/i;

const comparadorNatural = new Intl.Collator('pt-BR', {
  sensitivity: 'base',
  numeric: true,
  ignorePunctuation: true,
});

function rankLojaDaCaixa(loja, raw) {
  const lojaNormalizada = String(loja ?? '').trim();
  if (lojaNormalizada === 'Loja 1') return 0;
  if (lojaNormalizada === 'Loja 2') return 1;
  if (lojaNormalizada) return 2;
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
  if (!raw) {
    return {
      vazia: true,
      rankLoja: 3,
      grupo: 2,
      numero: 0,
      sufixo: '',
      texto: '',
    };
  }

  const rankLoja = rankLojaDaCaixa(loja, raw);
  const matchNumerica = raw.match(RE_CAIXA_NUMERICA);

  if (matchNumerica) {
    const numero = Number.parseInt(matchNumerica[1], 10);
    let sufixo = (matchNumerica[2] || '').toLowerCase();
    if (String(loja ?? '').trim() === 'Loja 2' && !sufixo) {
      sufixo = 'b';
    }
    const texto = sufixo === 'b'
      ? `Caixa ${numero}B`
      : sufixo
        ? `Caixa ${numero}${sufixo.toUpperCase()}`
        : String(numero);

    return {
      vazia: false,
      rankLoja,
      grupo: 0,
      numero,
      sufixo,
      texto,
    };
  }

  return {
    vazia: false,
    rankLoja,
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
    return 0;
  }

  const cmp =
    (chaveA.rankLoja - chaveB.rankLoja) ||
    (chaveA.grupo - chaveB.grupo) ||
    (chaveA.numero - chaveB.numero) ||
    comparadorNatural.compare(chaveA.sufixo, chaveB.sufixo) ||
    comparadorNatural.compare(chaveA.texto, chaveB.texto);

  return direcao === 'desc' ? -cmp : cmp;
}

function compararIds(idA, idB) {
  if (typeof idA === 'number' && typeof idB === 'number') {
    return idA - idB;
  }
  return comparadorNatural.compare(String(idA ?? ''), String(idB ?? ''));
}

function compararDesempateItem(itemA, itemB, isVideo) {
  if (!isVideo) {
    const cmpArtista = comparadorNatural.compare(itemA.artista || '', itemB.artista || '');
    if (cmpArtista !== 0) return cmpArtista;
  }
  const cmpTitulo = comparadorNatural.compare(itemA.titulo || '', itemB.titulo || '');
  if (cmpTitulo !== 0) return cmpTitulo;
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
