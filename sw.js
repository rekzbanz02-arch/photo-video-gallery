/* Family Memories — video streaming helper.
 * Keep this file next to index.html. It lets a <video> start playing after the first few seconds and lets you
 * drag the timeline, by answering the player's "give me bytes X–Y" requests with 3 MB pieces fetched from the Apps Script backend. */
const CH = 3145728, cache = new Map(); // "id:index" → Promise<Uint8Array>
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => { const u = new URL(e.request.url); if (u.pathname.includes('/fm-video/')) e.respondWith(serve(e.request, u)); });

function piece(p, idx) {
  const k = p.id + ':' + idx;
  if (!cache.has(k)) {
    const run = async () => {
      let err;
      for (let a = 0; a < 3; a++) {
        try {
          const r = await fetch(p.api, { method: 'POST', body: JSON.stringify({ a: 'chunk', t: p.tok, id: p.id, s: idx * CH, e: Math.min((idx + 1) * CH, p.size) }) });
          const j = await r.json(); if (!j.ok) throw Error(j.err);
          const bin = atob(j.d), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
          return out;
        } catch (x) { err = x; if (x.message === 'AUTH') break; await new Promise(r => setTimeout(r, 600 * (a + 1))); }
      }
      throw err;
    };
    const pr = run(); cache.set(k, pr); pr.catch(() => cache.delete(k));
    if (cache.size > 24) cache.delete(cache.keys().next().value);
  }
  return cache.get(k);
}

async function serve(req, u) {
  const q = u.searchParams, p = { id: u.pathname.split('/').pop(), size: +q.get('n'), tok: q.get('t'), api: q.get('a') }, mime = q.get('m') || 'video/mp4';
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || ''); let s = 0, e = p.size - 1;
  if (m) { if (m[1] === '') s = Math.max(0, p.size - +m[2]); else { s = +m[1]; if (m[2] !== '') e = Math.min(+m[2], e); } }
  if (!(p.size > 0) || s > e) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + p.size } });
  const idx = Math.floor(s / CH);
  try {
    const c = await piece(p, idx);
    for (const n of [idx + 1, idx + 2]) if (n * CH < p.size) piece(p, n).catch(() => { }); // read ahead so playback never waits
    e = Math.min(e, idx * CH + c.length - 1); // one piece per answer; the player simply asks again for the next part
    const body = c.subarray(s - idx * CH, e - idx * CH + 1);
    return new Response(body, { status: 206, headers: { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Content-Length': String(body.length), 'Content-Range': 'bytes ' + s + '-' + e + '/' + p.size, 'Cache-Control': 'no-store' } });
  } catch (x) { return new Response('Could not load video', { status: x.message === 'AUTH' ? 401 : 502 }); }
}
