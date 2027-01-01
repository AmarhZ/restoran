# Warung Senja — Website Pemesanan Restoran

Landing page, pilih menu (makanan / minuman / snack), pembayaran **QRIS statis** dengan konfirmasi kasir,
pemesanan per **cabang toko**, foto menu yang diunggah ke database, dan **panel admin**.

## Menjalankan

```bash
npm install
# .env tidak wajib. Akun admin dibuat lewat halaman /admin/ (lihat bawah)
npm start
```

- Website: http://localhost:3000
- Admin:   http://localhost:3000/admin/  — pertama kali dibuka akan meminta **kode setup** yang tampil di terminal, lalu kamu memilih username dan password sendiri

## Langkah pertama (wajib)

1. Masuk **Admin > Pengaturan > Pembayaran QRIS**, unggah gambar QRIS restoran
   (PNG/JPG/WebP, maks. 2 MB) dan isi nama merchant. **Tanpa gambar ini pelanggan tidak bisa memesan.**
2. Di **Admin > Cabang**, ubah cabang bawaan atau tambah cabang baru (nama, kode, alamat, jam buka).
3. Ubah nama restoran dan pajak di **Pengaturan**. Lalu sesuaikan menu di **Admin > Menu**, termasuk unggah foto tiap menu.

## Alur pembayaran (QRIS dinamis, konfirmasi manual)

1. Pelanggan memilih cabang (atau membuka QR/tautan cabang) dan menu, lalu pesanan dibuat dengan status **Menunggu bayar**.
2. Halaman bayar membuat QRIS **dengan nominal sudah terisi** dari QRIS statis milik toko. Pelanggan cukup
   memindai, lalu menekan **Saya sudah bayar**. Jika e-wallet menolak QR yang diubah, pelanggan bisa menekan
   **Pakai QRIS biasa** (gambar statis, nominal diketik sendiri, ada tombol **Salin nominal**).
3. Di admin, pesanan muncul di tab **Perlu konfirmasi** dengan bunyi notifikasi.
   Kasir mengecek mutasi / notifikasi dari bank atau e-wallet, lalu menekan **Konfirmasi pembayaran**.
4. Pesanan berubah menjadi **Sudah dibayar**, halaman pelanggan ikut berubah, dan dapur memprosesnya:
   Disiapkan, Siap diantar, Selesai.

Catatan:
- **Sistem tidak bisa memeriksa uang masuk sendiri.** Konfirmasi dilakukan manusia, jadi selalu cocokkan
  nominal dan waktunya dengan mutasi sebelum menekan konfirmasi.
- Admin mengunggah gambar QRIS di tab Pengaturan; teksnya dibaca di browser dan divalidasi (CRC) di server.
  Tombol **QRIS dinamis** di Pengaturan mematikan fitur ini bila acquirer toko tidak menerimanya.
  Beberapa acquirer/e-wallet bisa menolak QRIS statis yang dimodifikasi: uji dulu dengan transaksi kecil.
- Jika memakai QRIS statis dan nominal salah, kasir bisa membatalkan pesanan dan mengembalikan uang manual.
- Pesanan yang belum ditandai "Saya sudah bayar" kedaluwarsa otomatis setelah 30 menit. Pesanan yang
  sudah ditandai menunggu kasir dan tidak kedaluwarsa. Pesanan kedaluwarsa masih bisa dikonfirmasi
  jika uangnya ternyata masuk.

## Cabang toko (pengganti pembatasan lokasi)

Lokasi GPS tidak lagi dipakai. Pengunjung dikenali lewat **cabang toko**:

1. Tiap cabang punya **kode** (mis. `kemang`) dan tautan `https://domainmu/?cabang=kemang`.
   Cetak tautan itu sebagai QR di meja cabang tersebut, jadi pelanggan langsung masuk ke cabang yang benar.
2. Tanpa tautan, jika ada lebih dari satu cabang, pelanggan diminta memilih cabang sekali
   (pilihan diingat di browser). Jika hanya ada satu cabang, otomatis dipakai.
3. Server mengecek ulang cabang saat pesanan dibuat (harus ada dan sedang buka), lalu menyimpannya di pesanan.
   Admin bisa menyaring pesanan per cabang dan menutup cabang tertentu tanpa menutup seluruh restoran.

Catatan: kode cabang bukan rahasia. Siapa pun yang tahu tautannya bisa memesan atas nama cabang itu.
Jika perlu bukti bahwa pemesan benar-benar di tempat, gunakan konfirmasi pelayan atau kode meja.

