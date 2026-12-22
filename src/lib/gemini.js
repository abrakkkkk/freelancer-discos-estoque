export function getGeminiKeys() {
  const raw = [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_SECONDARY,
    process.env.GEMINI_API_KEY_BACKUP,
  ].filter(Boolean);
  return [...new Set(raw.flatMap((value) => value.split(',').map((key) => key.trim()).filter(Boolean)))];
}

export function geminiGenerateUrl(model, apiKey) {
  return `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
}

export function extractGeminiText(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.map((part) => part.text).filter(Boolean).join('\n').trim();
}

export function parseModelJson(text) {
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  const toParse = jsonMatch ? jsonMatch[0] : text.replace(/```json/g, '').replace(/```/g, '').trim();
  try {
    return JSON.parse(toParse);
  } catch {
    return null;
  }
}

export function buildAiRequestSignal(clientSignal, timeoutMs) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return clientSignal ? AbortSignal.any([clientSignal, timeoutSignal]) : timeoutSignal;
}

export function classifyAiError(errorOrMessage) {
  if (!errorOrMessage) return null;

  if (typeof errorOrMessage === 'object') {
    const status = Number(errorOrMessage.status);
    if (status === 429) return 'quota';
    if (status === 408 || status === 504) return 'timeout';
    if (errorOrMessage.name === 'TimeoutError' || errorOrMessage.name === 'AbortError') return 'timeout';
  }

  const message = typeof errorOrMessage === 'string'
    ? errorOrMessage
    : (typeof errorOrMessage.message === 'string' ? errorOrMessage.message : '');

  if (/quota|429|resource_exhausted|rate[_\s-]?limit/i.test(message)) return 'quota';
  if (/timeout|timed\s*out|aborted/i.test(message)) return 'timeout';
  return null;
}
