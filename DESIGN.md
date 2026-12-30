# Arah desain saat ini: Gelap premium, tata letak bento

Dipilih dari tiga alternatif (A kartu aplikatif, B editorial minimalis, C gelap bento).

- Warna: latar #12151c, permukaan #1d2230 dan #262c3d, teks #f1eee8, teks sekunder #a9b0bf, aksen amber #f2b84b (teks di atas amber #1b1405).
- Font: Outfit untuk semua halaman (400 sampai 700).
- Bentuk (penghalusan profesional): sudut 10 untuk tombol dan gambar, 14 untuk kartu, 16 untuk panel dan dialog. Tanpa kartu menu unggulan dan tanpa sorotan dekoratif (garis atas amber, cincin pada menu terpilih, angka beraksen amber, kartu statistik amber). Amber hanya untuk tombol aksi dan penanda status; pilihan aktif (kategori, tab, navigasi) memakai warna netral yang dibalik.
- Tipografi: judul bobot 600 sampai 650 dengan tracking rapat sedikit, hero lebih kecil (maks 3rem), angka harga dan total memakai angka sejajar (`tabular-nums`).
- Sisa gaya lama dibuang: tepi 3px, tombol timbul, garis putus-putus. Fokus keyboard seragam (outline amber 2px), satu bayangan (`--shadow-1`).
- Halaman status pesanan: isi utama (status, antrean, estimasi) di kiri, rincian di kanan, semuanya kartu; di ponsel berurutan.
- Admin: judul panel 1.2rem, kartu statistik seragam (hanya `stat.hot` yang amber), status meja memakai garis atas berwarna (kuning belum bayar, biru dimasak, hijau siap, merah memanggil).
- Berkas: `public/css/bento.css` (pelanggan), `public/admin/bento.css` (admin, kasir, gudang), `public/admin/dapur-bento.css` (koki). Semuanya dimuat paling akhir dan menimpa token warna lama, jadi tema lama bisa dikembalikan dengan melepas tautannya.
- Mode terang: otomatis mengikuti pengaturan perangkat, atau dipilih lewat tombol tema (disimpan di peramban, `js/theme.js`). Latar #f4f5f8, permukaan putih, teks #161a24, aksen teks amber tua #8a5a00. Layar dapur tetap gelap.
- Aturan yang tetap berlaku: tanpa emoji sebagai ikon, tanpa tanda pisah em dash, area ketuk 44px, kode QR tetap di atas latar putih.

---- Catatan desain sebelumnya (krem dan biru laut) ----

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

### Hiasan latar
Pola garis makanan yang sangat halus (CSS, `body::before`) dan partikel titik yang melayang pelan (`public/js/bg.js`, canvas). Berhenti saat tab tersembunyi, statis bila pengguna memilih gerak dikurangi, dan tidak ada di layar dapur.