## QR per meja

Di admin, tab Cabang, tombol **Cetak QR meja** membuka lembar siap cetak (`/admin/qr.html`). Setiap QR berisi
`/?cabang=<kode>&meja=<nomor>`: pelanggan yang memindainya langsung masuk ke cabang dan nomor meja yang benar.

## Status langsung

Status pesanan dikirim lewat Server-Sent Events: halaman pelanggan dan dasbor admin berubah seketika tanpa
refresh. Bila koneksi putus, halaman beralih ke polling berkala. Saat pembayaran dikonfirmasi, pelanggan
melihat konfeti (sekali per pesanan). Perpindahan halaman memakai View Transitions bila didukung browser,
dan tombol tambah menampilkan efek terbang ke keranjang (mati bila "kurangi gerakan" aktif).

Library pihak ketiga (qrcode-generator, canvas-confetti, jsQR; MIT) ada di `public/vendor/`, tanpa CDN,
dan dimuat hanya saat dibutuhkan.

## Pilihan per menu

Di admin, Menu > Ubah, bagian **Pilihan menu**: tambah grup seperti Level pedas, Ukuran, atau Tambahan
(pilih satu / boleh banyak, wajib atau tidak, dengan harga tambahan per pilihan). Tersedia tombol cepat
untuk tiga contoh itu. Harga akhir dihitung ulang di server dari data menu, dan pilihan tercatat di pesanan,
tiket dapur, dan laporan. Baris dengan menu sama tetapi pilihan berbeda tetap terpisah di keranjang.

## Menu habis per cabang

Di tab Menu, pilih cabang pada menu "Ketersediaan" lalu matikan saklar menu yang habis di cabang itu saja.
Cabang lain tidak terpengaruh. Saklar pada tampilan "semua cabang" mematikan menu di semua cabang.
Pelanggan melihat tanda Habis sesuai cabangnya, dan server menolak pesanan menu yang habis.

## Stok per menu (sisa porsi)

Di tab Menu, kolom **Sisa porsi** diisi per cabang (pilih cabang dulu bila ada lebih dari satu). Kosong berarti tidak dibatasi.

- Setiap pesanan langsung **menahan** porsinya, jadi dua pelanggan tidak bisa memesan porsi terakhir yang sama.
- Stok 0 menandai menu **habis otomatis**. Mengisi stok di atas 0 membukanya lagi.
- Pesanan yang **dibatalkan** atau **kedaluwarsa** mengembalikan porsinya (sekali saja). Bila pelanggan terlambat bayar dan kasir tetap mengonfirmasi, porsinya ditahan lagi.
- Semua baris dari menu yang sama (dengan pilihan berbeda) berbagi satu sisa porsi.
- **Stok harian**: isi "Stok harian" di dialog menu, lalu tekan **Isi ulang stok harian** tiap pagi untuk mengisi semua menu itu sekaligus.
- Pelanggan melihat "Sisa N" bila tinggal 5 porsi atau kurang, dan jumlah di keranjang dibatasi sesuai sisa. Server tetap memeriksa ulang saat pesanan dibuat.
- Tenggang kedaluwarsa pesanan: `PAY_WINDOW_MIN` (bawaan 30 menit) dan `PAY_GRACE_MS` (bawaan 60000).

## Pengguna dan halaman

Satu situs, lima jenis pengguna. Masing-masing hanya melihat halaman untuk tugasnya.

| Pengguna | Halaman | Bisa |
|---|---|---|
| **Pelanggan** (tanpa akun) | `/` halaman pesan, `/bayar.html` halaman pembayaran | memilih cabang dan menu, memesan, membayar QRIS, memantau status |
| **Kasir** | `/admin/`: Pesanan dan Pesan manual | konfirmasi pembayaran, pesanan manual (tunai dengan kembalian, atau QRIS), selesaikan dan batalkan pesanan, cetak tiket |
| **Gudang** | `/admin/`: Stok | sisa porsi per cabang, stok harian, tandai habis, riwayat perubahan stok |
| **Koki** | `/admin/dapur.html` (login akun langsung ke sini) | papan dapur: mulai siapkan, siap diantar |
| **Admin** | `/admin/`: semua tab, termasuk Akun | mengatur semuanya, membuat akun, memantau semua pengguna |

