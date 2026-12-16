const accessToken = location.hash.slice(1);
const dashboard = location.pathname === '/mony/';
const statusText = document.querySelector('#status');
const login = document.querySelector('#login');
const agentGuide = document.querySelector('#agent-guide');
const instructions = document.querySelector('#instructions');
const step = document.querySelector('#step');
const qr = document.querySelector('#qr');
const code = document.querySelector('#code');
const phonePairing = document.querySelector('#phone-pairing');
const codeForm = document.querySelector('#code-form');
const codeFeedback = document.querySelector('#code-feedback');
const phone = document.querySelector('#phone');
const authorization = accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
const deliveryForm = document.querySelector('#delivery-form');
const deliveryFeedback = document.querySelector('#delivery-feedback');
const activitySummary = document.querySelector('#activity-summary');
const activityLog = document.querySelector('#activity-log');
let lastActivity;

const messages = {
  starting: 'Membuka WhatsApp Web…',
  preparing: 'Menyiapkan QR…',
  qr: 'Scan QR untuk menghubungkan akun.',
  code: 'Masukkan kode di WhatsApp.',
  authenticated: 'Akun sudah ditautkan. Menunggu WhatsApp siap…',
  ready: 'WhatsApp terhubung. Mony siap digunakan.',
  'qr-error': 'QR tidak dapat ditampilkan. Tunggu QR berikutnya atau jalankan ulang Mony.',
  offline: 'Halaman tidak dapat menghubungi Mony. Mencoba lagi…'
};

function render(state) {
  const message = messages[state.status];
  if (statusText.textContent !== message) statusText.textContent = message;
  qr.hidden = state.status !== 'qr';
  code.hidden = state.status !== 'code';
  instructions.hidden = qr.hidden && code.hidden;
  agentGuide.hidden = state.status !== 'ready';
  phonePairing.hidden = !['qr', 'code', 'qr-error'].includes(state.status);
  if (qr.hidden) qr.removeAttribute('src');
  else if (qr.getAttribute('src') !== state.qr) qr.src = state.qr;
  code.textContent = code.hidden ? '' : state.code;
  if (!qr.hidden) step.textContent = 'Arahkan kamera WhatsApp ke QR di bawah.';
  if (!code.hidden) step.textContent = 'Pilih Tautkan dengan nomor telepon, lalu masukkan kode di bawah.';
}

async function refresh() {
  try {
    const response = await fetch('./state', {
      headers: authorization,
      signal: AbortSignal.timeout(5000)
    });
    if (dashboard && (response.redirected || response.status === 401)) {
      render({ status: 'offline' });
      statusText.textContent = 'Sesi portal admin berakhir. Masuk kembali lalu buka halaman ini lagi.';
      login.hidden = false;
      return;
    }
    if (response.status === 401) {
      render({ status: 'offline' });
      statusText.textContent = 'Tautan pairing tidak berlaku. Buka URL terbaru dari terminal Mony.';
      return;
    }
    if (!response.ok) throw new Error();
    render(await response.json());
    await refreshActivity().catch(() => { activitySummary.textContent = 'Log belum dapat dimuat.'; });
  } catch {
    render({ status: 'offline' });
    activitySummary.textContent = 'Log belum dapat dimuat.';
  }
  setTimeout(refresh, 1500);
}

async function refreshActivity() {
  const response = await fetch('./logs', { headers: authorization, signal: AbortSignal.timeout(3000) });
  if (!response.ok || response.redirected) throw new Error();
  const events = await response.json();
  const latest = events.at(-1);
  const marker = latest && `${latest.at}/${latest.id}`;
  activitySummary.textContent = events.length ? '100 aktivitas terakhir sejak Mony dijalankan.' : 'Belum ada aktivitas.';
  if (marker === lastActivity) return;
  lastActivity = marker;
  activityLog.replaceChildren(...events.reverse().map(entry => {
    const row = document.createElement('li');
    row.textContent = `${new Date(entry.at).toLocaleTimeString('id-ID')} — ${entry.event}: ${entry.detail}`;
    return row;
  }));
}

codeForm.addEventListener('submit', async event => {
  event.preventDefault();
  const number = phone.value.trim();
  if (!/^\+?[1-9]\d{6,14}$/.test(number)) {
    codeFeedback.textContent = 'Masukkan nomor dalam format internasional, misalnya +628123456789.';
    return;
  }
  const button = codeForm.querySelector('button');
  button.disabled = true;
  codeFeedback.textContent = 'Meminta kode ke WhatsApp…';
  try {
    const response = await fetch('./code', {
      method: 'POST', headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number }), redirect: 'manual', signal: AbortSignal.timeout(25000)
    });
    if (response.type === 'opaqueredirect' || response.status === 401) {
      login.hidden = false;
      codeFeedback.textContent = 'Akses berakhir. Masuk kembali lalu buka halaman penautan.';
      return;
    }
    codeFeedback.textContent = await response.text();
    if (response.ok) phone.value = '';
  } catch { codeFeedback.textContent = 'Permintaan belum selesai. Tunggu sebentar sebelum mencoba lagi.'; }
  finally { button.disabled = false; }
});

deliveryForm.addEventListener('submit', async event => {
  event.preventDefault();
  const action = event.submitter?.value;
  if (!['send', 'status'].includes(action)) return;
  const number = document.querySelector('#recipient').value.trim();
  const text = document.querySelector('#delivery-text').value.trim();
  const file = document.querySelector('#photo').files[0];
  if (action === 'send' && !/^\+?[1-9]\d{6,14}$/.test(number)) {
    deliveryFeedback.textContent = 'Isi nomor tujuan dalam format internasional.';
    return;
  }
  if ((!text && !file) || (file && file.size > 5 * 1024 * 1024)) {
    deliveryFeedback.textContent = 'Isi pesan atau pilih foto maksimal 5 MB.';
    return;
  }
  const buttons = deliveryForm.querySelectorAll('button');
  buttons.forEach(button => { button.disabled = true; });
  deliveryFeedback.textContent = 'Mengirim ke WhatsApp…';
  try {
    let image;
    if (file) {
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      image = { data };
    }
    const response = await fetch(`./${action}`, {
      method: 'POST', headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number, text, image }), redirect: 'manual', signal: AbortSignal.timeout(95000)
    });
    if (response.type === 'opaqueredirect' || response.status === 401) {
      login.hidden = false;
      deliveryFeedback.textContent = 'Sesi berakhir. Masuk kembali ke portal admin.';
      return;
    }
    deliveryFeedback.textContent = response.headers.get('content-type')?.startsWith('text/plain')
      ? await response.text() : 'Pengiriman belum dikonfirmasi. Cek WhatsApp sebelum mencoba lagi.';
    if (response.ok) deliveryForm.reset();
  } catch { deliveryFeedback.textContent = 'Pengiriman belum dikonfirmasi. Cek WhatsApp sebelum mencoba lagi.'; }
  finally { buttons.forEach(button => { button.disabled = false; }); }
});

if (dashboard || accessToken) void refresh();
else {
  statusText.textContent = 'Buka tautan lengkap yang ditampilkan di terminal Mony.';
  activitySummary.textContent = 'Log tersedia setelah akses pairing dibuka.';
}
