import { buildSessionCookie } from '@/lib/auth-session';

const ALLOWED_FETCH_SITES = new Set(['same-origin', 'same-site', 'none']);

function isSameOrigin(request) {
  const origin = request.headers.get('origin');
  if (origin) {
    return origin === new URL(request.url).origin;
  }
  const fetchSite = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  return ALLOWED_FETCH_SITES.has(fetchSite);
}

export async function POST(request) {
  if (!isSameOrigin(request)) {
    return Response.json(
      { error: 'Origem não autorizada.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const response = Response.json({ ok: true });
  response.headers.append('Set-Cookie', buildSessionCookie('', 0));
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
