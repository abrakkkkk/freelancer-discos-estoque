// Tag de prensagem gravada como prefixo em `observacao`: "[Selo • Ano] texto livre".

const TAG_RE = /^\s*(\[[^\]\n]+\])\s*/;

/** "[WEA • 1989] capa rasgada" -> { tag: "[WEA • 1989]", texto: "capa rasgada" } */
export function separarTagPrensagem(observacao) {
  if (observacao === null || observacao === undefined) return { tag: '', texto: '' };
  const valor = String(observacao);
  const match = valor.match(TAG_RE);
  if (!match) return { tag: '', texto: valor.trim() };
  return { tag: match[1], texto: valor.slice(match[0].length).trim() };
}

/** Monta a tag a partir de selo e ano ("WEA", "1989" -> "[WEA • 1989]"). */
export function montarTagPrensagem(selo, ano) {
  const partes = [String(selo ?? '').trim(), String(ano ?? '').trim()].filter(Boolean);
  return partes.length ? `[${partes.join(' • ')}]` : '';
}

/** Junta tag + texto sem duplicar a tag. Retorna null quando não sobra nada. */
export function comporObservacao(tag, texto) {
  const tagLimpa = String(tag ?? '').trim();
  let corpo = String(texto ?? '').trim();
  if (tagLimpa && corpo.startsWith(tagLimpa)) {
    corpo = corpo.slice(tagLimpa.length).trim();
  }
  const resultado = [tagLimpa, corpo].filter(Boolean).join(' ');
  return resultado || null;
}
