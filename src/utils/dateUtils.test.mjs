import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatarDataHoraCompleta, formatarDataHoraRelativa } from './dateUtils.js';

describe('formatarDataHoraRelativa', () => {
  const refAgora = '2026-12-22T15:00:00Z'; // 22/12/2026 12:00 em America/Sao_Paulo (-03:00)

  it('returns em dash for empty input and falls back on invalid timestamps', () => {
    assert.equal(formatarDataHoraRelativa('', refAgora), '—');
    assert.equal(formatarDataHoraRelativa(null, refAgora), '—');
    assert.equal(formatarDataHoraRelativa('not-a-date', refAgora), 'not-a-date');
  });

  it('parses ISO strings with Z, +00:00, -03:00, and no timezone without breaking', () => {
    assert.equal(formatarDataHoraRelativa('2026-12-22T14:30:00Z', refAgora), 'Hoje às 11:30');
    assert.equal(formatarDataHoraRelativa('2026-12-22T14:30:00+00:00', refAgora), 'Hoje às 11:30');
    assert.equal(formatarDataHoraRelativa('2026-12-22T11:30:00-03:00', refAgora), 'Hoje às 11:30');
    assert.equal(formatarDataHoraRelativa('2026-12-22T14:30:00', refAgora), 'Hoje às 11:30');
  });

  it('computes hoje and ontem in America/Sao_Paulo timezone', () => {
    // 2026-12-22T01:30:00Z is 2026-12-21 22:30 in Sao Paulo (Ontem, NOT Hoje)
    assert.equal(formatarDataHoraRelativa('2026-12-22T01:30:00Z', refAgora), 'Ontem às 22:30');
    // 2026-12-21T01:30:00Z is 2026-12-20 22:30 in Sao Paulo (older date)
    assert.equal(formatarDataHoraRelativa('2026-12-21T01:30:00Z', refAgora), '20/12/2026 • 22:30');
  });
});

describe('formatarDataHoraCompleta', () => {
  it('formats Supabase timestamptz (+00:00) without producing Invalid Date', () => {
    const formatted = formatarDataHoraCompleta('2026-12-22T16:06:26.618476+00:00');
    assert.ok(!/invalid/i.test(formatted), `unexpected: ${formatted}`);
    assert.ok(formatted.includes('22/12/2026') && formatted.includes('13:06:26'), `unexpected: ${formatted}`);
    assert.equal(formatarDataHoraCompleta('2026-12-22T16:06:26Z'), formatted);
    assert.equal(formatarDataHoraCompleta(''), '—');
  });
});
