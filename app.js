import { kunciNik, ambilPeserta, ambilKemajuan, mulaiKemajuan, ulangiKemajuan, simpanKemajuan, simpanNilai, ambilSemuaNilai } from "./db.js?v=4";

const SOAL = window.SOAL;
const HURUF = "ABCDE";
const SESI = "catdesa-sesi";
const DURASI = 2 * 60 * 60 * 1000;
const BATAS_LULUS = Math.ceil(window.SOAL.length * 0.8); // 400 dari 500
const $ = (id) => document.getElementById(id);

let sesi = null; // { kunci, nama, no: nomor acak di papan skor }
let data = null; // { mulai: jam mulai dari server (ms), jawab: { "1": "B" } }
let posisi = 0; // indeks soal yang tampil
let tersinkron = false; // data server sudah digabung ke perangkat ini

// ---------- penyimpanan di perangkat (cadangan saat internet putus) ----------
const baca = (k) => {
  try { return JSON.parse(localStorage.getItem(k)); } catch { return null; }
};
const tulis = (k, v) => {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch {}
};
const kunciData = () => "catdesa-jawab-" + sesi.kunci;
const simpanLokal = () => tulis(kunciData(), data);

// ---------- waktu ----------
// Jam HP bisa keliru, jadi selisihnya dengan jam server situs ikut dihitung.
let selisihJam = 0;
async function setelJam() {
  try {
    const r = await fetch(location.pathname + "?jam=" + Date.now(), { method: "HEAD", cache: "no-store" });
    const t = Date.parse(r.headers.get("date"));
    if (t) selisihJam = t - Date.now();
  } catch {}
}
const sisaWaktu = () => Math.max(0, Math.min(DURASI, data.mulai + DURASI - (Date.now() + selisihJam)));
const waktuHabis = () => sisaWaktu() <= 0;
const semuaDijawab = () => Object.keys(data.jawab).length >= SOAL.length;
let sudahHabis = false;
function tampilWaktu() {
  if (!sesi || !data.mulai) return;
  const detik = Math.ceil(sisaWaktu() / 1000);
  const dua = (n) => String(n).padStart(2, "0");
  $("waktu").textContent = semuaDijawab() ? "Selesai" : `${dua(Math.floor(detik / 60))}:${dua(detik % 60)}`;
  $("waktu").classList.toggle("mepet", detik <= 300 && !semuaDijawab());
}
setInterval(() => {
  if (!sesi || !data.mulai) return;
  tampilWaktu();
  if (waktuHabis() && !sudahHabis) {
    sudahHabis = true;
    tampilSoal();
    scrollTo(0, 0);
    kirimNilai(true);
    if (!reviu) tampilPenutup();
  }
}, 1000);

// ---------- score ----------
const kunciSoal = (i) => HURUF[SOAL[i][2]];
const koma = (x) => x.toFixed(1).replace(".", ",");
const nilaiAkhir = (benar) => koma((benar * 100) / SOAL.length);
// Hasil yang dipakai: benar lebih banyak; bila sama, yang salahnya lebih sedikit (sama dengan firestore.rules).
const pilihTerbaik = (kini, lalu) =>
  !lalu || kini.benar > lalu.benar || (kini.benar === lalu.benar && kini.dijawab <= lalu.dijawab) ? kini : lalu;
