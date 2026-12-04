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

## Alur pembayaran (QRIS statis)

1. Pelanggan memilih cabang (atau membuka QR/tautan cabang) dan menu, lalu pesanan dibuat dengan status **Menunggu bayar**.
2. Halaman bayar menampilkan gambar QRIS restoran dan nominal. Pelanggan memindai QRIS,
   mengetik nominal yang tepat (ada tombol **Salin nominal**), lalu menekan **Saya sudah bayar**.
3. Di admin, pesanan muncul di tab **Perlu konfirmasi** dengan bunyi notifikasi.
   Kasir mengecek mutasi / notifikasi dari bank atau e-wallet, lalu menekan **Konfirmasi pembayaran**.
4. Pesanan berubah menjadi **Sudah dibayar**, halaman pelanggan ikut berubah, dan dapur memprosesnya:
   Disiapkan, Siap diantar, Selesai.

Catatan:
- **Sistem tidak bisa memeriksa uang masuk sendiri.** Konfirmasi dilakukan manusia, jadi selalu cocokkan
  nominal dan waktunya dengan mutasi sebelum menekan konfirmasi.
- Pelanggan harus mengetik nominal sendiri pada QRIS statis. Jika salah nominal, kasir bisa membatalkan
  pesanan dan mengembalikan uang secara manual.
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

## Foto menu

Di **Admin > Menu > Tambah/Ubah menu**, pilih foto. Browser mengecilkannya (maks. 900 px), lalu server
menyimpannya di database (`data/media.json`) dan menyajikannya lewat `/api/media/<id>`.
Foto yang tidak dipakai lagi dihapus otomatis. Karena ikut folder `data/`, foto butuh penyimpanan permanen
yang sama dengan pesanan (lihat bagian hosting).

## Struktur

```
server.js            API, cabang, foto menu, QRIS statis, auth admin
lib/db.js            penyimpanan JSON (data/db.json), mudah diganti ke database SQL
data/                db.json, media.json (foto menu), dan gambar QRIS (dibuat otomatis, jangan dibagikan)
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
