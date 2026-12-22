import { createHash } from 'crypto';
import { readAiImage } from '@/lib/ai-image';
import { buildAiRequestSignal, classifyAiError, extractGeminiText, geminiGenerateUrl, getGeminiKeys, parseModelJson } from '@/lib/gemini';
import {
  COVER_ESCALATION_MODEL,
  COVER_PRIMARY_MODELS,
  buildCoverGeminiPayload,
  extractCoverFieldsFromText,
  hasRecognizedCover,
  normalizeCoverResult,
  pickBestCoverResult,
  shouldEscalateCoverResult,
} from '@/utils/coverRecognition.mjs';

const recognitionCache = new Map();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const PRIMARY_TIMEOUT_MS = 10000;
const ESCALATION_TIMEOUT_MS = 10000;
const COVER_NOT_RECOGNIZED = 'Capa não reconhecida. Tente ajustar o enquadramento, melhorar a iluminação ou utilizar o OCR da lombada.';

function getImageHash(base64Data) {
  return createHash('sha256').update(base64Data).digest('hex');
}

function getCachedResult(hash) {
  const entry = recognitionCache.get(hash);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    recognitionCache.delete(hash);
    return null;
  }
  return entry.result;
}

function setCachedResult(hash, result) {
  if (recognitionCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = recognitionCache.keys().next().value;
    recognitionCache.delete(oldestKey);
  }
  recognitionCache.set(hash, { result, timestamp: Date.now() });
}