const terbaikServer = (d) => (d.terbaikBenar == null ? null : { benar: d.terbaikBenar, dijawab: d.terbaikDijawab });
const kelasLulus = (p) => (p.dijawab ? (p.benar >= BATAS_LULUS ? "lulus" : "gagal") : "");
function hitung() {
  const nomor = Object.keys(data.jawab);
  const benar = nomor.filter((n) => data.jawab[n] === kunciSoal(n - 1)).length;
  return { dijawab: nomor.length, benar, salah: nomor.length - benar };
}
function tampilScore() {
  const s = hitung();
  $("s-benar").textContent = s.benar;
  $("s-salah").textContent = s.salah;
  $("s-persen").textContent = (s.dijawab ? Math.round((s.benar * 100) / s.dijawab) : 0) + "%";
  $("s-jawab").textContent = s.dijawab;
  $("s-total").textContent = "dari " + SOAL.length;
  $("selesai").hidden = !semuaDijawab() && !waktuHabis();
  $("judul-selesai").textContent = semuaDijawab() ? "Semua soal sudah dijawab" : "Waktu habis";
  $("ringkas").textContent = `Benar ${s.benar}, salah ${s.salah}, tidak dijawab ${SOAL.length - s.dijawab}. Nilai akhir ${nilaiAkhir(s.benar)} dari 100.`;
}

// ---------- sinkron dengan Firestore ----------
function layar(nama) {
  if (nama !== "penutup") putaran++; // hentikan konfeti dan hitungan yang masih berjalan
  for (const id of ["masuk", "siap", "ujian", "penutup"]) $(id).hidden = id !== nama;
}
function bukaUjian() {
  sudahHabis = waktuHabis();
  posisi = belumDijawab();
  tampilSoal();
  if ((semuaDijawab() || waktuHabis()) && !reviu) tampilPenutup();
  else layar("ujian");
}

let terkirim = 0; // jumlah jawaban yang sudah ada di server
async function sinkron() {
  const milik = sesi;
  if (!milik) return;
  if (!tersinkron) {
    const server = await ambilKemajuan(milik.kunci);
    if (sesi !== milik) return;
    if (!server) {
      // Belum pernah mulai, atau datanya sudah di-reset admin.
      data = { mulai: null, jawab: {} };
      simpanLokal();
      layar("siap");
      return;
    }
    const mulai = server.mulai.toMillis();
    // Salinan dari percobaan sebelum di-reset tidak dipakai.
    const lokal = data.mulai === mulai ? data.jawab : {};
    // Jawaban yang sudah ada di server menang; jawaban yang belum terkirim ikut digabung.
    const akhir = data.mulai === mulai ? data.akhir : undefined;
    data = { mulai, jawab: { ...lokal, ...server.jawab }, akhir, ke: server.ke ?? 1, terbaik: terbaikServer(server) };
    // Semua sudah dijawab di server: jam simpan terakhir = jam selesai.
    if (Object.keys(server.jawab).length >= SOAL.length) data.akhir = server.at.toMillis();
    terkirim = Object.keys(server.jawab).length;
    tercatat = { dijawab: terkirim, benar: server.benar };
    tersinkron = true;
    simpanLokal();
    bukaUjian();
  }
  const jumlah = Object.keys(data.jawab).length;
  if (jumlah === terkirim) return;
  const benar = hitung().benar;
  await simpanKemajuan(milik.kunci, { jawab: { ...data.jawab }, benar, ke: data.ke ?? 1 });
  if (sesi !== milik) return;
  terkirim = jumlah;
  tercatat = { dijawab: jumlah, benar };
}

let rantai = Promise.resolve();
function kirim() {
  $("status").textContent = "Menyimpan…";
  rantai = rantai.then(async () => {
    try {
      try {
        await sinkron();
      } catch (e) {
        if (!["permission-denied", "not-found"].includes(e?.code)) throw e;
        tersinkron = false; // dikerjakan juga di perangkat lain, atau di-reset: ambil ulang
        await sinkron();
      }
      $("status").textContent = "Tersimpan";
      kirimNilai(semuaDijawab());
    } catch (e) {
      console.warn("Belum tersimpan:", e);
      if (e?.code === "permission-denied" && data.mulai && waktuHabis()) {
        // Terlalu telat untuk dikirim: tampilkan nilai yang benar-benar tercatat.
        const server = await ambilKemajuan(sesi.kunci).catch(() => null);
        if (server) {
          data.jawab = server.jawab;
          terkirim = Object.keys(server.jawab).length;
          simpanLokal();
          tampilSoal();
          $("status").textContent = "Waktu habis";
          return;
        }
      }
      $("status").textContent = "Belum tersimpan, dicoba lagi saat tersambung";
      if (!data.mulai) {
        $("pesan").textContent = "Tidak bisa tersambung. Periksa internet lalu coba lagi.";
        layar("masuk");
      }
    }
  });
}
addEventListener("online", () => sesi && setelJam().then(kirim));

