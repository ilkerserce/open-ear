// OpenEar'in derlenmis halini (www klasoru) sunan, ek paket gerektirmeyen kucuk sunucu.
// Kullanim: node sunucu.mjs [port]   (varsayilan port: 8100)
// Yalnizca bu bilgisayardan erisilebilir (127.0.0.1); agdaki diger cihazlara acik degildir.
import { open } from 'node:fs/promises';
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

// Son care: tek bir hatali istek (ornegin www yeniden derlenirken gelen bir istek) sunucuyu kapatmasin.
process.on('uncaughtException', (err) => {
  console.error('Beklenmeyen hata (sunucu calismaya devam ediyor):', err);
});
process.on('unhandledRejection', (err) => {
  console.error('Beklenmeyen hata (sunucu calismaya devam ediyor):', err);
});

/** URL yolunu www icindeki dosya yoluna cevirir; www disina cikan ya da bozuk yollar icin null. */
function pathFor(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const full = normalize(join(root, decoded));
  // www klasorunun disina cikmaya calisan istekleri reddet
  if (full !== root && !full.startsWith(root + sep)) return null;
  return full;
}

/**
 * Dosyayi acar ve boyutunu ayni dosya tanimlayicisindan okur: stat ile okuma arasinda dosya
 * silinip yeniden yazilsa bile (www yeniden derlenirken) boyut ile icerik birbirini tutar.
 * Dosya yoksa ya da klasorse null.
 */
async function openFile(full) {
  if (!full) return null;
  let handle;
  try {
    handle = await open(full, 'r');
    const stat = await handle.stat();
    if (stat.isFile()) return { full, handle, size: stat.size };
  } catch (err) {
    if (!['ENOENT', 'ENOTDIR', 'EISDIR', 'EINVAL', 'ENAMETOOLONG'].includes(err?.code)) {
      // ornegin EBUSY / EPERM: dosya o anda yeniden yaziliyor
      await handle?.close().catch(() => {});
      throw err;
    }
  }
  await handle?.close().catch(() => {});
  return null;
}

function sendText(res, status, text) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end(text);
}

async function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  const urlPath = req.url ?? '/';
  // Dosya yoksa ve uzantisi yoksa bu bir uygulama sayfasidir (ornegin /exercise/interval): index.html don
  let file = await openFile(pathFor(urlPath));
  if (!file && !extname(urlPath.split('?')[0])) file = await openFile(pathFor('/index.html'));
  if (!file) {
    sendText(res, 404, 'Bulunamadi');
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
    await file.handle.close().catch(() => {});
    res.end();
    return;
  }
  const stream = file.handle.createReadStream({ end: Math.max(0, file.size - 1), autoClose: true });
  stream.on('error', (err) => {
    console.error(`Dosya okunamadi: ${file.full}`, err.message);
    res.destroy();
  });
  // Tarayici istegi yarida keserse dosyayi acik birakma
  res.on('close', () => stream.destroy());
  if (file.size === 0) {
    stream.destroy();
    res.end();
    return;
  }
  stream.pipe(res);
}

createServer((req, res) => {
  res.on('error', () => {});
  req.on('error', () => {});
  handle(req, res).catch((err) => {
    console.error(`Istek islenemedi: ${req.url}`, err?.message ?? err);
    sendText(res, 500, 'Sunucu hatasi, sayfayi yenile');
  });
})
  .on('clientError', (err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    else socket.destroy();
  })
  .on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`${port} portu zaten kullaniliyor; OpenEar muhtemelen zaten acik: http://localhost:${port}/`);
      process.exit(0);
    }
    console.error('Sunucu baslatilamadi:', err);
    process.exit(1);
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`OpenEar hazir: http://localhost:${port}/  (kapatmak icin bu pencereyi kapat)`);
  });
