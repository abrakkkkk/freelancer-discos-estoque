import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildAiRequestSignal, classifyAiError } from './gemini.js';

describe('classifyAiError', () => {
  it('classifies quota and timeout errors case-insensitively', () => {
    assert.equal(classifyAiError('resource_exhausted'), 'quota');
    assert.equal(classifyAiError('QUOTA exceeded'), 'quota');
    assert.equal(classifyAiError('Rate_Limit hit'), 'quota');
    assert.equal(classifyAiError('Request TIMED OUT'), 'timeout');
    assert.equal(classifyAiError('The operation was ABORTED'), 'timeout');
    assert.equal(classifyAiError('Unexpected error'), null);
  });

  it('prioritizes HTTP status and AbortError/TimeoutError names on Error objects', () => {
    assert.equal(classifyAiError(Object.assign(new Error('Too many requests'), { status: 429 })), 'quota');
    assert.equal(classifyAiError(Object.assign(new Error('Gateway failure'), { status: 504 })), 'timeout');
    assert.equal(classifyAiError(Object.assign(new Error('Request failed'), { status: 408 })), 'timeout');
    const timeoutErr = new Error('signal timed out');
    timeoutErr.name = 'TimeoutError';
    assert.equal(classifyAiError(timeoutErr), 'timeout');
  });
});

describe('buildAiRequestSignal', () => {
  it('aborts when the client signal aborts', () => {
    const controller = new AbortController();
    const signal = buildAiRequestSignal(controller.signal, 10000);
    assert.equal(signal.aborted, false);
    controller.abort();
    assert.equal(signal.aborted, true);
  });
});