// ---------- papan skor semua peserta ----------
// Skor di papan dikirim paling sering sekali semenit, supaya kuota gratis Firestore cukup.
const JEDA_NILAI = 60 * 1000;
let tercatat = null; // { dijawab, benar } yang sudah tersimpan di server
let nilaiTerkirim = "";
let waktuNilai = 0;
let tundaNilai = null;
async function kirimNilai(segera) {
  const milik = sesi;
  if (!milik?.no || !tercatat) return;
  const sisa = JEDA_NILAI - (Date.now() - waktuNilai);
  if (!segera && sisa > 0) {
    tundaNilai ??= setTimeout(() => kirimNilai(true), sisa);
    return;
  }
  clearTimeout(tundaNilai);
  tundaNilai = null;
  const pakai = pilihTerbaik(tercatat, data.terbaik);
  const isi = milik.no + ":" + pakai.dijawab + ":" + pakai.benar;
  if (isi === nilaiTerkirim) return;
  waktuNilai = Date.now();
  try {
    await simpanNilai(milik.no, { nama: milik.nama, benar: pakai.benar, dijawab: pakai.dijawab });
    nilaiTerkirim = isi;
  } catch (e) {
    console.warn("Skor belum terkirim:", e);
  }
}
addEventListener("visibilitychange", () => document.visibilityState === "hidden" && kirimNilai(true));

let segarkan = null;
async function muatPapan() {
  const info = $("info-skor");
  info.textContent = "Memuat…";
  try {
    await kirimNilai(true);
    const semua = await ambilSemuaNilai();
    semua.sort(urutan);
    $("isi-skor").replaceChildren(
      ...semua.map((p, i) => {
        const tr = el("tr", "", (p.no === sesi?.no ? "saya " : "") + kelasLulus(p));
        const nilai = p.dijawab ? nilaiAkhir(p.benar) : "-";
        tr.append(el("td", String(i + 1)), el("td", p.nama), el("td", String(p.benar)), el("td", String(p.dijawab)), el("td", nilai));
        return tr;
      }),
    );
    info.textContent = `${semua.length} peserta. Diperbarui ${new Date().toLocaleTimeString("id-ID")}.`;
  } catch (e) {
    console.warn(e);
    info.textContent = "Skor belum bisa dimuat. Periksa internet lalu tekan Muat ulang.";
  }
}
function bukaPapan() {
  $("papan").showModal();
  muatPapan();
  clearInterval(segarkan);
  segarkan = setInterval(() => document.visibilityState === "visible" && muatPapan(), JEDA_NILAI);
}
$("skor").onclick = $("skor-siap").onclick = bukaPapan;
$("muat-skor").onclick = muatPapan;
$("tutup-skor").onclick = () => $("papan").close();
$("papan").onclose = () => clearInterval(segarkan);

// ---------- layar penutup ----------
let reviu = false; // peserta sedang melihat pembahasan, jangan dibawa kembali ke penutup
let putaran = 0;
let mulaiPenutup = 0;
const urutan = (a, b) => b.benar - a.benar || a.dijawab - b.dijawab || a.nama.localeCompare(b.nama);
const tunda = (detik) => Math.max(0, detik - (performance.now() - mulaiPenutup) / 1000).toFixed(2) + "s";

function lamaPengerjaan() {
  const ms = semuaDijawab() ? data.akhir && data.akhir - data.mulai : DURASI;
  if (!ms) return "-";
  const menit = Math.round(Math.max(0, Math.min(DURASI, ms)) / 60000);
  return `${Math.floor(menit / 60)}:${String(menit % 60).padStart(2, "0")}`;
}

