// Penyimpanan di Cloud Firestore.
// - cat_peserta/{kunci}  : { nama }. kunci = SHA-256 dari NIK, jadi NIK tidak disimpan apa adanya.
// - cat_kemajuan/{kunci} : { nama, jawab: { "1": "B", ... }, dijawab, benar, mulai, at, ke?, terbaikBenar?, terbaikDijawab? }
// - cat_nilai/{no}       : { nama, dijawab, benar, at } untuk papan skor. no = nomor acak.
// - cat_nomor/{no}       : { kunci }, hanya dipakai aturan keamanan (tidak bisa dibaca dari situs).
// Aturan aksesnya ada di firestore.rules.
import { firebaseConfig } from "./firebase-config.js";

const SDK = "https://www.gstatic.com/firebasejs/13.4.0/";
// Untuk uji coba di komputer sendiri: http://localhost:.../?emulator
const EMULATOR = ["localhost", "127.0.0.1"].includes(location.hostname) && new URLSearchParams(location.search).has("emulator");

let koneksi = null;
function firestore() {
  koneksi ??= Promise.all([import(SDK + "firebase-app.js"), import(SDK + "firebase-firestore-lite.js")])
    .then(([app, lib]) => {
      const db = lib.getFirestore(app.initializeApp(firebaseConfig));
      if (EMULATOR) lib.connectFirestoreEmulator(db, "127.0.0.1", 8085);
      return { ...lib, db };
    })
    .catch((e) => {
      koneksi = null;
      throw e;
    });
  return koneksi;
}

export async function kunciNik(nik) {
  const data = new TextEncoder().encode("cat-desa:" + nik);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function ambil(koleksi, kunci) {
  const f = await firestore();
  const snap = await f.getDoc(f.doc(f.db, koleksi, kunci));
  return snap.exists() ? snap.data() : null;
}
export const ambilPeserta = (kunci) => ambil("cat_peserta", kunci);
export const ambilKemajuan = (kunci) => ambil("cat_kemajuan", kunci);

// Tombol Mulai: jam mulai dicatat server, jadi tidak bisa diulang dengan ganti perangkat.
export async function mulaiKemajuan(kunci, nama) {
  const f = await firestore();
  await f.setDoc(f.doc(f.db, "cat_kemajuan", kunci), {
    nama,
    jawab: {},
    dijawab: 0,
    benar: 0,
    mulai: f.serverTimestamp(),
    at: f.serverTimestamp(),
  });
}

// Ujian ulang: jawaban dikosongkan, waktu mulai lagi, hasil terbaik dibawa.
export async function ulangiKemajuan(kunci, { nama, ke, terbaik }) {
  const f = await firestore();
  await f.setDoc(f.doc(f.db, "cat_kemajuan", kunci), {
    nama,
    jawab: {},
    dijawab: 0,
    benar: 0,
    mulai: f.serverTimestamp(),
    at: f.serverTimestamp(),
    ke,
    terbaikBenar: terbaik.benar,
    terbaikDijawab: terbaik.dijawab,
  });
}

export async function simpanKemajuan(kunci, { jawab, benar, ke }) {
  const f = await firestore();
  await f.updateDoc(f.doc(f.db, "cat_kemajuan", kunci), {
    jawab,
    dijawab: Object.keys(jawab).length,
    benar,
    ke, // ditolak bila perangkat ini masih memegang percobaan lama
    at: f.serverTimestamp(),
  });
}

// Ditolak aturan bila tidak sama dengan yang tercatat di cat_kemajuan.
export async function simpanNilai(no, { nama, dijawab, benar }) {
  const f = await firestore();
  await f.setDoc(f.doc(f.db, "cat_nilai", no), { nama, dijawab, benar, at: f.serverTimestamp() });
}

export async function ambilSemuaNilai() {
  const f = await firestore();
  const snap = await f.getDocs(f.collection(f.db, "cat_nilai"));
  return snap.docs.map((d) => ({ ...d.data(), no: d.id }));
}
