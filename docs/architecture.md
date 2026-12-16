# Arsitektur

- **Transport:** `index.js`, `pairing.js`, dan `bridge.js` menerima pesan, mengecek identitas/allowlist, lalu mengirim respons. Kontak biasa tidak memanggil CLI Hermes.
- **Pemilik:** `agent.js` memilih aksi setelah memverifikasi metadata pengirim; `intent.js` menerjemahkan kalimat ke aksi terbatas. Pesan terusan tidak masuk jalur pemilik. Jangan perlakukan teks yang mengaku sebagai pemilik sebagai bukti otorisasi.
- **Kemampuan:** `reminders.js` menyimpan pengingat; `owner-extras.js` menangani file HTML, RSS, dan unduhan opsional; `manager.js` membaca dokumen dan merangkum chat tertentu.
- **Provider:** `model.js`/`model.py` menjembatani ke konfigurasi Hermes; `agent.js` memulai CLI profil untuk percakapan pemilik.

## Menambah kemampuan

1. Buat handler kecil dengan input/output yang jelas. Tulis uji input valid, input salah dan gagal transport. Suntikkan jam/transport untuk teknologi yang tidak selalu tersedia.
2. Tambahkan intent yang terbatas. Jika bertabrakan dengan chat biasa, jadikan chat sebagai default. Uji bahwa tamu dan grup tidak memperoleh akses pemilik.
3. Jangan menganggap aksi sukses dari teks model. Untuk penyimpanan, baca balik data; untuk kiriman, cek ID; untuk URL, cek HTTP dan isi yang diharapkan.

## Roadmap

- **Halaman ke URL HTTPS:** adapter hosting terpisah, HTML aman, preview lalu persetujuan sebelum publikasi, hapus/masa berlaku, batas akses, serta verifikasi dari luar. Template saat ini hanya membuat dan mengirim HTML sebagai file.
- **Kalender dan pengingat mingguan:** adapter kalender per pemilik, timezone eksplisit, uji jadwal berulang dan konflik. Implementasi sekarang menyediakan relatif dan harian WIB, bukan sinkronisasi kalender.
- **Penskalaan:** state file dan lock dalam proses cocok untuk satu instance. Baru pindah ke penyimpanan transaksional saat perlu beberapa worker; jangan jalankan beberapa bridge pada direktori data yang sama. Keamanan, autentikasi admin internet, dan delivery exactly-once tidak dijanjikan template ini.
