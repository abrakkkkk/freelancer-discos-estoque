import { discogsSearchUrl, getDiscogsHeaders } from '@/lib/discogs';
import { normalizeVariousQuery } from '@/utils/stringUtils';

const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_SIZE = 300;
const FETCH_TIMEOUT_MS = 12000;
const BARCODE_CACHE_CONTROL = 'private, max-age=86400';
const SEARCH_CACHE_CONTROL = 'private, max-age=3600';
const NO_STORE_CACHE_CONTROL = 'no-store';
const memoryCache = new Map();

function normalizeCatno(str) {
  if (!str) return '';
  return str.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

function getFromCache(key) {
  const item = memoryCache.get(key);
  if (!item) return null;
  if (Date.now() - item.timestamp > CACHE_TTL_MS) {
    memoryCache.delete(key);
    return null;
  }
  return item.data;
}

function setToCache(key, data) {
  if (memoryCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = memoryCache.keys().next().value;
    memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, { timestamp: Date.now(), data });
}

function buildSignal(clientSignal) {
  const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  return clientSignal ? AbortSignal.any([clientSignal, timeoutSignal]) : timeoutSignal;
}

function classifyDiscogsFailure(resp, err) {
  if (resp && !resp.ok) {
    if (resp.status === 429) {
      return { status: 429, error: 'Limite de requisições do Discogs atingido.' };
    }
    if (resp.status === 504) {
      return { status: 504, error: 'Tempo limite excedido ao consultar o Discogs.' };
    }
    return { status: 502, error: 'Falha ao consultar o Discogs.' };
  }
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return { status: 504, error: 'Tempo limite excedido ao consultar o Discogs.' };
  }
  return { status: 502, error: 'Falha ao consultar o Discogs.' };
}

function noStoreError(failure) {
  return Response.json(
    { error: failure.error },
    { status: failure.status, headers: { 'Cache-Control': NO_STORE_CACHE_CONTROL } }
  );
}

function fetchDiscogsSearch(params, headers, clientSignal) {
  return fetch(discogsSearchUrl({ per_page: 15, ...params }), {
    headers,
    signal: buildSignal(clientSignal),
  });
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get('q');
  const barcode = searchParams.get('barcode');
  const catnoParam = searchParams.get('catno');

  if (!query && !barcode && !catnoParam) {
    return Response.json({ error: 'Query parameter "q", "catno" or "barcode" is required' }, { status: 400 });
  }

  const cacheKey = `b:${barcode || ''}|c:${catnoParam || ''}|q:${query || ''}`;
  const cached = getFromCache(cacheKey);
  if (cached) {
    return Response.json(cached, {
      headers: {
        'X-Cache': 'HIT',
        'Cache-Control': barcode ? BARCODE_CACHE_CONTROL : SEARCH_CACHE_CONTROL,
      }
    });
  }

  const headers = getDiscogsHeaders();
  if (!headers) {
    return Response.json(
      { error: 'Discogs credentials not configured' },
      { status: 500, headers: { 'Cache-Control': NO_STORE_CACHE_CONTROL } }
    );
  }

  try {
    if (barcode) {
      const response = await fetchDiscogsSearch(
        { barcode: barcode.replace(/[^0-9A-Za-z]/g, '') },
        headers,
        request.signal
      );
      if (!response.ok) {
        return noStoreError(classifyDiscogsFailure(response, null));
      }
      const data = await response.json();
      setToCache(cacheKey, data);
      return Response.json(data, {
        headers: {
          'Cache-Control': BARCODE_CACHE_CONTROL,
        }
      });
    }

    const cleanQ = normalizeVariousQuery(catnoParam || query);
    const normQuery = normalizeCatno(cleanQ);
    const isCatnoSearch = !!catnoParam || /\d/.test(cleanQ);

    const primaryParams = catnoParam ? { catno: cleanQ } : { q: cleanQ };
    const fallbackParams = catnoParam ? { q: cleanQ } : { catno: cleanQ };

    let primaryRes = null;
    try {
      const resp = await fetchDiscogsSearch(primaryParams, headers, request.signal);
      if (!resp.ok) {
        return noStoreError(classifyDiscogsFailure(resp, null));
      }
      primaryRes = await resp.json();
    } catch (e) {
      console.warn('[Discogs] Erro na busca primária:', e.message);
      return noStoreError(classifyDiscogsFailure(null, e));
    }

    let results = primaryRes?.results || [];

    if (results.length === 0 && isCatnoSearch) {
      try {
        const fbResp = await fetchDiscogsSearch(fallbackParams, headers, request.signal);
        if (!fbResp.ok) {
          return noStoreError(classifyDiscogsFailure(fbResp, null));
        }
        const fbData = await fbResp.json();
        results = fbData?.results || [];
      } catch (e) {
        console.warn('[Discogs] Erro no fallback:', e.message);
        return noStoreError(classifyDiscogsFailure(null, e));
      }
    }

    function calcularScore(item) {
      let score = 0;
      const itemCatno = normalizeCatno(item.catno);

      const isExact = !!(itemCatno && normQuery && itemCatno === normQuery);
      if (isExact) {
        score += 2000;
      } else if (itemCatno && normQuery && (itemCatno.includes(normQuery) || normQuery.includes(itemCatno))) {
        score += 500;
      }

      if (item.country === 'Brazil') {
        score += 300;
      }

      return { score, isExact };
    }

    const scoredResults = results.map(item => {
      const { score, isExact } = calcularScore(item);
      return { ...item, _score: score, isExactMatch: isExact };
    });

    scoredResults.sort((a, b) => b._score - a._score);

    const payload = { results: scoredResults };
    setToCache(cacheKey, payload);

    return Response.json(payload, {
      headers: {
        'Cache-Control': SEARCH_CACHE_CONTROL,
      }
    });
  } catch (error) {
    console.error('Discogs Fetch Error:', error);
    return noStoreError(classifyDiscogsFailure(null, error));
  }
}
