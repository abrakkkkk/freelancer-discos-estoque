import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { extractSearchTokens } from './stringUtils.js';

describe('extractSearchTokens', () => {
  it('keeps single-digit numbers next to other words', () => {
    assert.deepEqual(extractSearchTokens('Vol. 2').effectiveWords, ['vol', '2']);
    assert.deepEqual(extractSearchTokens('Led Zeppelin 4').effectiveWords, ['led', 'zeppelin', '4']);
  });

  it('still ignores single letters and stop words', () => {
    assert.deepEqual(extractSearchTokens('The Beatles e a banda').effectiveWords, ['beatles', 'banda']);
  });
});
