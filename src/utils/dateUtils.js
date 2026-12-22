/**
 * Utilitários de manipulação e formatação de datas
 */

const TIMEZONE_SAO_PAULO = 'America/Sao_Paulo';
const TIMEZONE_SUFFIX_RE = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

function parseIsoTimestamp(dataIso) {
  if (dataIso instanceof Date) {
    return Number.isNaN(dataIso.getTime()) ? null : dataIso;
  }
  const str = String(dataIso).trim();
  if (!str) return null;
  const normalized = TIMEZONE_SUFFIX_RE.test(str) ? str : `${str}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getDateKeySaoPaulo(date) {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: TIMEZONE_SAO_PAULO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  return `${map.year}-${map.month}-${map.day}`;
}

/**
 * Formata um timestamp ISO completo em pt-BR no fuso America/Sao_Paulo (ex: "22/12/2026, 13:06:26").
 * Trata corretamente strings com `Z`, `+00:00`, `-03:00` ou sem fuso.
 */
export function formatarDataHoraCompleta(dataIso) {
  if (!dataIso) return '—';
  try {
    const dataObj = parseIsoTimestamp(dataIso);
    if (!dataObj) return String(dataIso);
    return dataObj.toLocaleString('pt-BR', { timeZone: TIMEZONE_SAO_PAULO });
  } catch (_) {
    return String(dataIso);
  }
}

/**
 * Formata um timestamp ISO em formato relativo amigável em pt-BR (ex: "Hoje às 14:30", "Ontem às 09:15", "10/10/2026 • 11:20")
 */
export function formatarDataHoraRelativa(dataIso, agora = new Date()) {
  if (!dataIso) return '—';
  try {
    const dataObj = parseIsoTimestamp(dataIso);
    if (!dataObj) return String(dataIso);

    const refAgora = parseIsoTimestamp(agora) || new Date();
    const dataKey = getDateKeySaoPaulo(dataObj);
    const hojeKey = getDateKeySaoPaulo(refAgora);

    const hora = dataObj.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: TIMEZONE_SAO_PAULO,
    });

    if (dataKey === hojeKey) return `Hoje às ${hora}`;

    const [ano, mes, dia] = hojeKey.split('-').map(Number);
    const ontemKey = getDateKeySaoPaulo(new Date(Date.UTC(ano, mes - 1, dia - 1, 12, 0, 0)));
    if (dataKey === ontemKey) {
      return `Ontem às ${hora}`;
    }

    return `${dataObj.toLocaleDateString('pt-BR', { timeZone: TIMEZONE_SAO_PAULO })} • ${hora}`;
  } catch (_) {
    return String(dataIso);
  }
}