Akun pertama (dibuat saat setup, atau dari `ADMIN_USER`/`ADMIN_PASSWORD`) selalu **Admin** dan tidak bisa dihapus. Akun lain dibuat Admin di **Akun > Tambah akun**.

### Izin per peran

| | Admin | Kasir | Gudang | Koki |
|---|---|---|---|---|
| Lihat pesanan, konfirmasi bayar, selesaikan, batalkan | ya | ya | tidak | tidak |
| Pesan manual | ya | ya | tidak | tidak |
| Memasak (disiapkan, siap diantar) | ya | tidak | tidak | ya (layar dapur) |
| Sisa porsi, stok harian, tandai habis | ya | tidak | ya | tidak |
| Tambah, ubah, hapus menu | ya | tidak | tidak | tidak |
| Cabang, laporan, CSV, pengaturan, QRIS, cadangan, PIN dapur | ya | tidak | tidak | tidak |
| Akun dan pemantauan pengguna | ya | tidak | tidak | tidak |

- Izin dijaga **di server** dengan daftar putih per peran (`ROLE_ALLOWED`): rute baru otomatis khusus Admin sampai sengaja dibuka. Menyembunyikan tab di layar hanya kemudahan, bukan pengamanan.
- Kasir, gudang, dan koki bisa **terikat satu cabang**: hanya melihat dan mengubah data cabang itu. Tanpa cabang, mereka melihat semua cabang.
- Peran dan status akun dibaca dari database tiap permintaan. Akun yang dinonaktifkan, dihapus, atau diganti passwordnya langsung kehilangan sesi, dan perubahan peran langsung berlaku.
- Koki memakai sesi 7 hari (tablet dapur dipakai seharian), peran lain 12 jam. Layar dapur juga masih bisa dibuka dengan PIN bersama.
- Staf mengganti password sendiri lewat "Ganti password saya". Admin bisa mereset dari tab Akun.
- Password staf disimpan sebagai hash scrypt di pengaturan, jadi ikut berkas cadangan. Simpan cadangan seperti menyimpan kata sandi.

### Pesan manual (kasir)

Untuk pelanggan yang datang langsung. Kasir memilih menu (dengan pilihan level pedas dan sebagainya), nama dan meja boleh kosong, lalu:

- **Tunai**: isi uang diterima (atau kosongkan untuk uang pas). Pesanan langsung lunas, masuk ke dapur, dan kembalian tampil. Uang kurang ditolak.
- **QRIS**: pesanan menunggu pembayaran. Kasir membuka halaman bayar untuk ditunjukkan ke pelanggan, lalu mengonfirmasi di tab Pesanan setelah uang masuk.

Harga dan stok tetap dihitung dan diperiksa di server, sama seperti pesanan pelanggan. Pesanan manual tampil dengan label "manual oleh nama kasir" dan metode pembayarannya.

### Halaman Akun (Admin)

- **Pengguna**: semua akun dengan peran, cabang, status, terakhir aktif dan terakhir masuk, serta ringkasan pekerjaan (pembayaran dikonfirmasi, pesanan manual, pesanan dimasak, jumlah aktivitas). "Sedang aktif" berarti ada aktivitas dalam 5 menit terakhir.
- **Aktivitas**: log siapa mengerjakan apa (masuk, gagal masuk, konfirmasi bayar, pesan manual, ubah status, isi stok, ubah menu, ubah akun, pemulihan data, dan sebagainya), bisa difilter per pengguna. Menyimpan 500 aktivitas terbaru dan ikut berkas cadangan.
- **Pelanggan**: dikelompokkan dari pesanan (nomor HP bila ada, kalau tidak nama): jumlah pesanan, total belanja, pesanan terakhir. Tamu kasir tanpa nomor HP tidak dihitung. Pelanggan tidak punya akun, jadi ini hanya rekap pesanan.
- Percobaan masuk yang gagal dicatat dan dihitung 24 jam terakhir. Batasnya 10 percobaan per 10 menit per IP (`LOGIN_RATE_PER_10MIN`).

## Fitur operasional harian

Dipelajari dari sistem pesan QR dan kasir yang umum dipakai (ChowNow, Toast, Majoo, Moka, iSeller, Pawoon, Olsera). Semuanya di dalam aplikasi yang sama, tanpa dependensi baru.

