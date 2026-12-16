(() => {
  const get = id => document.querySelector(`#control-${id}`);
  const token = location.hash.slice(1);
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const soul = get('soul');
  let snapshot, baseline, version, busy = false;
  const date = value => value ? new Date(value).toLocaleString('id-ID', {timeZone:'Asia/Jakarta'}) + ' WIB' : '—';
  const bytes = value => `${(value / 1e6).toLocaleString('id-ID', {maximumFractionDigits: 3})} MB`;
  function button(label, action) { const el = document.createElement('button'); el.type = 'button'; el.textContent = label; el.onclick = action; return el; }
  function remove(label, payload) { return button('Hapus', () => { if (confirm(`Hapus ${label}? Tindakan ini tidak bisa dibatalkan.`)) request(payload); }); }
  function rows(id, list, render, empty) {
    get(id).replaceChildren(...(list.length ? list.map(render) : [empty]).map(value => {
      const item = document.createElement('li'); item.append(...(Array.isArray(value) ? value : [value])); return item;
    }));
  }
  async function download(item) {
    try {
      const res = await fetch(`./asset/${item.id}`, {headers});
      if (!res.ok) throw new Error(`Unduhan gagal (${res.status}).`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a'); a.href = url; a.download = item.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (error) { get('feedback').textContent = error.message; }
  }
  function draw(data, saved) {
    get('quota').textContent = `${bytes(data.used)} dari ${bytes(data.quota)} terpakai · ${data.assets.length} aset`;
    get('meter').max = data.quota; get('meter').value = data.used;
    rows('assets', data.assets, item => [`${item.name} · ${bytes(item.size)} · ${item.origin} · ${date(item.at)} `, button('Unduh', () => download(item)), ' ', remove(`aset “${item.name}”`, {action:'deleteAsset',id:item.id})], 'Belum ada aset tersimpan.');
    rows('reminders', data.reminders, item => `${date(item.at)} · ${item.status} · ${item.text}`, 'Belum ada pengingat WhatsApp.');
    rows('cron', data.cron, item => `${item.name || item.id} · ${item.schedule || '—'} · ${item.enabled === false ? 'nonaktif' : 'berikutnya: ' + date(item.next)} · ${item.last || 'belum dijalankan'}`, 'Profil Mony belum punya cronjob.');
    rows('skills', [...data.skills].sort((a,b) => String(b.last || '').localeCompare(String(a.last || ''))), item => `${item.name} · ${item.uses} pemakaian · ${item.changes} perubahan${item.source ? ' · ' + item.source : ''}${item.last ? ' · ' + date(item.last) : ''}`, 'Belum ada aktivitas skill tercatat.');
    if (!snapshot || soul.value === baseline || soul.value === saved) { soul.value = data.soul; version = data.soulVersion; }
    baseline = data.soul;
    get('notes').replaceChildren(...data.notes.map(group => {
      const el = document.createElement('section');
      const title = document.createElement('h3'); title.textContent = group.name === 'USER' ? 'Tentang pemilik' : 'Catatan Mony';
      const list = document.createElement('ul');
      group.entries.forEach((text,index) => {
        const row = document.createElement('li'); const p = document.createElement('p'); p.textContent = text;
        row.append(p, remove('entri memori ini', {action:'deleteMemory',name:group.name,index,version:group.version})); list.append(row);
      });
      if (!group.entries.length) { const row = document.createElement('li'); row.textContent = 'Kosong.'; list.append(row); }
      el.append(title,list); return el;
    }));
    snapshot = data;
  }
  async function request(body) {
    if (busy) return;
    busy = true; get('save').disabled = true;
    try {
      const res = await fetch('./control', {method:body ? 'POST' : 'GET', headers:{...headers,...(body && {'Content-Type':'application/json'})}, body:body && JSON.stringify(body), signal:AbortSignal.timeout(18000)});
      if (res.redirected || res.status === 401 || res.status === 403) throw new Error('Masuk kembali sebagai admin portal admin.');
      if (!res.ok) throw new Error(await res.text());
      draw(await res.json(),body?.value);
      get('feedback').textContent = body ? 'Perubahan sudah tersimpan.' : 'Data terbaru dimuat.';
    } catch (error) { get('feedback').textContent = error.message; }
    finally { busy = false; get('save').disabled = !snapshot; }
  }
  get('center').querySelectorAll('details').forEach(el => el.addEventListener('toggle', () => { if (el.open && !snapshot) request(); }));
  get('refresh').onclick = () => request();
  get('save').onclick = () => request({action:'saveSoul',value:soul.value,version});
})();