function hitungNaik(id, akhir, jeda, tulisAngka) {
  const saya = putaran;
  setTimeout(() => {
    const awal = performance.now();
    (function langkah(t) {
      if (saya !== putaran) return;
      const p = Math.max(0, Math.min(1, (t - awal) / 1200));
      tulisAngka($(id), akhir * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(langkah);
    })(awal);
  }, jeda);
}

function tampilPenutup() {
  if (!sesi || !data.mulai) return;
  // Splash masih tampil: tunggu selesai supaya animasinya terlihat.
  if (document.getElementById("splash")) {
    layar("ujian");
    setTimeout(tampilPenutup, 300);
    return;
  }
  if (!semuaDijawab() && !waktuHabis()) return;
  const baru = $("penutup").hidden;
  $("dialog").close();
  $("papan").close();
  layar("penutup");
  const s = hitung(), lengkap = semuaDijawab();
  $("t-judul").textContent = lengkap ? "Selamat!" : "Waktu Habis";
  $("t-anak").textContent = lengkap ? "Anda sudah menyelesaikan semua soal" : "Terima kasih, Anda sudah berlatih";
  $("t-nama").textContent = sesi.nama;
  $("t-lama").textContent = lamaPengerjaan();
  const pakai = pilihTerbaik(s, data.terbaik);
  const lulus = pakai.benar >= BATAS_LULUS;
  $("t-status").textContent = lulus ? "LULUS" : "TIDAK LULUS";
  $("t-status").className = "status " + (lulus ? "lulus" : "gagal");
  $("t-info").textContent =
    (data.ke > 1 ? `Percobaan ke-${data.ke}: nilai ${nilaiAkhir(s.benar)}. Nilai yang dipakai: ${nilaiAkhir(pakai.benar)}. ` : "") +
    `Lulus jika benar ${BATAS_LULUS} soal atau lebih (80%).`;
  $("t-cincin").classList.toggle("gagal", s.benar < BATAS_LULUS);
  if (!baru) {
    // Sudah tampil: cukup perbarui angkanya tanpa mengulang animasi.
    putaran++;
    $("t-nilai").textContent = nilaiAkhir(s.benar);
    $("t-cincin").style.setProperty("--p", (s.benar * 100) / SOAL.length);
    $("t-benar").textContent = s.benar;
    $("t-salah").textContent = s.salah;
    $("t-jawab").textContent = s.dijawab;
    muatPeringkat();
    return;
  }
  putaran++;
  mulaiPenutup = performance.now();
  if (window.LOGO) $("t-logo").replaceChildren(window.LOGO.cloneNode(true));
  for (const id of ["t-benar", "t-salah", "t-jawab"]) $(id).textContent = "0";
  $("t-nilai").textContent = "0,0";
  $("t-cincin").style.setProperty("--p", 0);
  hitungNaik("t-nilai", (s.benar * 100) / SOAL.length, 2700, (e, v) => {
    e.textContent = koma(v);
    $("t-cincin").style.setProperty("--p", v);
  });
  hitungNaik("t-benar", s.benar, 2900, (e, v) => (e.textContent = Math.round(v)));
  hitungNaik("t-salah", s.salah, 2900, (e, v) => (e.textContent = Math.round(v)));
  hitungNaik("t-jawab", s.dijawab, 2900, (e, v) => (e.textContent = Math.round(v)));
  scrollTo(0, 0);
  if (lengkap) {
    const saya = putaran;
    setTimeout(() => saya === putaran && konfeti(), 1900);
  }
  $("t-posisi").textContent = "Menghitung peringkat…";
  $("t-podium").replaceChildren();
  $("t-tabel").replaceChildren();
  muatPeringkat();
}

let muatKe = 0;
async function muatPeringkat() {
  const milik = sesi, ke = ++muatKe;
  try {
    await rantai; // jawaban terakhir tersimpan dulu
    await kirimNilai(true);
    const semua = await ambilSemuaNilai();
    if (sesi !== milik || ke !== muatKe) return;
    // Baris sendiri memakai angka di perangkat ini, supaya tetap pas walau belum terkirim.
    const s = pilihTerbaik(hitung(), data.terbaik);
    let aku = semua.find((p) => p.no === milik.no) || semua.find((p) => p.nama === milik.nama);
    if (!aku) semua.push((aku = { nama: milik.nama }));
    aku.benar = s.benar;
    aku.dijawab = s.dijawab;
    semua.sort(urutan);
    $("t-posisi").textContent = `Peringkat ${semua.indexOf(aku) + 1} dari ${semua.length} peserta`;
    $("t-podium").replaceChildren(
      ...[[1, 2, 4.5], [0, 1, 5], [2, 3, 4.2]].map(([i, no, detik]) => {
        const p = semua[i]?.dijawab ? semua[i] : null; // yang belum menjawab tidak naik podium
        const kotak = el("div", "", "juara j" + no + " " + (p ? kelasLulus(p) : ""));
        const tiang = el("div", String(no), "tiang");
        tiang.style.setProperty("--d", tunda(detik));
        kotak.append(el("div", p ? p.nama : "Belum ada", "n"), el("div", p ? `${p.benar} benar` : "-", "s"), tiang);
        return kotak;
      }),
    );
    $("t-tabel").replaceChildren(
      ...semua.map((p, i) => {
        const tr = el("tr", "", (p === aku ? "saya " : "") + kelasLulus(p));
        tr.style.setProperty("--d", tunda(5.2 + i * 0.05));
        tr.append(el("td", String(i + 1)), el("td", p.nama), el("td", String(p.benar)), el("td", String(p.dijawab)), el("td", p.dijawab ? nilaiAkhir(p.benar) : "-"));
        return tr;
      }),
    );
  } catch (e) {
    console.warn(e);
    if (sesi === milik && ke === muatKe) $("t-posisi").textContent = "Peringkat belum bisa dimuat";
  }
}

function konfeti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const saya = putaran, kanvas = $("konfeti"), g = kanvas.getContext("2d");
  const W = (kanvas.width = innerWidth), H = (kanvas.height = innerHeight);
  const warna = ["#fcbc0a", "#ed1c24", "#168bd2", "#159b42"];
  const keping = Array.from({ length: 180 }, (_, i) => ({
    x: i % 2 ? 0 : W, y: H * 0.65, vx: (i % 2 ? 1 : -1) * (2 + (Math.random() * W) / 90), vy: -6 - Math.random() * 11,
    s: 6 + Math.random() * 7, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, c: warna[i % 4],
  }));
  const awal = performance.now();
  (function gambar(t) {
    g.clearRect(0, 0, W, H);
    if (saya !== putaran || t - awal > 4500) return;
    for (const p of keping) {
      p.vy = (p.vy + 0.24) * 0.99; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); g.restore();
    }
    requestAnimationFrame(gambar);
  })(awal);
}