- **Nomor antrean dan estimasi waktu siap.** Tiap pesanan mendapat nomor antrean per cabang, dimulai dari 1 setiap hari. Perkiraan siap = waktu dasar + tambahan untuk tiap pesanan yang dibayar lebih dulu di cabang yang sama. Angkanya diatur di Pengaturan > Antrean dan meja (`prepMinutes`, `prepPerOrder`). Tampil di halaman status pelanggan dan kartu pesanan admin.
- **Panggil pelayan, minta tagihan, butuh bantuan.** Tombol di halaman status (setelah dibayar) dan di header halaman menu. Satu jenis panggilan per meja hanya tercatat sekali sampai staf menekan Selesai. Kasir dan admin melihatnya sebagai banner di tab Pesanan (bunyi bila "Bunyi pesanan baru" menyala) dan di tab Meja. Kasir hanya melihat panggilan cabangnya.
- **Kode promo.** Admin membuat kode di tab Promo: persen (dengan batas potongan) atau nominal, belanja minimal, kuota, tanggal berakhir, dan boleh khusus satu cabang. Pelanggan memasukkannya di keranjang, kasir di pesan manual. Potongan dan pajak (dihitung setelah potongan) selalu dihitung ulang di server. Kuota kembali bila pesanan dibatalkan atau kedaluwarsa. Laporan dan CSV memuat total diskon dan kode yang dipakai.
- **Denah meja.** Tab Meja menampilkan status tiap meja (kosong, belum bayar, dimasak, siap diantar, memanggil) dari pesanan yang sedang berjalan. Dari sini kasir bisa menandai "Sudah diantar" atau membuka pesan manual dengan nomor meja terisi. Jumlah meja diatur di Pengaturan.
- **Shift kasir (buka dan tutup kasir).** Kasir mengisi modal awal laci saat membuka shift. Sistem menjumlahkan penjualan tunai dan QRIS sejak shift dibuka. Saat tutup, kasir mengisi uang yang dihitung dan selisihnya tercatat (pas, lebih, atau kurang). Satu shift terbuka per cabang, riwayat tersimpan dan ikut cadangan.
- **Pesan lagi.** Setelah memesan, item terakhir tersimpan di perangkat pelanggan. Tombol "Pesan lagi seperti terakhir" di keranjang kosong dan "Pesan lagi yang sama" di halaman status memasukkannya ke keranjang, memeriksa ulang ketersediaan dan pilihan menu.
- **Struk lewat WhatsApp.** Tombol di halaman status pelanggan membuka WhatsApp dengan struk siap kirim. Di kartu pesanan admin, struk langsung ke nomor HP pelanggan bila ada (08xx diubah ke 628xx). Tanpa layanan pihak ketiga.

Data baru (promo, panggilan, shift) disimpan di `settings` sehingga ikut cadangan dan pemulihan.

## Fitur tambahan (jadwal, antar, reservasi, cloud, offline, bahasa)

