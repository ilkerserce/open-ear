// OpenEar'in derlenmis halini (www klasoru) sunan, ek paket gerektirmeyen kucuk sunucu.
// Kullanim: node sunucu.mjs [port]   (varsayilan port: 8100)
// Yalnizca bu bilgisayardan erisilebilir (127.0.0.1); agdaki diger cihazlara acik degildir.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), 'www');
const port = Number(process.argv[2]) || 8100;

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function fileAt(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  const full = normalize(join(root, decoded));
  // www klasorunun disina cikmaya calisan istekleri reddet
  if (full !== root && !full.startsWith(root + sep)) return null;
  try {
    const stat = statSync(full);
    if (stat.isFile()) return { full, size: stat.size };
  } catch {}
  return null;
}

createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  // Dosya yoksa ve uzantisi yoksa bu bir uygulama sayfasidir (ornegin /exercise/interval): index.html don
  let file = fileAt(req.url);
  if (!file && !extname(req.url.split('?')[0])) file = fileAt('/index.html');
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Bulunamadi');
    return;
  }
  const isIndex = file.full.endsWith(sep + 'index.html');
  res.writeHead(200, {
    'Content-Type': types[extname(file.full).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': file.size,
    // Dosya adlarinda surum ozeti olan dosyalar degismez; index.html her seferinde tazelenir
    'Cache-Control': isIndex ? 'no-cache' : 'public, max-age=86400',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file.full).pipe(res);
})
  .on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`${port} portu zaten kullaniliyor; OpenEar muhtemelen zaten acik: http://localhost:${port}/`);
      process.exit(0);
    }
    throw err;
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`OpenEar hazir: http://localhost:${port}/  (kapatmak icin bu pencereyi kapat)`);
  });