$("t-muat").onclick = () => {
  mulaiPenutup = -1e9; // tanpa jeda animasi
  $("t-posisi").textContent = "Menghitung peringkat…";
  muatPeringkat();
};
$("t-bahas").onclick = () => {
  reviu = true;
  layar("ujian");
  pindah(0);
};
$("lihat-hasil").onclick = () => {
  reviu = false;
  tampilPenutup();
};

// ---------- ujian ulang ----------
async function ulangi() {
  if (!confirm("Ulangi ujian dari soal 1?\n\nWaktu 2 jam berjalan lagi dari sekarang. Nilai terbaik Anda tetap disimpan.")) return;
  const milik = sesi;
  const tombol = [$("ulang"), $("t-ulang")];
  tombol.forEach((b) => (b.disabled = true));
  $("t-pesan").textContent = "";
  try {
    await setelJam();
    kirim(); // jawaban percobaan ini harus tercatat dulu
    await rantai;
    if (sesi !== milik) return;
    if (Object.keys(data.jawab).length !== terkirim) throw new Error("jawaban belum tersimpan");
    const server = await ambilKemajuan(milik.kunci);
    // Belum diulang dari perangkat lain: kosongkan untuk percobaan baru.
    if (server && server.mulai.toMillis() === data.mulai) {
      const terbaik = pilihTerbaik({ benar: server.benar, dijawab: server.dijawab }, terbaikServer(server));
      await ulangiKemajuan(milik.kunci, { nama: milik.nama, ke: (server.ke ?? 1) + 1, terbaik });
    }
    reviu = false;
    tersinkron = false;
    kirim();
  } catch (e) {
    console.warn(e);
    $("t-pesan").textContent = "Belum bisa mengulang. Periksa internet lalu coba lagi.";
    alert($("t-pesan").textContent);
  } finally {
    tombol.forEach((b) => (b.disabled = false));
  }
}
$("ulang").onclick = $("t-ulang").onclick = ulangi;

