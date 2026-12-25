// Renders the public pages with fixture reads and serves them to the browser test.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function pageUrl(relativePath) {
  return pathToFileURL(path.join(root, relativePath)).href;
}

const { EventDirectory } = await import(pageUrl('src/app/(public)/event-directory.tsx'));
const { default: EventPage } = await import(pageUrl('src/app/(public)/e/[eventId]/page.tsx'));
const { default: RaceResultsPage } = await import(pageUrl('src/app/(public)/e/[eventId]/[waveId]/page.tsx'));
const { default: SeriesStandingsPage } = await import(pageUrl('src/app/(public)/series/[seriesId]/standings/page.tsx'));
const { ids } = await import('./public-official-label-fixtures.mjs');

const styles = {
  '/globals.css': readFileSync(path.join(root, 'src/app/globals.css')),
  '/public-results.css': readFileSync(path.join(root, 'src/app/(public)/public-results.css')),
};

function documentFor(body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<link rel="stylesheet" href="/globals.css"><link rel="stylesheet" href="/public-results.css">
</head><body>${body}</body></html>`;
}

const routes = new Map([
  ['/events', async () => documentFor(renderToStaticMarkup(createElement('main', { className: 'public-page wide' },
    createElement('h1', null, 'Find an event'),
    await EventDirectory({ searchParams: Promise.resolve({}), path: '/events' }))))],
  [`/e/${ids.eventId}`, async () => documentFor(renderToStaticMarkup(await EventPage({
    params: Promise.resolve({ eventId: ids.eventId }),
  })))],
  [`/series/${ids.seriesId}/standings`, async () => documentFor(renderToStaticMarkup(await SeriesStandingsPage({
    params: Promise.resolve({ seriesId: ids.seriesId }),
    searchParams: Promise.resolve({}),
  })))],
]);

for (const waveId of [ids.pendingWaveId, ids.provisionalWaveId, ids.officialWaveId]) {
  routes.set(`/e/${ids.eventId}/${waveId}`, async () => documentFor(renderToStaticMarkup(await RaceResultsPage({
    params: Promise.resolve({ eventId: ids.eventId, waveId }),
    searchParams: Promise.resolve({}),
  }))));
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const style = styles[url.pathname];
    if (style) {
      response.writeHead(200, { 'content-type': 'text/css; charset=utf-8' });
      response.end(style);
      return;
    }
    const render = routes.get(url.pathname);
    if (!render) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('missing');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(await render());
  } catch (error) {
    response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    response.end(error instanceof Error ? error.stack ?? error.message : String(error));
  }
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  process.stdout.write(`READY http://127.0.0.1:${address.port}\n`);
});
