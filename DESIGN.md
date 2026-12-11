# Arah desain Warung Senja

Catatan ini mengikuti aturan anti-slop (R-37: arah desain tertulis, R-31: satu alasan per keputusan).
Aturan dibaca dari repo anti-slop dan diterapkan manual, bukan lewat perintah `/plugin`.

## Design Read
Warung makan senja hari yang dipesan dari kursi sendiri. Tenang, hangat, seperti menu cetak di atas meja.
Fokus tiap layar satu hal: menu (halaman pesan), kode QRIS dan status (halaman bayar), antrean (dapur).

## Dial
- ENERGY 2: tenang, ada satu momen ramai saat pesanan dikonfirmasi (confetti).
- RHYTHM 2: daftar menu rapat, bagian info longgar.
- MOTION 1: gerak hanya menjawab tindakan (tambah ke pesanan, buka dialog, status berubah). `prefers-reduced-motion` dihormati.

## Warna (3 inti + 1 aksen)
- Cream `#eee8df`: latar. Alasan: kertas menu, bukan putih layar.
- Deep Ocean `#2c365a` / `#1b2342`: teks, tombol, garis tebal. Alasan: tinta, kontras tinggi.
- Beige `#c4bcb0`: garis, panel tenang. Alasan: pemisah tanpa bayangan.
- Aksen: hanya status (siap, terlambat, habis), tidak untuk dekorasi.

## Tipografi
Cormorant Garamond untuk judul dan harga, DM Sans untuk isi. Alasan: kontras karakter antara "cetakan" dan "antarmuka".
Tanpa label huruf kapital berjarak di atas judul.

## Bentuk
- Skala radius tetap: 3 / 6 / 12 px, `pill` hanya untuk chip status. Alasan: konsisten (R-11).
- Satu motif khas: foto menu berbentuk lengkung atas (jendela warung). Alasan: identitas yang bisa diingat (R-20).
- Garis tebal 2-3px Deep Ocean sebagai struktur, bukan bayangan lembut. Tanpa glassmorphism, tanpa gradien dekoratif, tanpa glow.

## Isi
- Tidak ada angka, ulasan, atau klaim karangan. Semua dari data admin.
- Tidak ada em dash di teks tampilan. Nilai kosong ditulis jelas ("Belum diisi").
- Foto menu belum ada: tampil huruf awal nama menu dengan keterangan "Foto belum diunggah", bukan emoji.
- Bagian "Cara pesan" tiga langkah dihapus karena pola template. Info bayar dipindah ke baris "Pembayaran" di bagian info.
- Tombol menyebut aksinya: "Saya sudah bayar", "Pasang di layar utama", "Cari di peta".
