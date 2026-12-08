import { kunciNik, ambilPeserta, ambilKemajuan, mulaiKemajuan, simpanKemajuan } from "./db.js";

const SOAL = window.SOAL;
const HURUF = "ABCDE";
const SESI = "catdesa-sesi";
const DURASI = 2 * 60 * 60 * 1000;
const $ = (id) => document.getElementById(id);

let sesi = null; // { kunci, nama }
let data = null; // { mulai: jam mulai dari server (ms), jawab: { "1": "B" } }
let posisi = 0; // indeks soal yang tampil
let pilihan = null; // huruf yang dipilih tetapi belum di-CHECK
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
    pilihan = null;
    tampilSoal();
    scrollTo(0, 0);
  }
}, 1000);

// ---------- score ----------
const kunciSoal = (i) => HURUF[SOAL[i][2]];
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
  $("ringkas").textContent = `Benar ${s.benar}, salah ${s.salah}, tidak dijawab ${SOAL.length - s.dijawab}. Nilai akhir ${((s.benar * 100) / SOAL.length).toFixed(1).replace(".", ",")} dari 100.`;
}

// ---------- sinkron dengan Firestore ----------
function layar(nama) {
  for (const id of ["masuk", "siap", "ujian"]) $(id).hidden = id !== nama;
}
function bukaUjian() {
  sudahHabis = waktuHabis();
  posisi = belumDijawab();
  layar("ujian");
  tampilSoal();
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
    data = { mulai, jawab: { ...lokal, ...server.jawab } };
    terkirim = Object.keys(server.jawab).length;
    tersinkron = true;
    simpanLokal();
    bukaUjian();
  }
  const jumlah = Object.keys(data.jawab).length;
  if (jumlah === terkirim) return;
  await simpanKemajuan(milik.kunci, { jawab: { ...data.jawab }, benar: hitung().benar });
  if (sesi === milik) terkirim = jumlah;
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
        b.classList.toggle("pilih", h === pilihan);
        b.setAttribute("aria-pressed", h === pilihan);
        b.onclick = () => { pilihan = h; tampilSoal(); };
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
  const lanjut = Boolean(jawab) || habis;
  utama.textContent = lanjut ? "Lanjut" : "CHECK";
  utama.classList.toggle("g", lanjut);
  utama.disabled = lanjut ? posisi === SOAL.length - 1 : !pilihan;
  $("mundur").disabled = posisi === 0;
  $("maju").disabled = posisi === SOAL.length - 1;
  tampilScore();
  tampilWaktu();
}

function pindah(i) {
  posisi = Math.max(0, Math.min(SOAL.length - 1, i));
  pilihan = null;
  tampilSoal();
  scrollTo(0, 0);
}

$("utama").onclick = () => {
  if (data.jawab[posisi + 1] || waktuHabis()) return pindah(posisi + 1);
  if (!pilihan) return;
  data.jawab[posisi + 1] = pilihan;
  pilihan = null;
  simpanLokal();
  tampilSoal();
  kirim();
};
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
  pilihan = null;
  $("nama").textContent = $("siap-nama").textContent = sesi.nama;
  $("pesan-mulai").textContent = "";
  // Sudah pernah mulai di perangkat ini: langsung tampil walaupun internet sedang putus.
  if (data.mulai) bukaUjian();
  setelJam().then(kirim);
}

function halamanMasuk() {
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
      const s = { kunci, nama: peserta.nama };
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

$("keluar").onclick = $("keluar-siap").onclick = () => {
  if (!confirm("Keluar dari akun ini?")) return;
  try { localStorage.removeItem(SESI); } catch {}
  halamanMasuk();
};

const lama = baca(SESI);
if (lama?.kunci) masukSebagai(lama);
else halamanMasuk();