export async function POST(request) {
  try {
    const geminiKeys = getGeminiKeys();
    if (geminiKeys.length === 0) {
      return Response.json(
        { success: false, error: 'Nenhuma chave de inteligência visual (GEMINI_API_KEY) configurada no servidor.' },
        { status: 500 }
      );
    }

    const parsedImage = await readAiImage(request);
    if (!parsedImage.ok) {
      return Response.json(
        { success: false, error: parsedImage.error },
        { status: parsedImage.status }
      );
    }
    const { mimeType, base64Data } = parsedImage;

    const imageHash = getImageHash(base64Data);
    const cached = getCachedResult(imageHash);
    if (cached) {
      console.log(`[Cover Recognition] Cache hit (${imageHash}) — economia de 1 chamada API`);
      return Response.json(cached);
    }

    async function callGeminiModel(model, apiKey, timeoutMs) {
      const t0 = Date.now();
      const payload = buildCoverGeminiPayload({ model, mimeType, base64Data });
      const res = await fetch(geminiGenerateUrl(model, apiKey), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: buildAiRequestSignal(request.signal, timeoutMs),
      });
      const data = await res.json().catch(() => ({}));
      const durationMs = Date.now() - t0;

      if (!res.ok) {
        const errMsg = data.error?.message || `HTTP ${res.status}`;
        console.warn(`[Cover] ${model} falhou em ${durationMs}ms (${res.status}): ${errMsg}`);
        const err = new Error(errMsg);
        err.status = res.status;
        throw err;
      }

      const text = extractGeminiText(data);
      if (!text) throw new Error('Resposta vazia');

      return { text, model, durationMs };
    }

    async function tryGeminiModels(models, timeoutMs) {
      let lastErr = null;

      for (const key of geminiKeys) {
        for (const model of models) {
          if (request.signal?.aborted) {
            const abortErr = new Error('Requisição cancelada pelo cliente');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          try {
            return await callGeminiModel(model, key, timeoutMs);
          } catch (err) {
            lastErr = err;
            if (request.signal?.aborted) {
              throw err;
            }
            console.warn(`[Cover] Falha em ${model} (key ...${key.slice(-6)}): ${err.message}`);
            const kind = classifyAiError(err);
            if (err.status === 401 || err.status === 403) {
              console.warn(`[Cover] Chave ...${key.slice(-6)} rejeitada (${err.status}), alternando para próxima chave`);
              break;
            }
            if (kind === 'quota') {
              console.warn(`[Cover] Cota atingida em ${model} (key ...${key.slice(-6)}), tentando próximo modelo`);
            }
          }
        }
      }
      throw lastErr || new Error('Todos os modelos e chaves Gemini falharam');
    }

    let primaryAttempt = null;
    let lastError = null;

    try {
      primaryAttempt = await tryGeminiModels(COVER_PRIMARY_MODELS, PRIMARY_TIMEOUT_MS);
      console.log(`[Cover Recognition] Sucesso com ${primaryAttempt.model} em ${primaryAttempt.durationMs}ms`);
    } catch (err) {
      lastError = err;
      if (request.signal?.aborted) {
        return Response.json({ success: false, error: 'Requisição cancelada.' }, { status: 499 });
      }
      console.warn('[Cover] Gemini falhou em todas as tentativas primárias:', err.message);
    }

    if (!primaryAttempt) {
      console.error('Falha na análise visual:', lastError?.message || lastError);
      const errorKind = classifyAiError(lastError);

      let friendlyError = `Falha na análise da capa: ${lastError?.message || 'Serviço indisponível'}`;
      let statusCode = 502;
      if (errorKind === 'quota') {
        friendlyError = 'Limite temporário de requisições da IA atingido. Aguarde alguns instantes e tente novamente.';
        statusCode = 429;
      } else if (errorKind === 'timeout') {
        friendlyError = 'O servidor demorou para responder. Verifique sua conexão e tente novamente.';
        statusCode = 504;
      }

      return Response.json(
        { success: false, error: friendlyError },
        { status: statusCode }
      );
    }

    const primaryParsed = extractCoverFieldsFromText(primaryAttempt.text, parseModelJson);
    const primaryResult = normalizeCoverResult(primaryParsed);
    let finalResult = primaryResult;
    let rawForLog = primaryAttempt.text;

    if (shouldEscalateCoverResult(primaryResult) && primaryAttempt.model !== COVER_ESCALATION_MODEL) {
      console.log(
        `[Cover Recognition] Resultado inicial insuficiente (${primaryAttempt.model}, confianca=${primaryResult?.confianca || 'nenhuma'}). Escalando para ${COVER_ESCALATION_MODEL}...`
      );
      try {
        const escalatedAttempt = await tryGeminiModels([COVER_ESCALATION_MODEL], ESCALATION_TIMEOUT_MS);
        console.log(`[Cover Recognition] Escalado para ${escalatedAttempt.model} em ${escalatedAttempt.durationMs}ms`);
        const escalatedParsed = extractCoverFieldsFromText(escalatedAttempt.text, parseModelJson);
        const escalatedResult = normalizeCoverResult(escalatedParsed);
        finalResult = pickBestCoverResult(primaryResult, escalatedResult);
        rawForLog = escalatedAttempt.text;
      } catch (err) {
        if (request.signal?.aborted) {
          return Response.json({ success: false, error: 'Requisição cancelada.' }, { status: 499 });
        }
        console.warn(`[Cover] Escalonamento para ${COVER_ESCALATION_MODEL} falhou: ${err.message}`);
      }
    }

    if (!hasRecognizedCover(finalResult)) {
      console.warn(
        `[Cover] Rejeitada (artista e titulo vazios). Confianca: ${finalResult?.confianca || 'baixa'}. Resposta bruta: ${String(rawForLog).slice(0, 300)}`
      );
      return Response.json({ success: false, error: COVER_NOT_RECOGNIZED });
    }

    const successResult = {
      success: true,
      artista: finalResult.artista,
      titulo: finalResult.titulo,
      ano: finalResult.ano,
      preco: finalResult.preco,
      confianca: finalResult.confianca,
    };

    setCachedResult(imageHash, successResult);

    return Response.json(successResult);
  } catch (err) {
    console.error('Erro interno em /api/recognize-cover:', err);
    return Response.json(
      { success: false, error: `Erro no servidor: ${err.message}` },
      { status: 500 }
    );
  }
}