- **Jadwal menu dan harga.** Di dialog menu, bagian "Jadwal tampil dan harga menurut jam": batasi menu ke hari dan jam tertentu (mis. sarapan 06.00 – 10.00, boleh lewat tengah malam), tambah hingga 6 harga khusus menurut jam (happy hour), atau tandai "habis untuk hari ini saja" (otomatis tersedia lagi besok). Waktu mengikuti zona waktu di Pengaturan (`tz`, bawaan Asia/Jakarta). Harga dan ketersediaan selalu dihitung server; halaman pelanggan memuat ulang menu tiap menit.
- **Ambil sendiri dan antar.** Aktifkan di Pengaturan > Ambil sendiri dan antar. Antar butuh nomor HP dan alamat, punya ongkir tetap, minimal pesanan, dan gratis ongkir di atas batas tertentu. Ongkir ditambahkan setelah pajak. Pesan manual kasir juga punya jenis pesanan. Layar dapur menampilkan ANTAR atau AMBIL tanpa alamat pelanggan.
- **Reservasi meja.** Halaman `/reservasi.html` (tautan "Reservasi" muncul bila dibuka di Pengaturan). Kapasitas kursi dihitung per cabang dan dijaga server, dengan lama duduk, selang jam, batas waktu minimal, dan maksimal 3 reservasi aktif per nomor HP. Admin dan kasir mengelola di tab Reservasi (konfirmasi, sudah duduk, tidak datang, batal). Konfirmasi otomatis bisa dinyalakan.
- **Cadangan ke penyimpanan luar.** Pengaturan > Cadangan ke penyimpanan luar (khusus Admin). Tujuan: WebDAV (Nextcloud, Synology), S3 (AWS, Cloudflare R2, Backblaze, MinIO), atau webhook (Apps Script, Zapier, Make, n8n untuk diteruskan ke Google Drive atau email). Setiap hari setelah jam yang dipilih dikirim cadangan dan CSV penjualan kemarin. Kunci dan kata sandi disimpan di server, tidak pernah dikembalikan lewat API, dan tidak ikut dalam berkas cadangan yang diunggah atau diunduh; setelah memulihkan ke server baru, isi ulang. Hanya alamat https (atau localhost untuk uji) dan bukan jaringan internal. Email langsung lewat SMTP tidak tersedia; pakai webhook bila perlu email.
- **Mode offline kasir.** Saat internet putus, tab Pesan manual tetap bisa mencatat pesanan tunai (menu terakhir disimpan di perangkat). Pesanan menunggu di perangkat dan dikirim otomatis saat online, sekali saja berkat `clientId`. Jam transaksi memakai jam kasir (maks. 48 jam), stok yang sudah habis tidak menolak pesanan yang sudah dilayani, dan selisih harga atau uang kurang dicatat di log aktivitas. QRIS dan kode promo butuh koneksi. Tampilan admin disimpan di cache sehingga halaman bisa dimuat ulang offline (sesi masuk tetap diperlukan; data tidak disimpan di cache). Pesanan yang ditolak server tetap terlihat di daftar dengan tombol Coba lagi atau Buang.
- **Dua bahasa.** Tombol ID/EN di header halaman pelanggan, bayar, dan reservasi. Teks sumber tetap bahasa Indonesia; `public/js/i18n.js` menerjemahkan teks yang tampil, termasuk yang dibuat skrip. Teks yang belum ada di kamus tetap bahasa Indonesia. Nama menu dan isi dari restoran tidak diterjemahkan. Panel admin tetap bahasa Indonesia.

## Laporan, CSV, dan tiket dapur

- Tab **Laporan**: pendapatan, jumlah pesanan, rata-rata, grafik harian, perbandingan cabang, dan menu terlaris
  untuk rentang tanggal dan cabang yang dipilih. Penjualan dihitung sejak kasir mengonfirmasi pembayaran.
- **Ekspor CSV**: satu baris per pesanan, atau satu baris per menu. Berkas memakai UTF-8 dengan BOM
  (langsung terbaca di Excel), dan teks yang diawali `=`, `+`, `-`, `@` dinetralkan agar tidak dijalankan sebagai rumus.
- **Cetak tiket dapur**: tombol pada pesanan yang sudah dibayar. Tiket berlebar 80 mm dengan nomor meja,
  item, pilihan, dan catatan berhuruf besar. Pilih printer struk di dialog cetak browser.

## Pasang di layar utama (PWA)

Situs punya manifest, ikon, dan service worker. Di Android/Chrome tombol **Pasang di layar utama** muncul di
bagian bawah halaman; di iPhone/iPad tombol yang sama menampilkan petunjuk Tambah ke Layar Utama.
Yang disimpan hanya tampilan (halaman, CSS, JS, foto menu). Data pesanan dan halaman admin tidak pernah di-cache,
dan saat offline pelanggan melihat halaman "Koneksi terputus". Pemasangan butuh HTTPS (kecuali localhost).
Versi cache otomatis berganti setiap file di `public/` berubah.

## Penyimpanan dan cadangan

- Data (pengaturan, menu, cabang, pesanan, foto) disimpan di **SQLite** (`data/senja.sqlite`) memakai modul
  bawaan Node (`node:sqlite`, Node 22.5 atau lebih baru), jadi tidak ada dependensi tambahan. Di Node lama
  otomatis dipakai file JSON seperti sebelumnya. Paksa dengan `DB_ENGINE=json` atau `DB_ENGINE=sqlite`.
- **Pindahan otomatis:** bila ada `db.json` dari versi lama, isinya dipindahkan ke SQLite saat server pertama
  menyala. File lama diganti namanya menjadi `db.json.migrated` (tidak dihapus).
- **Cadangan otomatis:** sekali sehari (dan diperbarui bila data berubah) disimpan di `data/backups/`,
  14 salinan terakhir. Matikan dengan `AUTO_BACKUP=0`.