// ---------- tampilan soal ----------
function belumDijawab() {
  const i = SOAL.findIndex((_, n) => !data.jawab[n + 1]);
  return i < 0 ? 0 : i;
}

function el(tag, teks, kelas) {
  const e = document.createElement(tag);
  if (teks) e.textContent = teks;
  if (kelas) e.className = kelas;
  return e;
}

function tampilSoal() {
  const [teks, opsi, k, bahas] = SOAL[posisi];
  const jawab = data.jawab[posisi + 1];
  const habis = waktuHabis();
  $("nomor").textContent = `Soal ${posisi + 1} dari ${SOAL.length}`;
  $("teks").textContent = teks;
  $("pilihan").replaceChildren(
    ...opsi.map((o, i) => {
      const h = HURUF[i];
      const b = el("button", "", "op");
      b.type = "button";
      b.append(el("b", h + "."), el("span", o));
      if (jawab) {
        b.disabled = true;
        if (i === k) b.classList.add("benar");
        else if (h === jawab) b.classList.add("keliru");
      } else if (habis) {
        b.disabled = true;
      } else {
        b.onclick = () => jawabSoal(h);
      }
      return b;
    }),
  );
  const hasil = $("hasil");
  hasil.hidden = !jawab;
  if (jawab) {
    const betul = jawab === HURUF[k];
    hasil.replaceChildren(
      el("p", ""),
      el("p", bahas, "mut"),
    );
    hasil.firstChild.append(el("b", betul ? "Jawaban kamu benar" : `Salah. Jawaban yang benar: ${HURUF[k]}`, betul ? "ok" : "bad"));
  }
  const utama = $("utama");
  utama.disabled = (!jawab && !habis) || posisi === SOAL.length - 1;
  $("mundur").disabled = posisi === 0;
  $("maju").disabled = posisi === SOAL.length - 1;
  tampilScore();
  tampilWaktu();
}

function pindah(i) {
  posisi = Math.max(0, Math.min(SOAL.length - 1, i));
  tampilSoal();
  scrollTo(0, 0);
}

function jawabSoal(h) {
  if (data.jawab[posisi + 1] || waktuHabis()) return;
  data.jawab[posisi + 1] = h;
  if (semuaDijawab()) data.akhir = Date.now() + selisihJam;
  simpanLokal();
  tampilSoal();
  kirim();
  if (semuaDijawab()) {
    // Beri waktu melihat koreksi soal terakhir, lalu tampilkan penutup.
    const milik = sesi;
    setTimeout(() => sesi === milik && !reviu && tampilPenutup(), 1800);
  }
}
$("utama").onclick = () => pindah(posisi + 1);
$("mundur").onclick = () => pindah(posisi - 1);
$("maju").onclick = () => pindah(posisi + 1);

