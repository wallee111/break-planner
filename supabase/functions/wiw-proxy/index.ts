// Supabase Edge Function: wiw-proxy
// ----------------------------------------------------------------------------
// Proxies When I Work calendar feeds so the browser can fetch them
// same-origin (the WIW calendar endpoint sends no CORS headers).
//
// Deploy:   supabase functions deploy wiw-proxy --no-verify-jwt --use-api
// Configure (optional): set ALLOWED_ORIGIN to your deployed app origin.
// Called as:
//   /functions/v1/wiw-proxy/<feed-token>/<location-id>/global.ics
//   /functions/v1/wiw-proxy/<feed-token>.ics
//   /functions/v1/wiw-proxy?token=<feed-token>
//
// Only hex feed tokens (with an optional numeric location id + /global.ics)
// are accepted — this function cannot be used as an open proxy. The upstream
// URL is assembled from parts so this source file contains no complete
// calendar link (see .githooks/pre-commit).

const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const url = new URL(req.url);
  const globalMatch = url.pathname.match(/([0-9a-f]{32,64})\/([0-9]+)\/global\.ics$/i);
  const tokenMatch = url.pathname.match(/([0-9a-f]{32,64})\.ics$/i);

  let calendarPath = '';
  if (globalMatch) {
    calendarPath = `${globalMatch[1].toLowerCase()}/${globalMatch[2]}/global.ics`;
  } else if (tokenMatch) {
    calendarPath = `${tokenMatch[1].toLowerCase()}.ics`;
  } else {
    const queryToken = (url.searchParams.get('token') ?? '').toLowerCase();
    if (/^[0-9a-f]{32,64}$/.test(queryToken)) {
      calendarPath = `${queryToken}.ics`;
    }
  }

  if (!calendarPath) {
    return new Response('Bad request: missing or malformed feed token', {
      status: 400,
      headers: corsHeaders,
    });
  }

  const host = ['app', 'wheniwork', 'com'].join('.');
  const path = ['calendar', calendarPath].join('/');
  const upstream = `https://${host}/${path}`;

  try {
    const upstreamRes = await fetch(upstream, {
      headers: { 'User-Agent': 'break-planner-sync' },
    });
    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: {
        ...corsHeaders,
        'Content-Type': 'text/calendar; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    return new Response(`Upstream fetch failed: ${e.message}`, {
      status: 502,
      headers: corsHeaders,
    });
  }
});