- **Admin > Pengaturan > Cadangan data:** unduh cadangan lengkap (satu berkas JSON, termasuk foto), pulihkan dari
  berkas atau dari salinan otomatis. Sebelum memulihkan, salinan data saat itu disimpan otomatis
  (`pra-pulihkan-*`). Berkas dicek dulu, dan data tidak disentuh bila berkas tidak valid.
  Kata sandi admin tidak ikut cadangan.
- Di hosting dengan disk sementara, data bisa hilang saat deploy ulang dan salinan otomatis tidak berguna.
  Admin menampilkan peringatan di panel itu. Unduh cadangan secara berkala, atau pakai volume persisten (`DATA_DIR`).

## Layar dapur

Buka `/admin/dapur.html` di tablet dapur. Atur **PIN dapur** (4 – 8 angka) di Admin > Pengaturan > Layar dapur.
Papan menampilkan pesanan yang sudah dibayar dalam tiga jalur (Baru masuk, Disiapkan, Siap diantar), lengkap dengan nomor
meja, pilihan, catatan, dan umur pesanan (kuning setelah 10 menit, merah setelah 20). Pesanan baru muncul otomatis dengan
bunyi (ketuk layar sekali agar bunyi aktif), layar tidak mati selama papan terbuka, dan ada filter cabang.
Token PIN hanya berlaku untuk papan dapur: tidak bisa membatalkan pesanan, mengubah menu, atau membuka laporan dan
pengaturan. Mengganti PIN membuat semua tablet harus masuk lagi. Admin yang sedang masuk juga bisa membuka papan ini.

## Notifikasi pesanan siap (Web Push)

Di halaman status pesanan ada tombol **Kabari saya saat pesanan siap**. Bila diizinkan, ponsel pelanggan menerima
notifikasi saat pembayaran diterima, pesanan siap diantar (nomor meja ikut disebut), atau pesanan dibatalkan, termasuk
ketika browser sudah ditutup. Bila halaman pesanan sedang terbuka dan terlihat, notifikasi dilewati karena halamannya
sudah berubah sendiri.

- **Tanpa dependensi.** Server mengirim "ping" kosong yang ditandatangani VAPID (ES256, `crypto` bawaan Node);
  service worker lalu mengambil teksnya dari `/api/push/inbox`. Tidak ada payload terenkripsi.
- **Kunci VAPID** dibuat sekali di `data/vapid.json` (tidak masuk cadangan). Di hosting dengan disk sementara, kunci
  baru dibuat tiap restart dan langganan lama gugur. Agar tetap, isi `VAPID_PUBLIC_KEY` dan `VAPID_PRIVATE_KEY`
  (base64url) di environment. Isi `VAPID_SUBJECT` dengan `mailto:emailmu@domain.com` (Apple mewajibkan kontak yang valid).
- **Aman:** hanya endpoint layanan push resmi (Google, Mozilla, Apple, Microsoft) yang diterima, jadi server tidak bisa
  dipancing membuka alamat lain. Langganan hanya melekat pada satu pesanan dan dihapus setelah pesanan selesai.
- **Syarat:** HTTPS (atau localhost). Di iPhone/iPad, push hanya jalan bila situs sudah dipasang di layar utama (iOS 16.4+);
  halaman menampilkan petunjuknya. Browser tanpa dukungan push tidak melihat tombolnya.

## Tes otomatis

`npm test` menjalankan 122 tes (Node bawaan, tanpa dependensi): QRIS dinamis, harga dan validasi opsi menu, stok per cabang,
alur status, laporan dan CSV, SSE, penyimpanan (SQLite dan JSON, pindahan db.json, restart), cadangan dan pemulihan,
batas izin layar dapur, peran admin, kasir, gudang, dan koki (izin, cabang, pencabutan sesi, pesan manual, log aktivitas, pemantauan pengguna), stok per menu (menahan, mengembalikan, kedaluwarsa), notifikasi push (tanda tangan VAPID, penolakan endpoint asing, penghapusan langganan), serta kode promo, nomor antrean dan estimasi, panggilan pelayan, dan shift kasir, jadwal menu dan harga, tipe pesanan, reservasi, cadangan cloud (termasuk tanda tangan SigV4 terhadap contoh resmi AWS), antrean offline, dan kamus terjemahan. Tiap tes memakai server dan folder data sementara. Batas pesanan per menit bisa diatur
lewat `ORDER_RATE_PER_MIN` (bawaan 10 per IP).

## Foto menu

