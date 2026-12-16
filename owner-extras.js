const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mkdtemp, readFile, rm, stat } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { MessageMedia } = require('whatsapp-web.js');
const runFile = promisify(execFile);

function videoUrl(input) {
  let url;
  try { url = new URL(input.trim()); } catch { throw new Error('Kirim satu link video TikTok atau Instagram yang valid.'); }
  const routes = {
    'www.tiktok.com': /^\/@[\w.-]+\/video\/\d+\/?$/,
    'tiktok.com': /^\/@[\w.-]+\/video\/\d+\/?$/,
    'vm.tiktok.com': /^\/[\w-]+\/?$/,
    'vt.tiktok.com': /^\/[\w-]+\/?$/,
    'www.instagram.com': /^\/(reel|p|tv)\/[\w-]+\/?$/,
    'instagram.com': /^\/(reel|p|tv)\/[\w-]+\/?$/
  };
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !Object.hasOwn(routes, url.hostname) || !routes[url.hostname].test(url.pathname)) {
    throw new Error('Hanya link video publik TikTok atau Instagram yang didukung.');
  }
  return `${url.origin}${url.pathname}`;
}

async function downloadVideo(input) {
  const url = videoUrl(input);
  const folder = await mkdtemp(join(tmpdir(), 'mony-video-'));
  const file = join(folder, 'video.mp4');
  try {
    await runFile('/usr/bin/python3', [process.env.MONY_YTDLP_PATH || join(__dirname, '.tools/yt-dlp'), '--ignore-config', '--no-playlist',
      '--use-extractors', 'TikTok,Instagram,TikTokVM', '--socket-timeout', '12', '--retries', '0',
      '--max-filesize', '16M', '--abort-on-unavailable-fragments', '-f', 'best[ext=mp4][height<=720]/best[ext=mp4]',
      '-o', file, '--', url], { cwd: folder, timeout: 65000, killSignal: 'SIGKILL', maxBuffer: 131072,
      env: { PATH: '/usr/bin:/bin', HOME: folder, LANG: 'C.UTF-8' } });
    const size = (await stat(file)).size;
    if (size < 12 || size > 16 * 1024 * 1024) throw new Error('size');
    const data = await readFile(file);
    if (data.toString('ascii', 4, 8) !== 'ftyp') throw new Error('format');
    return new MessageMedia('video/mp4', data.toString('base64'), 'video.mp4');
  } catch { throw new Error('Video belum bisa diunduh. Pastikan link publik, tidak butuh login, dan ada MP4 maksimal 16 MB.'); }
  finally { await rm(folder, { recursive: true, force: true }); }
}

const escapeHtml = text => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function listPage(input) {
  const [title, ...items] = input.split(/\r?\n|\|/).map(s => s.trim()).filter(Boolean);
  if (!title || !items.length || items.length > 50) throw new Error('Format: mony /page Judul | Item satu | Item dua (maks. 50 item).');
  const html = `<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font:1rem/1.6 system-ui;margin:8vw;max-width:48rem}li{padding:.3rem 0}h1{line-height:1.2}</style><main><h1>${escapeHtml(title)}</h1><ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul></main></html>`;
  return new MessageMedia('text/html', Buffer.from(html).toString('base64'), 'daftar.html');
}

async function news(topic, request = fetch) {
  if (topic.length > 120) throw new Error('Topik berita maksimal 120 karakter.');
  const endpoint = new URL(topic ? 'https://news.google.com/rss/search' : 'https://news.google.com/rss');
  endpoint.search = new URLSearchParams({ hl: 'id', gl: 'ID', ceid: 'ID:id', ...(topic && { q: topic }) });
  let text = '';
  try {
    const res = await request(endpoint, { signal: AbortSignal.timeout(12000), redirect: 'error' });
    if (!res.ok) throw new Error('feed');
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      text += decoder.decode(chunk, { stream: true });
      if (text.length > 1_000_000) throw new Error('size');
    }
    text += decoder.decode();
  } catch { throw new Error('Feed berita belum bisa dibuka. Coba lagi nanti.'); }
  const decode = text => text.replace(/&(?:amp|quot|apos|lt|gt|#39);/g, v => ({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>', '&#39;': "'" })[v]);
  const items = [];
  for (const [, item] of text.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const title = item.match(/<title>([^<]+)<\/title>/)?.[1];
    const link = item.match(/<link>([^<]+)<\/link>/)?.[1];
    if (!title || !link || !/^https:\/\/news\.google\.com\//.test(link)) continue;
    items.push(`${items.length + 1}. ${decode(title).slice(0, 160)}\n${decode(link)}`);
    if (items.length === 4) break;
  }
  return items.length ? `Judul berita dari Google News${topic ? ` — ${topic}` : ''}:\n\n${items.join('\n\n')}` : 'Belum ada berita untuk topik itu.';
}

module.exports = { videoUrl, downloadVideo, listPage, news };
