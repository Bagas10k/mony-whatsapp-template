# Mony WhatsApp Template

Template asisten WhatsApp berbahasa Indonesia. Chat pemilik dapat memakai Hermes; kontak lain yang diizinkan hanya masuk jalur balasan model, bukan jalur alat. Proyek ini tidak menyertakan akun, memori, atau kredensial.

## Mulai

```bash
PUPPETEER_SKIP_DOWNLOAD=true npm ci
npm test
cp settings.example.json settings.json
chmod 600 settings.json
```

Node.js 22+ untuk instalasi dan tes. Untuk akun sungguhan siapkan Chrome/Chromium (`WA_CHROME` bila tidak memakai browser Puppeteer), Python 3, serta satu profil Hermes bernama `mony` dengan model OpenAI-compatible. Gunakan user OS terpisah atau kontainer terbatas untuk profil bot; pemilik yang lolos verifikasi dapat mengakses alat profil yang diaktifkan. Jangan gunakan profil yang menyimpan akses produksi.

| Opsi | Fungsi |
|---|---|
| `settings.json` | Salinan lokal dari contoh; `allowed: []` berarti kontak lain tidak dibalas. `ownerNumber` opsional; jika diisi, juga harus ada di `allowed`. |
| `MONY_PROFILE` | Nama profil untuk CLI Hermes; default `mony`. |
| `MONY_HERMES_HOME` | Lokasi data profil; default `~/.hermes/profiles/<MONY_PROFILE>`. |
| `HERMES_BIN`, `HERMES_SOURCE` | Override launcher dan direktori sumber Hermes jika pemasangannya tidak standar. |
| `WA_CHROME` | Lokasi Chrome/Chromium. |
| `MONY_YTDLP_PATH` | Jalur absolut ke salinan yt-dlp opsional. |

Dari terminal interaktif, `npm run test:model` menguji provider dan `npm start` memulai paired runtime. Pindai QR dari **WhatsApp → Perangkat tertaut**. Alternatif: `npm start -- --web` membuka pairing lokal; URL yang dicetak bersifat rahasia. Jangan forward pairing page ke internet. Jalur socket `MONY_PAIRING_SOCKET` memerlukan proxy admin sendiri dan tidak dipakai untuk instalasi biasa.

Contoh: “Tolong ingat ya, ringkasan mulai dari kesimpulan”, “Bikinkan halaman checklist rapat”, “Ingatkan saya 30 menit lagi untuk cek agenda”, “Ingatkan saya setiap hari jam 07:00 untuk cek agenda”, atau “Kita mulai obrolan baru ya”. HTML dikirim sebagai file, bukan URL publik.

### Publikasi halaman (opsional)

Secara bawaan Mony hanya mengirim HTML sebagai lampiran. Untuk staging, set `MONY_PAGE_ORIGIN` ke origin HTTPS khusus halaman dan `MONY_PAGE_PORT` ke port loopback (default `3200`). Reverse proxy hanya meneruskan `GET`/`HEAD` untuk `/pages/<token>` ke listener itu, tanpa cache. Jangan proxy halaman pairing, panel admin, atau file data ke origin publik. Link halaman bisa dibuka siapa pun yang memilikinya; jangan terbitkan data pribadi.

Caption lampiran menampilkan judul, maksimal tiga poin, dan aturan akses. Baca lampiran lengkap sebelum membalasnya dengan “Terbitkan halaman itu”. Mony baru mengirim URL setelah verifikasi HTTPS, disertai waktu kedaluwarsa dalam WIB. Jika verifikasi gagal, Mony mencoba menarik hanya link yang baru dibuat; link yang sudah pernah terbit tidak ikut dicabut. Untuk mencabut, bilang “Cabut link” diikuti URL lengkap. Untuk rollback, hapus rute proxy dan hapus `MONY_PAGE_ORIGIN` sebelum restart instance staging; pratinjau HTML tetap tersedia. Sebelum deploy produksi, lakukan uji dari HP di akun terpisah. Uji TLS lokal memerlukan OpenSSL dan Node.js 22.19+ atau 24.5+.

[Rancangan pengembangan](docs/roadmap.md) · [Arsitektur dan batas keamanan](docs/architecture.md) · [Aturan kontribusi](AGENTS.md)

CI menjalankan tes tanpa kredensial atau WhatsApp asli. Pairing, pengiriman ke HP, dan provider pada mesin baru perlu smoke test sendiri. `whatsapp-web.js` bukan integrasi resmi Meta; kompatibilitas dan status akun tidak dijamin. Pesan yang diproses bisa diteruskan ke provider model yang dipilih.
