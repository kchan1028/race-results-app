// Spawned with Node's react-server condition so the server-only import resolves.
// Serves timing review routes and a staff-session stub. Prints one READY line on stdout.
import { createServer } from 'node:http';
import { writeSync } from 'node:fs';

const users = {
  official: process.env.OFFICIAL_ID,
  timer: process.env.TIMER_ID,
  outsider: process.env.OUTSIDER_ID,
};

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

const auth = createServer((request, response) => {
  const token = String(request.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  if (token === 'down') {
    response.writeHead(503);
    response.end('unavailable');
    return;
  }
  if (token === 'rejected') {
    response.writeHead(403);
    response.end('{}');
    return;
  }
  if (token === 'bad-request') {
    response.writeHead(400);
    response.end('{}');
    return;
  }
  if (token === 'malformed-id') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ id: 'not-a-user' }));
    return;
  }
  const id = users[token];
  if (!id) {
    response.writeHead(401);
    response.end('{}');
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ id }));
});

const authPort = await listen(auth);
process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${authPort}`;
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'fixture-publishable-key';

const freeze = await import('../../src/app/api/waves/[raceId]/freeze/route.ts');
const { publicSeries, publicWave } = await import('../../src/server/public-results.ts');
const officialResults = await import('../../src/app/api/waves/[raceId]/official-results/route.ts');
const finalize = await import('../../src/app/api/waves/[raceId]/finalize/route.ts');

const app = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'GET' && (url.pathname === '/public-wave' || url.pathname === '/public-series')) {
      const result = url.pathname === '/public-series'
        ? await publicSeries(url.searchParams.get('series'))
        : await publicWave(url.searchParams.get('event'), url.searchParams.get('wave'));
      response.writeHead(result ? 200 : 404, { 'content-type': 'application/json' });
      response.end(JSON.stringify(result));
      return;
    }
    const match = url.pathname.match(/^\/api\/waves\/([^/]+)\/(freeze|official-results|finalize)$/);
    const handler = match?.[2] === 'freeze'
      ? ({ GET: freeze.GET, POST: freeze.POST })[request.method]
      : request.method === 'POST' && (match?.[2] === 'finalize' ? finalize.POST : officialResults.POST);
    if (!match || !handler) {
      response.writeHead(404);
      response.end();
      return;
    }

    const headers = new Headers();
    if (request.headers.authorization) headers.set('authorization', request.headers.authorization);
    if (request.headers['content-type']) headers.set('content-type', request.headers['content-type']);
    const rawBody = request.method === 'POST' ? await readBody(request) : undefined;
    const incoming = new Request(url, {
      method: request.method,
      headers,
      body: rawBody && rawBody.length > 0 ? rawBody : undefined,
    });
    const context = { params: Promise.resolve({ raceId: decodeURIComponent(match[1]) }) };
    const result = await handler(incoming, context);
    const payload = Buffer.from(await result.arrayBuffer());
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(payload);
  } catch (error) {
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
  }
});

const appPort = await listen(app);
writeSync(1, `READY http://127.0.0.1:${appPort}\n`);
