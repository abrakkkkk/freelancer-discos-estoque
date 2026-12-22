import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  COVER_ESCALATION_MODEL,
  COVER_PRIMARY_MODELS,
  buildCoverGeminiPayload,
  extractCoverFieldsFromText,
  getMediaResolutionForModel,
  getThinkingConfigForModel,
  hasRecognizedCover,
  normalizeCoverResult,
  pickBestCoverResult,
  shouldEscalateCoverResult,
} from './coverRecognition.mjs';

describe('buildCoverGeminiPayload', () => {
  it('uses Gemini 4 Helium with minimal thinking as primary and Carbon as escalation', () => {
    assert.equal(COVER_PRIMARY_MODELS[0], 'gemini-4-helium');
    assert.equal(COVER_ESCALATION_MODEL, 'gemini-4-carbon');
  });

  it('places systemPrompt in systemInstruction, image before text, and enforces visual-anchoring responseSchema', () => {
    const payload = buildCoverGeminiPayload({
      model: 'gemini-4-helium',
      mimeType: 'image/jpeg',
      base64Data: 'AAAA',
    });

    assert.ok(payload.systemInstruction.parts[0].text.includes('leitura_etiqueta'));
    assert.deepEqual(payload.contents[0].parts[0], {
      inlineData: { mimeType: 'image/jpeg', data: 'AAAA' },
    });
    assert.equal(typeof payload.contents[0].parts[1].text, 'string');
    assert.equal(payload.generationConfig.responseMimeType, 'application/json');
    assert.deepEqual(payload.generationConfig.responseSchema.propertyOrdering, [
      'leitura_capa',
      'leitura_etiqueta',
      'artista',
      'titulo',
      'ano',
      'preco',
      'confianca',
    ]);
    assert.equal(payload.generationConfig.maxOutputTokens, 512);
    assert.equal(payload.generationConfig.mediaResolution, 'MEDIA_RESOLUTION_MEDIUM');
    assert.deepEqual(payload.generationConfig.thinkingConfig, { thinkingLevel: 'minimal' });
  });

  it('configures thinkingConfig and mediaResolution appropriately per model family', () => {
    assert.deepEqual(getThinkingConfigForModel('gemini-helium'), { thinkingLevel: 'minimal' });
    assert.deepEqual(getThinkingConfigForModel('gemini-4-helium'), { thinkingLevel: 'minimal' });
    assert.deepEqual(getThinkingConfigForModel('gemini-4-carbon'), { thinkingLevel: 'low' });
    assert.deepEqual(getThinkingConfigForModel('gemini-3.6-flash'), { thinkingBudget: 0 });
    assert.equal(getThinkingConfigForModel('gemini-3.5-flash-lite'), null);

    assert.equal(getMediaResolutionForModel('gemini-4-helium'), 'MEDIA_RESOLUTION_MEDIUM');
    assert.equal(getMediaResolutionForModel('gemini-4-carbon'), 'MEDIA_RESOLUTION_HIGH');
    assert.equal(getMediaResolutionForModel('gemini-3.6-flash'), null);

    const litePayload = buildCoverGeminiPayload({
      model: 'gemini-3.5-flash-lite',
      mimeType: 'image/jpeg',
      base64Data: 'BBBB',
    });
    assert.equal('thinkingConfig' in litePayload.generationConfig, false);
    assert.equal('mediaResolution' in litePayload.generationConfig, false);
  });
});

describe('normalizeCoverResult & escalation', () => {
  it('normalizes compilations to Various and parses valid prices', () => {
    const result = normalizeCoverResult({
      artista: 'Trilha Sonora Original',
      titulo: 'Roque Santeiro',
      ano: '1985',
      preco: 'R$ 120,00',
      confianca: 'HIGH',
    });

    assert.deepEqual(result, {
      artista: 'Various',
      titulo: 'Roque Santeiro',
      ano: '1985',
      preco: '120',
      confianca: 'alta',
    });
    assert.equal(hasRecognizedCover(result), true);
    assert.equal(shouldEscalateCoverResult(result), false);
  });

  it('escalates when confidence is baixa or both artist and title are empty', () => {
    assert.equal(
      shouldEscalateCoverResult({ artista: '', titulo: '', ano: '', preco: '', confianca: 'alta' }),
      true
    );
    assert.equal(
      shouldEscalateCoverResult({ artista: 'Legião Urbana', titulo: 'Dois', ano: '1986', preco: '', confianca: 'baixa' }),
      true
    );
    assert.equal(
      shouldEscalateCoverResult({ artista: 'Legião Urbana', titulo: 'Dois', ano: '1986', preco: '', confianca: 'media' }),
      false
    );
  });

  it('picks the stronger result and preserves sticker price when only one pass read it', () => {
    const primary = { artista: '', titulo: 'Álbum Desconhecido', ano: '', preco: '150', confianca: 'baixa' };
    const escalated = { artista: 'Tim Maia', titulo: 'Racional', ano: '1975', preco: '', confianca: 'alta' };

    const best = pickBestCoverResult(primary, escalated);
    assert.deepEqual(best, {
      artista: 'Tim Maia',
      titulo: 'Racional',
      ano: '1975',
      preco: '150',
      confianca: 'alta',
    });
  });

  it('falls back to regex extraction when JSON is truncated', () => {
    const partial = '{"artista":"Caetano Veloso","titulo":"Transa","ano":"1972","preco":"120"';
    const extracted = extractCoverFieldsFromText(partial, () => null);
    assert.equal(extracted.artista, 'Caetano Veloso');
    assert.equal(extracted.titulo, 'Transa');
    assert.equal(extracted.preco, '120');
  });
});
