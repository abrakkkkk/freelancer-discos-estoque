import { parseRecognizedPrice } from './priceRecognition.mjs';

export const COVER_PRIMARY_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.5-flash',
];

export const COVER_ESCALATION_MODEL = 'gemini-4-helium';

export const COVER_SYSTEM_PROMPT = `Identifique artista, título, ano e preço da capa de disco (vinil/CD).
REGRAS:
1. Use memória visual ou transcreva o texto exato da capa; NUNCA invente nomes.
2. Coletânea ou trilha sonora de novela/filme = artista "Various".
3. ETIQUETA DE PREÇO: Procure por uma etiqueta adesiva padrão branca (colada na capa ou no plástico) com preço escrito à mão.
- Não existem valores quebrados ou centavos.
- Os preços SEMPRE terminam em 0 ou 5 (raramente em 5; na grande maioria das vezes terminam em 0, por exemplo: 150, 120, 100, 50, 40, 20, e raramente 45). Use esse padrão para desambiguar a caligrafia manuscrita.
- ATENÇÃO AO DÍGITO 1: à mão ele costuma ser só um traço vertical fino (às vezes com um pequeno gancho no topo) e é fácil de ignorar. Antes de responder, confira se há um traço à esquerda dos outros dígitos: "|50" é 150, "|20" é 120, "|00" é 100. Preços de três dígitos são comuns.
- Retorne apenas um preço inteiro divisível por 5 no campo "preco" (ex: "150", "120", "50", "40", "20", "45"). Se não conseguir ler um valor que termine em 0 ou 5, deixe "preco": ""; nunca arredonde nem complete dígitos. Não confunda com números de catálogo ou preços gráficos da capa.
4. Se incerto sobre a capa, deixe artista/titulo vazios e confianca "baixa".`;

export const COVER_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    artista: { type: 'STRING' },
    titulo: { type: 'STRING' },
    ano: { type: 'STRING' },
    preco: { type: 'STRING' },
    confianca: {
      type: 'STRING',
      enum: ['alta', 'media', 'baixa'],
    },
  },
  required: ['artista', 'titulo', 'ano', 'preco', 'confianca'],
};

const VARIOUS_ARTIST_PATTERN = /^(v[aá]rios(\s+artistas)?|various(\s+artists)?|trilha\s+sonora(\s+original)?|soundtrack|ost|pantanal|salome|riacho\s+doce|roque\s+santeiro|cristiana\s+oliveira|mar[ií]lia\s+p[eê]ra|lu[ií]za\s+tom[eé]|regina\s+duarte)$/i;

const CONFIDENCE_RANK = {
  baixa: 1,
  media: 2,
  alta: 3,
};

export function normalizarConfianca(valor) {
  const confianca = String(valor || '').trim().toLowerCase();
  if (['alta', 'high'].includes(confianca)) return 'alta';
  if (['media', 'média', 'medium'].includes(confianca)) return 'media';
  return 'baixa';
}

export function getThinkingConfigForModel(model) {
  const name = String(model || '').toLowerCase();
  if (name.includes('helium')) {
    return { thinkingLevel: 'minimal' };
  }
  if (name.startsWith('gemini-4-')) {
    return { thinkingLevel: 'low' };
  }
  if (name.includes('flash') && !name.includes('lite')) {
    return { thinkingBudget: 0 };
  }
  return null;
}

export function buildCoverGeminiPayload({
  model,
  mimeType,
  base64Data,
  systemPrompt = COVER_SYSTEM_PROMPT,
}) {
  const generationConfig = {
    responseMimeType: 'application/json',
    responseSchema: COVER_RESPONSE_SCHEMA,
    temperature: 0,
    maxOutputTokens: 512,
  };

  const thinkingConfig = getThinkingConfigForModel(model);
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }

  return {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: [
      {
        parts: [
          { inlineData: { mimeType, data: base64Data } },
          { text: 'Analise a capa e a etiqueta de preço.' },
        ],
      },
    ],
    generationConfig,
  };
}

export function extractCoverFieldsFromText(candidateText, parseJsonFn) {
  if (!candidateText) return null;

  const parsed = parseJsonFn ? parseJsonFn(candidateText) : null;
  if (parsed && typeof parsed === 'object') {
    return parsed;
  }

  const artistaMatch = candidateText.match(/"artista"\s*:\s*"([^"]*)"/i);
  const tituloMatch = candidateText.match(/"titulo"\s*:\s*"([^"]*)"/i);
  const anoMatch = candidateText.match(/"ano"\s*:\s*"([^"]*)"/i);
  const precoMatch = candidateText.match(/"preco"\s*:\s*"?([^",}]*)"?/i);
  const confiancaMatch = candidateText.match(/"confianca"\s*:\s*"([^"]*)"/i);

  if (!artistaMatch && !tituloMatch) return null;

  return {
    artista: artistaMatch ? artistaMatch[1] : '',
    titulo: tituloMatch ? tituloMatch[1] : '',
    ano: anoMatch ? anoMatch[1] : '',
    preco: precoMatch ? precoMatch[1] : '',
    confianca: confiancaMatch ? confiancaMatch[1] : 'media',
  };
}

export function normalizeCoverResult(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;

  let artista = String(parsed.artista ?? '').trim();
  const titulo = String(parsed.titulo ?? '').trim();
  const ano = String(parsed.ano ?? '').trim();
  const preco = parseRecognizedPrice(parsed.preco);
  const confianca = normalizarConfianca(parsed.confianca);

  const isRiachoDoceHallucination = /riacho\s+doce/i.test(titulo) && /elizeth\s+cardoso/i.test(artista);
  if (VARIOUS_ARTIST_PATTERN.test(artista) || isRiachoDoceHallucination) {
    artista = 'Various';
  }

  return {
    artista,
    titulo,
    ano,
    preco,
    confianca,
  };
}

export function hasRecognizedCover(result) {
  return Boolean(result && (result.artista || result.titulo));
}

export function shouldEscalateCoverResult(result) {
  if (!hasRecognizedCover(result)) return true;
  return result.confianca === 'baixa';
}

function scoreCoverResult(result) {
  if (!hasRecognizedCover(result)) return 0;
  const confScore = CONFIDENCE_RANK[result.confianca] || 1;
  const completenessBonus = result.artista && result.titulo ? 0.5 : 0;
  return confScore + completenessBonus;
}

export function pickBestCoverResult(primary, escalated) {
  if (!escalated) return primary || null;
  if (!primary) return escalated;

  const primaryScore = scoreCoverResult(primary);
  const escalatedScore = scoreCoverResult(escalated);

  // Em empate com conteúdo válido, prefere o resultado do modelo mais forte (escalated)
  const winner = escalatedScore >= primaryScore ? escalated : primary;
  const loser = winner === escalated ? primary : escalated;

  if (!hasRecognizedCover(winner)) return winner;

  return {
    ...winner,
    preco: winner.preco || loser.preco || '',
  };
}