Di **Admin > Menu > Tambah/Ubah menu**, pilih foto. Browser mengecilkannya (maks. 900 px), lalu server
menyimpannya di database (tabel `media` di database) dan menyajikannya lewat `/api/media/<id>`.
Foto yang tidak dipakai lagi dihapus otomatis. Karena ikut folder `data/`, foto butuh penyimpanan permanen
yang sama dengan pesanan (lihat bagian hosting).

## Struktur

```
server.js            API, cabang, foto menu, QRIS statis, auth admin
lib/db.js            data di memori + penyimpanan lewat lib/store.js (SQLite, atau JSON di Node lama)
lib/store.js         mesin penyimpanan: data/senja.sqlite, atau db.json + media.json
lib/backup.js        cadangan otomatis harian ke data/backups/
lib/staff.js         akun staf (admin tambahan, kasir, gudang, koki)
test/                tes otomatis (npm test)
data/                senja.sqlite, backups/, dan gambar QRIS (dibuat otomatis, jangan dibagikan)
public/index.html    landing page + menu + panel pesanan (layout dashboard)
public/css/          site.css (dasar & halaman bayar), shell.css (layout dashboard)
public/bayar.html    halaman pembayaran QRIS + status pesanan
public/admin/        panel admin (pesanan, menu, cabang, QRIS)
```

## Sebelum online (produksi)

- Akun admin disimpan sebagai hash di `data/admin.json`; pastikan `.gitignore` tetap memuat `.env` dan `data/` sebelum push ke GitHub. Jika hosting punya Environment Variables, kamu boleh mengisi `ADMIN_USER` dan `ADMIN_PASSWORD` di sana.
- Jalankan di belakang HTTPS (Nginx/Caddy) dan gunakan proses manager (PM2/systemd).
- Cadangkan folder `data/`. Untuk trafik tinggi, pindahkan ke PostgreSQL/MySQL.
- Ingin pembayaran otomatis tanpa konfirmasi kasir? Perlu payment gateway (mis. Midtrans, Xendit)
  yang menghasilkan QRIS dinamis. Kode versi Midtrans ada di berkas zip versi sebelumnya.

## Keamanan akun admin

- **Jangan upload `.env` atau folder `data/` ke GitHub.** Keduanya sudah ada di `.gitignore`. Yang di-upload hanya `.env.example` (isinya kosong).
- Password tidak pernah disimpan polos: hanya hash scrypt + salt di `data/admin.json`.
- Akun pertama dibuat dengan kode setup sekali pakai yang hanya tampil di terminal server, jadi orang lain tidak bisa mengambil alih meski tahu alamat `/admin/`.
- Ganti password kapan saja di Admin > Pengaturan > Akun admin. Sesi lama otomatis berakhir.
- Lupa password? Hentikan server, hapus `data/admin.json`, jalankan lagi, lalu buat akun baru dengan kode setup yang baru.
- Di hosting yang disk-nya sementara (data hilang saat deploy ulang), pakai Environment Variables `ADMIN_USER` / `ADMIN_PASSWORD` di dashboard hosting.

## Hosting: pilih yang punya disk permanen

Aplikasi ini menyimpan data (pesanan, menu, gambar QRIS, akun admin) sebagai file di folder `data/`.

- **Cocok:** VPS, Railway/Render/Fly.io dengan *persistent volume*, atau komputer sendiri. Atur lokasi volume lewat environment variable `DATA_DIR` (misalnya `/data`).
- **Kurang cocok:** hosting serverless (Vercel, Netlify Functions, dsb.). File system-nya read-only atau sementara, jadi pesanan dan menu bisa hilang kapan saja. Server tidak lagi crash di sana, tetapi data tidak permanen dan akan ada peringatan di log.

## Tidak bisa masuk admin / "sesi habis" terus

- Di hosting serverless server berjalan di beberapa instance dan disknya sementara. Pakai mode **Environment Variables**: isi `ADMIN_USER` dan `ADMIN_PASSWORD` (dan sebaiknya `SESSION_SECRET` acak yang panjang) di dashboard hosting, lalu deploy ulang. Dengan begitu semua instance memakai akun dan kunci sesi yang sama.
- Jangan memakai form "Buat akun admin" (kode setup) di hosting seperti itu: akun yang dibuat hanya hidup di satu instance dan hilang saat restart.
- Setelah mengubah variabel, hapus data situs lama di browser (atau buka jendela penyamaran) lalu masuk lagi.
