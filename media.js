const { MessageMedia } = require('whatsapp-web.js');

const maxImageBytes = 5 * 1024 * 1024;
const maxAttachmentBytes = 16 * 1024 * 1024;
const maxImageBody = Math.ceil(maxImageBytes / 3) * 4 + 20000;

function imageMedia(image) {
  const data = image?.data;
  if (typeof data !== 'string' || !data || data.length > Math.ceil(maxImageBytes / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('Foto harus JPG, PNG, atau WebP, maksimal 5 MB.');
  const bytes = Buffer.from(data, 'base64');
  const jpeg = bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
  const png = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (bytes.length > maxImageBytes || (!jpeg && !png && !webp)) throw new Error('Foto harus JPG, PNG, atau WebP, maksimal 5 MB.');
  const subtype = jpeg ? 'jpeg' : png ? 'png' : 'webp';
  return new MessageMedia(`image/${subtype}`, data, `foto.${jpeg ? 'jpg' : subtype}`);
}

function attachmentMedia(media) {
  if (/^image\//.test(media?.mimetype || '')) return imageMedia(media);
  const allowed = /^(video\/mp4|application\/pdf|text\/(plain|csv|markdown)|application\/json)$/;
  const mimetype = media?.mimetype?.split(';')[0];
  if (!allowed.test(mimetype || '') || typeof media.data !== 'string' || !media.data ||
      media.data.length > Math.ceil(maxAttachmentBytes / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(media.data) ||
      Buffer.byteLength(media.data, 'base64') > maxAttachmentBytes) {
    throw new Error('Lampiran harus MP4, PDF, TXT, CSV, Markdown, atau JSON maksimal 16 MB.');
  }
  const extensions = { 'video/mp4': 'mp4', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv', 'text/markdown': 'md', 'application/json': 'json' };
  return new MessageMedia(mimetype, media.data, `lampiran.${extensions[mimetype]}`);
}

async function downloadAttachment(message) {
  const limit = message.type === 'image' ? maxImageBytes : maxAttachmentBytes;
  const media = await message.downloadMediaStream({ chunkSize: 512 * 1024 });
  if (!media?.stream) throw new Error('Lampiran tidak tersedia.');
  const chunks = [];
  let size = 0;
  const timer = setTimeout(() => media.stream.destroy(new Error('Waktu unduh lampiran habis.')), 30000);
  try {
    for await (const chunk of media.stream) {
      size += chunk.length;
      if (size > limit) throw new Error('Lampiran melebihi batas ukuran.');
      chunks.push(chunk);
    }
    return attachmentMedia({ mimetype: media.mimetype, data: Buffer.concat(chunks).toString('base64') });
  } finally { clearTimeout(timer); }
}

module.exports = { imageMedia, attachmentMedia, downloadAttachment, maxImageBody };