$("daftar").onclick = () => {
  $("kisi").replaceChildren(
    ...SOAL.map((_, i) => {
      const b = el("button", String(i + 1), "no");
      b.type = "button";
      const j = data.jawab[i + 1];
      if (j) b.classList.add(j === kunciSoal(i) ? "benar" : "keliru");
      if (i === posisi) b.classList.add("kini");
      b.onclick = () => { $("dialog").close(); pindah(i); };
      return b;
    }),
  );
  $("dialog").showModal();
  $("kisi").querySelector(".kini")?.scrollIntoView({ block: "center" });
};
$("tutup").onclick = () => $("dialog").close();

// ---------- masuk dan keluar ----------
function masukSebagai(s) {
  sesi = s;
  data = baca(kunciData()) || { mulai: null, jawab: {} };
  data.mulai ??= null;
  tersinkron = false;
  terkirim = 0;
  tercatat = null;
  reviu = false;
  $("nama").textContent = $("siap-nama").textContent = sesi.nama;
  $("pesan-mulai").textContent = "";
  // Sudah pernah mulai di perangkat ini: langsung tampil walaupun internet sedang putus.
  if (data.mulai) bukaUjian();
  setelJam().then(kirim);
  if (!s.no) lengkapiSesi(s);
}

async function lengkapiSesi(s) {
  try {
    const peserta = await ambilPeserta(s.kunci);
    if (!peserta?.no || sesi !== s) return;
    s.no = peserta.no;
    tulis(SESI, s);
    kirimNilai(true);
  } catch (e) {
    console.warn(e);
  }
}

function halamanMasuk() {
  clearTimeout(tundaNilai);
  tundaNilai = null;
  sesi = null;
  layar("masuk");
  $("nik").value = "";
  $("pesan").textContent = "";
}

$("tombol-mulai").onclick = async () => {
  const milik = sesi;
  $("tombol-mulai").disabled = true;
  $("pesan-mulai").textContent = "";
  try {
    await setelJam();
    // Gagal di sini bisa berarti sudah dimulai di perangkat lain; sinkron di bawah memastikannya.
    await mulaiKemajuan(milik.kunci, milik.nama).catch((e) => {
      if (e?.code !== "permission-denied") throw e;
    });
    const server = await ambilKemajuan(milik.kunci);
    if (!server) throw new Error("belum tercatat");
    tersinkron = false;
    kirim();
  } catch (e) {
    console.warn(e);
    $("pesan-mulai").textContent = "Belum bisa mulai. Periksa internet lalu coba lagi.";
  }
  $("tombol-mulai").disabled = false;
};

$("nik").oninput = (e) => (e.target.value = e.target.value.replace(/\D/g, ""));
$("form-masuk").onsubmit = async (e) => {
  e.preventDefault();
  const nik = $("nik").value;
  const pesan = $("pesan");
  if (nik.length !== 16) return (pesan.textContent = "NIK harus 16 angka.");
  $("tombol-masuk").disabled = true;
  pesan.textContent = "";
  try {
    const kunci = await kunciNik(nik);
    const peserta = await ambilPeserta(kunci);
    if (!peserta) pesan.textContent = "NIK tidak terdaftar. Hubungi panitia.";
    else {
      const s = { kunci, nama: peserta.nama, no: peserta.no };
      tulis(SESI, s);
      $("tombol-masuk").disabled = false;
      masukSebagai(s);
    }
  } catch (err) {
    console.warn(err);
    pesan.textContent = "Tidak bisa tersambung. Periksa internet lalu coba lagi.";
  }
  $("tombol-masuk").disabled = false;
};

$("keluar").onclick = $("keluar-siap").onclick = $("t-keluar").onclick = () => {
  if (!confirm("Keluar dari akun ini?")) return;
  try { localStorage.removeItem(SESI); } catch {}
  halamanMasuk();
};

const lama = baca(SESI);
if (lama?.kunci) masukSebagai(lama);
else halamanMasuk();
