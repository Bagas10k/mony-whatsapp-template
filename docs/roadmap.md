# Rancangan pengembangan Mony

**Tujuan:** pengguna cukup ngobrol di WhatsApp. Mony menghasilkan file, tautan, atau jadwal yang benar-benar bisa dipakai—bukan sekadar balasan yang terdengar sudah mengerjakan.

## Posisi sekarang

Template lokal sudah bisa membuat HTML sebagai lampiran dan menjadwalkan pengingat sekali jalan atau harian WIB. Batas itu penting: lampiran bukan URL publik; pengingat WhatsApp bukan acara kalender. Instance aktif dan template diuji dan dirilis terpisah.

## Urutan kerja

| Tahap | Hasil untuk pengguna | Kriteria lulus |
|---|---|---|
| **0 · Baseline** | Repo template dapat diklon dan dites tanpa akun WhatsApp. | `npm ci` dan `npm test` lulus di clone bersih; CI tanpa rahasia. Default tidak membalas kontak lain. |
| **1 · Halaman → tautan HTTPS** | “Bikin halaman checklist dan kasih linknya.” Mony kirim pratinjau, lalu tautan setelah pengguna menyetujui publikasi. | Pratinjau sama dengan halaman yang diterbitkan; tautan diuji HTTP 200 dan isinya cocok. Link kedaluwarsa atau dicabut tidak lagi menyajikan halaman. Isi pengguna dirender sebagai data, bukan skrip. Jika hosting gagal, tawarkan file HTML tanpa mengarang tautan. |
| **2 · Jadwal dari kalimat biasa** | “Ingatkan saya tiap Senin jam 9 pagi.” Bisa lihat, ubah, dan batalkan jadwal dengan kata-kata biasa. | Jam/hari dan zona waktu jelas atau ditanyakan; jadwal bertahan setelah restart; tidak mengejar kiriman lama bertumpuk; retensi dan perilaku saat pengiriman tidak pasti terdokumentasi. Tes dengan jam tiruan lalu satu smoke test pada akun uji. |
| **3 · Kalender opsional** | “Masukkan ini ke kalender saya.” Mony menampilkan judul, waktu, zona, dan peserta untuk ditinjau sebelum menulis. | Integrasi punya izin minimum, perubahan dikonfirmasi, acara dibaca balik lewat ID, dan pengulangan permintaan tidak menggandakan acara. Jika kalender belum terhubung, hasil cadangan berupa agenda/berkas kalender, tanpa klaim tersinkron. |
| **4 · Kemampuan baru dan belajar dari koreksi** | Riset dengan sumber, dokumen yang bisa diunduh, dan preferensi yang dipakai lintas obrolan. | Tiap kemampuan punya kontrak input/output, izin, batas waktu dan fallback; pelajaran dari pemilik terverifikasi dapat dibaca ulang; pesan pihak ketiga tidak mengubah memori; output hanya diklaim selesai jika artefaknya ada. |
| **5 · Operasi beberapa instance** | Akun dan data terisolasi; kegagalan satu instance tidak menahan yang lain. | Baru dikerjakan setelah ada kebutuhan beberapa worker. Uji restart dan konkurensi, deduplikasi aksi, pemulihan backup, serta ukur keberhasilan aksi dan latensi p95 per kemampuan. |

Tahap 1 dan 2 bisa dikerjakan paralel setelah baseline stabil. Kalender mengikuti keputusan model jadwal pada tahap 2. Jangan migrasi penyimpanan hanya untuk mengejar skala yang belum dibutuhkan.

## Jalur eksekusi

`Pesan → verifikasi pemilik → pilih kemampuan → validasi input → persetujuan jika perlu → eksekusi → verifikasi hasil → balas`

Model mengusulkan kemampuan dan argumen; kode menentukan otorisasi, tujuan, batas, dan apakah aksi boleh dijalankan. Menjadwalkan pengingat pribadi yang jelas tidak perlu konfirmasi tambahan. Publikasi halaman, perubahan kalender eksternal, pengiriman ke orang lain, dan posting Status perlu konfirmasi atas detail aksi yang akan dijalankan.

## Backlog sprint pertama: halaman jadi link

**Kemajuan:** P1.1–P1.3 lulus tes lokal dengan transport WhatsApp tiruan dan HTTP loopback sungguhan. Draf aktif per pemilik disimpan di `.mony-pages.json` (diabaikan Git) selama 24 jam. Balas ke lampiran terbaru dengan “Terbitkan halaman itu”; ID lampiran mengikat persetujuan ke versi draf. “Cabut link <tautan>” hanya berlaku untuk halaman milik chat tersebut. Jika verifikasi gagal, Mony tidak mengirim URL dan mencoba menarik kembali hasil publikasi. P1.4: startup opsional dan HTTPS lewat reverse proxy lokal sudah diuji. Publikasi mati secara default; ketika aktif, endpoint internal hanya mendengarkan di loopback. Belum ada deploy staging publik atau uji dari HP dengan akun WhatsApp uji. Penyimpanan untuk satu proses.

- **P1.1 — Pratinjau:** render judul dan daftar dengan HTML aman, tanpa skrip/iframe dari input.
- **P1.2 — Publikasi terpisah:** buat adapter hosting dengan operasi `publish`, `verify`, dan `revoke`. Uji dulu dengan adapter lokal; host HTTPS sungguhan dikonfigurasi belakangan.
- **P1.3 — Persetujuan lewat chat:** pengguna dapat bilang “terbitkan halaman itu”; draf kedaluwarsa atau sudah berubah tidak boleh diterbitkan dari konfirmasi lama.
- **P1.4 — Uji kegagalan:** hosting putus, link salah, pencabutan, dan akun nonpemilik; uji satu link live di lingkungan uji, bukan dari bot produksi.

## Cara menjaga proyek rapi

Satu fitur per PR. Tulis skenario pengguna, batas akses, tes gagal sebelum perbaikan, hasil uji, dan cara rollback. CI wajib hijau sebelum merge. Jalankan akun uji terpisah untuk pairing atau kiriman; jangan pindahkan fitur ke bot aktif sebelum jalurnya lulus dari HP. Untuk publikasi, jangan commit kredensial, sesi, nomor asli, isi chat, atau artefak pengguna.
