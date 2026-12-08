# Latihan CAT Desa

Latihan untuk peserta terdaftar. **Bukan aplikasi resmi pemerintah.**

Situs: https://muzadidil.github.io/GITHUBPAGES_latihan_CAT_desa_firestore/

## Cara kerja

1. Splash screen Laskar Bima Sakti.
2. Masuk dengan **NIK**. Hanya NIK yang terdaftar yang bisa masuk.
3. **500 soal, urutan tetap** (tidak diacak, pilihan jawaban juga tidak), **waktu 2 jam**
   sejak tombol Mulai ditekan. Jam mulai dicatat server, tidak berhenti walau halaman ditutup.
4. Begitu pilihan diketuk, jawaban **langsung dikoreksi**, ada pembahasan, dan score di atas berubah.
   Jawaban tidak bisa diubah.
5. Jawaban tersimpan di Firestore, jadi bisa dilanjutkan di perangkat lain.

Setelah semua soal dijawab (atau waktu habis) tampil **layar penutup**: animasi, nilai, waktu pengerjaan,
podium, dan peringkat semua peserta.

**Lulus** jika benar 400 soal atau lebih (80% dari 500). Merah = belum lulus, hijau = lulus.
**Ujian ulang** bisa dilakukan setelah semua soal dijawab atau waktu habis; yang dipakai di papan dan
peringkat adalah hasil terbaik. Kuota gratis Firestore 20.000 penulisan per hari, kira-kira cukup untuk
35 kali pengerjaan penuh 500 soal dalam sehari.

Tombol **Skor** menampilkan skor semua peserta (diperbarui sekitar tiap 1 menit). Tombolnya baru ada
setelah login, tetapi nama dan skor di `cat_nilai` secara teknis bisa dibaca siapa saja (NIK tidak).
Saat me-reset peserta, jalankan juga `alat/unggah_peserta.py` agar baris skornya kembali 0.

"Score" di layar = persentase benar dari soal yang sudah dijawab. Nilai akhir = benar / 500.

## Data peserta

`data/peserta.csv` (kolom `nama,nik`) hanya ada di komputer pengelola dan **tidak boleh diunggah ke GitHub**.
Setelah diubah, jalankan `alat/unggah_peserta.py` (petunjuk ada di dalam berkasnya).
Menghapus peserta: hapus dokumennya di Firebase Console (menghapus baris CSV saja tidak cukup).

Login hanya memakai NIK: siapa pun yang tahu NIK orang lain bisa masuk sebagai orang itu.
Cukup untuk latihan, bukan untuk penilaian resmi.

## Firestore

Project `latihan-cat-desa` (Firestore di `asia-southeast2`, Jakarta), koleksi `cat_peserta` dan `cat_kemajuan`.
Nilai semua peserta bisa dilihat di Firebase Console pada `cat_kemajuan`.
Mengulang dari awal untuk satu orang: hapus dokumennya di `cat_kemajuan`.
Lama ujian diatur di `app.js` (`DURASI`) dan `firestore.rules` (125 menit, termasuk 5 menit toleransi).

Setelah mengubah `firestore.rules`:

    npx firebase-tools deploy --only firestore:rules --project latihan-cat-desa

## Soal

`soal.js`, satu baris per soal: `[soal, [pilihan], indeks kunci (0 = A), pembahasan]`.
Setelah mengubah, naikkan angka `?v=` pada `index.html`.

## Uji coba di komputer

    npx firebase-tools emulators:start --only firestore --project latihan-cat-desa
    python alat/unggah_peserta.py --emulator
    python -m http.server 8000

Buka http://localhost:8000/?emulator
