/* Bahasa Indonesia / English untuk halaman pelanggan.
   Teks sumber tetap bahasa Indonesia; kamus di bawah menerjemahkan teks yang tampil (juga yang dibuat skrip) saat bahasa Inggris dipilih.
   Teks yang tidak ada di kamus tetap tampil dalam bahasa Indonesia, jadi tidak pernah kosong. Nama menu dan isi dari restoran tidak diterjemahkan. */
(function () {
  'use strict';
  var KEY = 'ws_lang';
  var lang = 'id';
  try { lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'id'; } catch (e) { /* abaikan */ }

  var EX = {
    // Navigasi dan header
    'Menu': 'Menu', 'Info restoran': 'Restaurant info', 'Pesanan saya': 'My order', 'Reservasi': 'Reservations', 'Pesanan': 'Order',
    'Panggil pelayan': 'Call a waiter', 'Pilih cabang': 'Choose branch', 'Navigasi utama': 'Main navigation', 'Kembali ke menu': 'Back to menu',
    'Restoran sedang tutup. Pemesanan dibuka kembali saat jam buka.': 'The restaurant is closed. Ordering reopens during opening hours.',
    'Selamat datang': 'Welcome', 'Duduk dulu. Pesanan kami antar ke meja.': 'Take a seat. We bring your order to the table.',
    'Pilih menu dari ponselmu, bayar dengan QRIS, lalu tunggu di tempat.': 'Pick from the menu on your phone, pay with QRIS, and wait at your table.',
    'Buka': 'Open', 'Tutup': 'Closed', 'Jam buka belum diisi': 'Opening hours not set', 'Cabang toko': 'Branches', 'Cabangmu': 'Your branch', 'Ganti cabang': 'Change branch',
    'Alamat belum diisi': 'Address not set', 'Belum memilih cabang': 'No branch chosen', 'Pilih cabang supaya pesananmu sampai ke tempat yang tepat.': 'Choose a branch so your order reaches the right place.',
    'Cari menu': 'Search menu', 'Urutkan menu': 'Sort menu', 'Urutkan': 'Sort', 'Termurah': 'Cheapest', 'Termahal': 'Most expensive', 'Nama A–Z': 'Name A–Z', 'Tampilan menu': 'Menu view',
    'Semua menu': 'All menu', 'Semua': 'All', 'Favorit': 'Favorites', 'Makanan': 'Food', 'Minuman': 'Drinks', 'Snack': 'Snacks',
    'Datang ke warung': 'Visit us', 'Pesan dari tempat dudukmu, kami antar sampai meja.': 'Order from your seat, we bring it to your table.', 'Cari di peta': 'Find on map',
    'Alamat': 'Address', 'Belum diisi': 'Not set', 'Jam buka': 'Opening hours', 'Cabang': 'Branch', 'Belum dipilih': 'Not chosen', 'Pembayaran': 'Payment',
    'Bayar dengan QRIS dari e-wallet atau m-banking apa pun. Dapur mulai memasak setelah kasir mengonfirmasi pembayaran.': 'Pay with QRIS from any e-wallet or mobile banking app. The kitchen starts cooking once the cashier confirms payment.',
    'Pasang di layar utama': 'Add to home screen', 'Tutup pesanan': 'Close order',
    // Keranjang dan checkout
    'Nama pemesan': 'Your name', 'Contoh: Budi': 'e.g. Budi', 'Cara menerima pesanan': 'How to receive your order', 'Makan di tempat': 'Dine in', 'Ambil sendiri': 'Pickup', 'Diantar': 'Delivery',
    'No. HP (opsional)': 'Phone (optional)', 'No. HP (wajib, untuk kurir)': 'Phone (required, for the courier)', 'No. meja': 'Table no.', 'Alamat antar': 'Delivery address', 'Jalan, nomor, patokan': 'Street, number, landmark',
    'Kode promo (opsional)': 'Promo code (optional)', 'Masukkan kode': 'Enter code', 'Pakai': 'Apply', 'Lepas': 'Remove', 'Ringkasan pembayaran': 'Payment summary', 'Subtotal': 'Subtotal', 'Diskon': 'Discount',
    'Ongkos kirim': 'Delivery fee', 'Pajak': 'Tax', 'Total pembayaran': 'Total', 'Bayar dengan QRIS': 'Pay with QRIS',
    'Kode QRIS tampil di halaman berikutnya. Bisa dibayar dengan e-wallet atau m-banking apa pun.': 'The QRIS code appears on the next page. Pay with any e-wallet or mobile banking app.',
    'Pesananmu akan dikirim ke cabang yang kamu pilih.': 'Your order will be sent to the branch you chose.', 'Pesan sekarang': 'Order now',
    'Pesananmu dikirim ke cabang yang kamu pilih. Kamu juga bisa membuka tautan atau QR yang tersedia di mejamu.': 'Your order goes to the branch you choose. You can also open the link or QR code at your table.',
    'Pilih menu': 'Choose items', 'Kurangi jumlah': 'Decrease quantity', 'Tambah jumlah': 'Increase quantity', 'Tambah': 'Add', 'Batal': 'Cancel', 'Pilih': 'Select', 'Hapus': 'Delete',
    'Panggil staf': 'Call staff', 'Duduk di meja? Tekan tombol, staf datang ke mejamu.': 'At a table? Press a button and staff will come over.',
    'Di iPhone atau iPad, buka halaman ini di Safari lalu:': 'On iPhone or iPad, open this page in Safari, then:', 'Ketuk tombol': 'Tap the', 'Bagikan': 'Share', 'di bilah Safari.': 'button in the Safari bar.',
    'Tambah ke Layar Utama': 'Add to Home Screen', 'Ketuk': 'Tap', 'Mengerti': 'Got it', 'item di pesanan': 'items in order',
    'Makan di tempat tidak tersedia.': 'Dine in is not available.',
    // Kartu menu
    'Habis': 'Sold out', 'Habis hari ini': 'Sold out today', 'Belum tersedia': 'Not available yet', 'Favorit ': 'Favorite',
    'Pilih minimal satu': 'Choose at least one', 'Boleh lebih dari satu': 'You can choose more than one', 'Pilih satu': 'Choose one', 'Opsional': 'Optional',
    'Catatan, mis. tanpa bawang': 'Note, e.g. no onions', 'Menu tidak ditemukan': 'No menu found', 'Hapus pencarian': 'Clear search', 'Belum ada favorit': 'No favorites yet',
    'Tekan tombol hati pada menu yang kamu suka, nanti muncul di sini.': 'Tap the heart on items you like and they will show up here.', 'Lihat semua menu': 'See all menu',
    'Menu belum tersedia': 'Menu not available yet', 'Pemilik restoran belum menambahkan menu di kategori ini.': 'The restaurant has not added items in this category yet.',
    'Meja ini belum memesan': 'Nothing ordered yet', 'Pilih menu, lalu pesananmu muncul di sini lengkap dengan total bayar.': 'Pick items and your order appears here with the total.',
    // Pesan toast dan galat
    'Terjadi kesalahan. Coba lagi.': 'Something went wrong. Please try again.', 'Terjadi kesalahan.': 'Something went wrong.',
    'Pembayaran QRIS belum diatur oleh restoran.': 'The restaurant has not set up QRIS payment yet.', 'Pembayaran QRIS belum diatur oleh restoran, jadi pesanan belum bisa dibuat.': 'QRIS payment is not set up yet, so orders cannot be placed.',
    'Pesanan masih kosong.': 'Your order is empty.', 'Pilih cabang dulu sebelum memesan.': 'Choose a branch before ordering.', 'Pilih cabang dulu.': 'Choose a branch first.', 'Isi nama pemesan dulu.': 'Enter your name first.',
    'Nomor HP wajib diisi untuk pesan antar.': 'A phone number is required for delivery.', 'Isi alamat antar yang lengkap.': 'Enter a complete delivery address.', 'Masukkan kodenya dulu.': 'Enter the code first.',
    'Pilih cabang dulu sebelum memakai kode.': 'Choose a branch before using a code.', 'Belum ada pesanan sebelumnya di perangkat ini.': 'No previous order on this device.', 'Menu dari pesanan terakhir sedang habis semua.': 'Everything from your last order is sold out right now.',
    'Ambil di kasir saat pesananmu siap. Kami beri tahu lewat halaman status.': 'Collect at the counter when your order is ready. We will tell you on the status page.',
    'Menu gagal dimuat': 'Menu failed to load', 'Periksa koneksi internetmu, lalu muat ulang halaman.': 'Check your internet connection and reload the page.', 'Muat ulang': 'Reload',
    'Ambil sendiri belum dibuka oleh restoran.': 'Pickup is not open yet.', 'Pesan antar belum dibuka oleh restoran.': 'Delivery is not open yet.',
    'Nama pemesan wajib diisi.': 'Your name is required.', 'Nomor HP tidak valid.': 'The phone number is not valid.', 'Total pesanan terlalu kecil.': 'The order total is too small.', 'Data pesanan tidak valid.': 'The order data is not valid.', 'Pesanan kosong.': 'Your order is empty.',
    'Isi nomor mejamu dulu supaya kami tahu ke mana datang.': 'Enter your table number so we know where to go.', 'Sudah kami teruskan ke staf. Mohon tunggu sebentar.': 'Passed on to staff. Please wait a moment.',
    // Panggilan
    'Untuk memesan tambahan atau bertanya': 'To order more or ask a question', 'Minta tagihan': 'Ask for the bill', 'Kasir datang ke mejamu': 'The cashier comes to your table', 'Butuh bantuan': 'Need help', 'Ada yang kurang atau keliru': 'Something is missing or wrong',
    'Nomor meja': 'Table number', 'Contoh: 12': 'e.g. 12', 'sudah dipanggil': 'already called',
    // Halaman bayar
    'Memuat pesanan…': 'Loading order…', 'Memuat…': 'Loading…', 'Status pesanan': 'Order status', 'Dibayar': 'Paid', 'Disiapkan': 'Preparing', 'Siap diantar': 'Ready', 'Selesai': 'Done',
    'Menunggu pembayaran': 'Awaiting payment', 'Sudah dibayar': 'Paid', 'Sedang disiapkan': 'Being prepared', 'Dibatalkan': 'Cancelled', 'Kedaluwarsa': 'Expired',
    'Menunggu konfirmasi kasir': 'Waiting for cashier confirmation', 'Sedang dimasak di dapur.': 'Cooking in the kitchen now.', 'Pesananmu yang berikutnya dimasak.': 'Your order is next to be cooked.',
    'Pembayaran diterima': 'Payment received', 'Pesananmu sudah masuk ke dapur. Kami segera menyiapkannya.': 'Your order is in the kitchen. We will start on it shortly.',
    'Pesananmu sedang disiapkan': 'Your order is being prepared', 'Dapur sedang memasak. Tunggu di tempat dudukmu.': 'The kitchen is cooking. Please wait at your seat.',
    'Pesananmu siap diantar': 'Your order is ready', 'Pelayan segera membawa pesanan ke mejamu.': 'A waiter will bring it to your table shortly.', 'Pesanan selesai': 'Order complete', 'Terima kasih sudah makan di sini. Sampai jumpa lagi.': 'Thank you for dining with us. See you again.',
    'Waktu pembayaran habis': 'Payment time expired', 'Pesanan dibatalkan': 'Order cancelled', 'Pembayaran tidak diterima sebelum batas waktu.': 'Payment was not received before the deadline.', 'Pesanan ini dibatalkan dan tidak akan diproses.': 'This order was cancelled and will not be processed.',
    'Gambar QRIS tidak dapat dimuat. Minta bantuan kasir.': 'The QRIS image could not be loaded. Ask the cashier for help.', 'Masukkan nominal tepat seperti di atas.': 'Enter the exact amount shown above.',
    'Kembali ke QR dengan nominal otomatis': 'Back to QR with automatic amount', 'QR tidak terbaca? Pakai QRIS biasa': 'QR not scanning? Use the standard QRIS',
    'Nominal sudah terisi otomatis di QR ini. Periksa lagi jumlahnya di layar e-wallet.': 'The amount is filled in automatically. Double-check it on your e-wallet screen.',
    'Terima kasih. Kasir akan memeriksa pembayaranmu.': 'Thank you. The cashier will check your payment.', 'Notifikasi aktif. Kami kabari saat pesananmu siap.': 'Notifications on. We will tell you when your order is ready.',
    'Notifikasi belum bisa diaktifkan. Coba lagi.': 'Notifications could not be turned on. Try again.', 'Notifikasi dimatikan.': 'Notifications turned off.', 'Pembayaran dikonfirmasi. Terima kasih!': 'Payment confirmed. Thank you!',
    'Saya sudah bayar': 'I have paid', 'Salin nominal': 'Copy amount', 'Pesan lagi': 'Order again', 'Kirim struk lewat WhatsApp': 'Send receipt via WhatsApp', 'Aktifkan notifikasi': 'Turn on notifications', 'Matikan notifikasi': 'Turn off notifications',
    'Terima kasih sudah makan di sini.': 'Thank you for dining with us.',
    // Halaman bayar (lanjutan)
    'Selesaikan dalam': 'Complete within', ', lalu tekan tombol': ', then tap', 'Buka e-wallet atau m-banking, pilih': 'Open your e-wallet or mobile banking app and choose',
    'Arahkan ke kode di atas, lalu ketik nominal': 'Point it at the code above, then type the amount', 'Arahkan ke kode di atas. Nominal': 'Point it at the code above. The amount', 'terisi sendiri.': 'is filled in automatically.',
    'Setelah berhasil, tekan': 'Once it succeeds, tap', 'Tunjukkan kode': 'Show code', 'jika pelayan menanyakan pesananmu.': 'if the waiter asks about your order.',
    'Nomor antrean': 'Queue number', 'Estimasi': 'Estimate', 'menit': 'min', 'Menunggu kasir memeriksa': 'Waiting for the cashier to check',
    'Kasir sedang memeriksa pembayaranmu. Halaman ini berubah sendiri setelah pembayaran dikonfirmasi.': 'The cashier is checking your payment. This page updates by itself once payment is confirmed.',
    'Membayar dari ponsel yang sama? Simpan gambar QRIS, lalu pilih dari galeri di menu Scan QR e-wallet-mu.': 'Paying from this same phone? Save the QRIS image, then pick it from your gallery in your e-wallet\'s Scan QR menu.',
    'Pesan lagi yang sama': 'Order the same again', 'Butuh sesuatu?': 'Need something?', 'Tekan tombol, staf datang ke mejamu.': 'Tap a button and staff will come to your table.',
    'Tidak perlu menunggu sambil menatap layar.': 'No need to keep staring at the screen.', 'Kabari saya saat pesanan siap': 'Notify me when my order is ready',
    'Notifikasi diblokir di browser ini. Izinkan lewat pengaturan situs jika ingin dikabari saat pesanan siap.': 'Notifications are blocked in this browser. Allow them in site settings if you want to be told when your order is ready.',
    'Ingin dikabari saat pesananmu siap? Di iPhone, pasang dulu di layar utama (Bagikan, lalu Tambah ke Layar Utama), lalu buka dari sana.': 'Want to be notified when your order is ready? On iPhone, first add this to your home screen (Share, then Add to Home Screen), then open it from there.',
    'Rincian pesanan': 'Order details', 'Pesanan tidak ditemukan': 'Order not found', 'Tautan ini tidak memuat kode pesanan.': 'This link has no order code.', 'Ke beranda': 'Home',
    'Pembayaran tidak diterima sebelum batas waktu. Jika kamu sudah membayar, tunjukkan bukti bayar dan kode': 'Payment was not received before the deadline. If you have already paid, show your proof of payment and the code',
    'Pesanan ini dibatalkan dan tidak akan diproses. Jika kamu sudah membayar, tunjukkan bukti bayar dan kode': 'This order was cancelled and will not be processed. If you have already paid, show your proof of payment and the code',
    'ke kasir. Jika belum, buat pesanan baru dari menu.': 'to the cashier. If not, place a new order from the menu.', 'Kirim struk ke WhatsApp': 'Send receipt to WhatsApp', 'Simpan gambar QRIS': 'Save QRIS image',
    'Total': 'Total', 'Tunai': 'Cash', 'Buka e-wallet atau m-banking, pilih Scan QR.': 'Open your e-wallet or mobile banking app and choose Scan QR.',
    // Reservasi
    'Reservasi meja': 'Table reservation', 'Tanggal': 'Date', 'Jumlah orang': 'Number of people', 'Jam': 'Time', 'Nama': 'Name', 'No. HP': 'Phone', 'Catatan (opsional)': 'Note (optional)', 'Mis. ulang tahun, kursi bayi': 'e.g. birthday, baby chair',
    'Reservasi sekarang': 'Reserve now', 'Kode reservasi': 'Reservation code', 'Atas nama': 'Name', 'Jumlah': 'Party size', 'Batalkan reservasi': 'Cancel reservation', 'Buat reservasi baru': 'New reservation', 'Lihat menu': 'See menu',
    'Menunggu konfirmasi': 'Awaiting confirmation', 'Dikonfirmasi': 'Confirmed', 'Sudah duduk': 'Seated', 'Tidak datang': 'No-show', 'Dibatalkan.': 'Cancelled.',
    'Reservasi belum dibuka': 'Reservations are not open', 'Untuk saat ini kamu bisa langsung datang dan memesan dari meja.': 'For now you can just walk in and order from your table.',
    'Tidak ada jam untuk tanggal ini.': 'No times available for this date.', 'Pilih jamnya dulu.': 'Choose a time first.', 'Tidak bisa dimuat': 'Could not load',
    'Periksa koneksi internetmu, lalu muat ulang.': 'Check your internet connection and reload.',
    'Kami akan mengonfirmasi lewat WhatsApp atau telepon. Halaman ini diperbarui otomatis.': 'We will confirm by WhatsApp or phone. This page updates automatically.',
    'Mejamu sudah dicadangkan. Datang sebelum jam yang dipilih; meja ditahan 15 menit.': 'Your table is reserved. Arrive by the chosen time; we hold it for 15 minutes.',
    'Selamat menikmati.': 'Enjoy your meal.', 'Kamu tidak datang sampai batas waktu, jadi mejanya kami lepas.': 'You did not arrive in time, so the table was released.', 'Reservasi ini dibatalkan.': 'This reservation was cancelled.',
    'Batalkan reservasi ini?': 'Cancel this reservation?', 'Reservasi langsung dikonfirmasi.': 'Reservations are confirmed instantly.', 'Restoran akan mengonfirmasi lewat HP.': 'The restaurant will confirm by phone.',
    'Reservasi belum dibuka.': 'Reservations are not open yet.', 'Jam itu sudah penuh. Pilih jam lain.': 'That time is full. Choose another.', 'Jam itu tidak tersedia untuk reservasi.': 'That time is not available for reservations.',
    'Isi nomor HP yang valid supaya kami bisa mengonfirmasi.': 'Enter a valid phone number so we can confirm.', 'Nama wajib diisi.': 'Name is required.', 'Tanggal tidak valid.': 'The date is not valid.', 'Pilih jamnya.': 'Choose a time.',
    'Mode gelap': 'Dark mode', 'Mode terang': 'Light mode', 'Ganti ke mode gelap': 'Switch to dark mode', 'Ganti ke mode terang': 'Switch to light mode',
    // Lain
    'Pengaturan bahasa': 'Language'
  };

  // Pola untuk teks yang memuat angka atau nama. $1, $2 diisi dari tangkapan.
  var RX = [
    [/^Sisa (\d+)$/, 'Only $1 left'], [/^Stok (.+) tinggal (\d+) porsi\.$/, 'Only $2 of $1 left.'], [/^Stok (.+) tinggal (\d+) porsi dan semuanya sudah ada di pesananmu\.$/, 'Only $2 of $1 left and all are already in your order.'],
    [/^(.+) sudah habis\.$/, '$1 is sold out.'], [/^(.+) masuk ke pesanan\.$/, '$1 added to your order.'], [/^Tambah · (.+)$/, 'Add · $1'], [/^Pilih (.+) dulu\.$/, 'Choose $1 first.'],
    [/^Pesan sekarang · (.+)$/, 'Order now · $1'], [/^Pajak (.+)%$/, 'Tax $1%'], [/^Diskon (.+)$/, 'Discount $1'], [/^Kode (.+) dipakai: hemat (.+)\.$/, 'Code $1 applied: you save $2.'],
    [/^Kurangi (.+)$/, 'Decrease $1'], [/^Tambah (.+)$/, 'Add $1'], [/^Catatan untuk (.+)$/, 'Note for $1'], [/^Cabang dipilih: (.+)\.$/, 'Branch chosen: $1.'], [/^Cabang: (.+)\.$/, 'Branch: $1.'],
    [/^(.+) sedang tutup\. Pilih cabang lain atau coba lagi nanti\.$/, '$1 is closed. Choose another branch or try later.'], [/^(.+) sedang tutup\.$/, '$1 is closed.'],
    [/^Membuat pesanan untuk (.+)…$/, 'Placing your order for $1…'], [/^Tidak ada hasil untuk “(.+)”\. Coba kata lain\.$/, 'No results for “$1”. Try another word.'],
    [/^(\d+) menu masuk ke pesanan(.*)$/, '$1 items added to your order$2'], [/^(\d+) menu$/, '$1 items'], [/^(\d+) item$/, '$1 items'],
    [/^Ongkos kirim (Rp[\d.]+?)(?:, gratis untuk belanja mulai (Rp[\d.]+))?\.(?: (.*))?$/, function (m) { return 'Delivery fee ' + m[1] + (m[2] ? ', free for orders from ' + m[2] : '') + '.' + (m[3] ? ' ' + sentences(m[3]) : ''); }],
    [/^Pilih waktu, lalu isi nama dan nomor HP\. (.+?) Meja ditahan 15 menit dari jam yang dipilih\.$/, function (m) { return 'Choose a time, then enter your name and phone. ' + tr(m[1]) + ' We hold the table for 15 minutes from the chosen time.'; }],
    [/^Minimal pesanan (.+)\.$/, 'Minimum order $1.'], [/^Kode (.+)$/, 'Code $1'], [/^· antrean$/, '· queue'], [/^· atas nama (.+)$/, function (m) { return '· for ' + m[1].replace(/ · diantar$/, ' · delivery').replace(/ · ambil sendiri$/, ' · pickup').replace(/ · meja (.+)$/, ' · table $1'); }], [/^· meja (.+)$/, '· table $1'], [/^· diantar$/, '· delivery'], [/^· ambil sendiri$/, '· pickup'],
    [/^Alamat antar: (.+)$/, 'Delivery address: $1'], [/^(\d+) pesanan dibuat lebih dulu\.$/, function (m) { return m[1] === '1' ? '1 order was placed before yours.' : m[1] + ' orders were placed before yours.'; }], [/^Perkiraan siap: (.+)$/, 'Estimated ready: $1'], [/^Antrean (\d+)$/, 'Queue $1'],
    [/^Nominal (\d+) disalin\.$/, 'Amount $1 copied.'], [/^Ketik nominal (.+) secara manual\.$/, 'Type the amount $1 manually.'], [/^Kode QRIS (.+)$/, 'QRIS code $1'],
    [/^(\d+) orang$/, '$1 people'], [/^Semua jam penuh untuk (\d+) orang di tanggal ini\. Coba tanggal lain atau kurangi jumlah orang\.$/, 'Every time slot is full for $1 people on this date. Try another date or fewer people.'],
    [/^Reservasi harus dibuat minimal (\d+) menit sebelumnya\.$/, 'Reservations must be made at least $1 minutes ahead.'], [/^Jumlah orang 1 sampai (\d+)\..*$/, 'Party size is 1 to $1. For larger groups, contact the restaurant.'],
    [/^Pilih tanggal dari hari ini sampai (\d+) hari ke depan\.$/, 'Choose a date from today up to $1 days ahead.'],
    [/^Menu "(.+)" hanya tersedia (.+)\. Perbarui pesananmu\.$/, 'Menu "$1" is only available $2. Please update your order.'], [/^Menu "(.+)" sedang habis di (.+)\. Perbarui pesananmu\.$/, '"$1" is sold out at $2. Please update your order.'],
    [/^Stok "(.+)" tinggal (\d+) porsi di (.+)\. Kurangi jumlahnya\.$/, 'Only $2 of "$1" left at $3. Reduce the quantity.'],
    [/^Pesanan antar minimal (.+) \(sebelum pajak\)\. Tambah menu dulu\.$/, 'Delivery orders need at least $1 (before tax). Add more items.'],
    [/^Kode promo (.+)$/, 'Promo code $1']
  ];

  var DAYS = { Senin: 'Monday', Selasa: 'Tuesday', Rabu: 'Wednesday', Kamis: 'Thursday', Jumat: 'Friday', Sabtu: 'Saturday', Minggu: 'Sunday' };

  // Beberapa kalimat dalam satu teks: terjemahkan satu per satu.
  function sentences(t) { return t.split(/(?<=\.)\s+(?=[A-Z])/).map(function (x) { return tr(x); }).join(' '); }

  function tr(s) {
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s), core = m[2];
    if (!core) return s;
    var out = EX[core];
    if (out === undefined) {
      for (var i = 0; i < RX.length; i++) {
        var r = RX[i][0].exec(core);
        if (!r) continue;
        var to = RX[i][1];
        out = typeof to === 'function' ? to(r) : to.replace(/\$(\d)/g, function (_, n) { return r[n] === undefined ? '' : r[n]; });
        break;
      }
    }
    if (out === undefined) {
      // Jam buka: "Setiap hari, 10.00 – 22.00"
      var h = /^Setiap hari, (.+)$/.exec(core);
      if (h) out = 'Every day, ' + h[1];
      else if (DAYS[core]) out = DAYS[core];
    }
    return out === undefined ? s : m[1] + out + m[3];
  }

  var ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  var orig = new WeakMap(), setTo = new WeakMap();

  function doText(n, force) {
    var cur = n.nodeValue;
    if (!force && setTo.get(n) === cur) return; // perubahan dari kita sendiri
    if (lang === 'en') { if (force && orig.has(n)) return; var t = tr(cur); if (t !== cur) { orig.set(n, cur); setTo.set(n, t); n.nodeValue = t; } else { orig.delete(n); setTo.delete(n); } }
    else if (orig.has(n)) { n.nodeValue = orig.get(n); orig.delete(n); setTo.delete(n); }
  }
  function doEl(el) {
    if (el.nodeType !== 1 || /^(SCRIPT|STYLE|CODE)$/.test(el.tagName) || el.hasAttribute('data-no-i18n')) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i], v = el.getAttribute(a);
      if (v == null) continue;
      var key = '__o_' + a;
      if (lang === 'en') { if (el[key] === undefined || el[key + 'S'] !== v) { var t = tr(v); if (t !== v) { el[key] = v; el[key + 'S'] = t; el.setAttribute(a, t); } } }
      else if (el[key] !== undefined) { el.setAttribute(a, el[key]); el[key] = undefined; }
    }
  }
  function walk(root, force) {
    if (root.nodeType === 3) return doText(root, force);
    if (root.nodeType !== 1 || root.hasAttribute('data-no-i18n')) return;
    doEl(root);
    var w = document.createTreeWalker(root, 1 | 4, { acceptNode: function (n) { return n.nodeType === 1 && (/^(SCRIPT|STYLE)$/.test(n.tagName) || n.hasAttribute('data-no-i18n')) ? 2 : 1; } });
    var n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n, force); else doEl(n); }
  }
  function titleFix() { var t = document.title, v = tr(t); if (lang === 'en' && v !== t) { document.__t0 = t; document.title = v; } else if (lang === 'id' && document.__t0) { document.title = document.__t0; document.__t0 = null; } }

  var busy = false;
  var mo = new MutationObserver(function (list) {
    if (busy) return;
    busy = true;
    try {
      for (var i = 0; i < list.length; i++) {
        var m = list[i];
        if (m.type === 'childList') m.addedNodes.forEach(function (x) { walk(x); });
        else if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes') doEl(m.target);
      }
      titleFix();
    } finally { busy = false; }
  });
  function observe() { mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS }); }

  function apply() {
    document.documentElement.lang = lang;
    busy = true; try { walk(document.body, true); titleFix(); } finally { busy = false; }
    document.querySelectorAll('[data-lang-toggle]').forEach(function (b) { b.textContent = lang === 'en' ? 'ID' : 'EN'; b.setAttribute('aria-label', lang === 'en' ? 'Ganti ke bahasa Indonesia' : 'Switch to English'); b.setAttribute('data-no-i18n', ''); });
  }
  function set(l) {
    lang = l === 'en' ? 'en' : 'id';
    try { localStorage.setItem(KEY, lang); } catch (e) { /* abaikan */ }
    apply();
    window.dispatchEvent(new CustomEvent('langchange', { detail: lang }));
  }

  function mountToggle() {
    var t = document.querySelector('[data-theme-toggle]');
    if (!t || document.querySelector('[data-lang-toggle]')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'theme-btn lang-btn'; b.setAttribute('data-lang-toggle', '');
    b.addEventListener('click', function () { set(lang === 'en' ? 'id' : 'en'); });
    t.parentNode.insertBefore(b, t);
  }

  window.WSI18n = { t: tr, set: set, get lang() { return lang; }, get locale() { return lang === 'en' ? 'en-GB' : 'id-ID'; } };
  function init() { mountToggle(); apply(); observe(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
