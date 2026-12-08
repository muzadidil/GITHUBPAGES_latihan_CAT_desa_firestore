"""Mengunggah daftar peserta (data/peserta.csv) ke Firestore.

NIK tidak ikut tersimpan: ID dokumen adalah SHA-256 dari NIK.
Sekaligus menyiapkan baris papan skor tiap peserta (cat_nilai dan cat_nomor).

Persiapan sekali saja:   npx firebase-tools login
Lalu setiap ada perubahan:
    npx firebase-tools projects:list     (menyegarkan token)
    python alat/unggah_peserta.py
Uji di emulator:         python alat/unggah_peserta.py --emulator
"""
import csv
import datetime
import hashlib
import json
import pathlib
import secrets
import sys
import urllib.error
import urllib.request

AKAR = pathlib.Path(__file__).resolve().parent.parent
PROJECT = "latihan-cat-desa"


def kunci(nik):
    return hashlib.sha256(("cat-desa:" + nik).encode()).hexdigest()


def baca_peserta():
    daftar, dilihat = [], set()
    with open(AKAR / "data" / "peserta.csv", encoding="utf-8-sig", newline="") as f:
        for baris, r in enumerate(csv.DictReader(f), start=2):
            nama, nik = r["nama"].strip(), r["nik"].strip()
            if not nama or len(nik) != 16 or not nik.isdigit():
                sys.exit(f"Baris {baris}: nama kosong atau NIK bukan 16 angka ({nama!r})")
            if nik in dilihat:
                sys.exit(f"Baris {baris}: NIK ganda ({nama})")
            dilihat.add(nik)
            daftar.append((nama, nik))
    return daftar


def main():
    emulator = "--emulator" in sys.argv
    if emulator:
        host, token = "http://127.0.0.1:8085", "owner"
    else:
        host = "https://firestore.googleapis.com"
        berkas = pathlib.Path.home() / ".config" / "configstore" / "firebase-tools.json"
        token = json.loads(berkas.read_text(encoding="utf-8")).get("tokens", {}).get("access_token")
        if not token:
            sys.exit("Belum login. Jalankan: npx firebase-tools login")
    dasar = f"{host}/v1/projects/{PROJECT}/databases/(default)/documents/"

    def minta(jalur, isi=None):
        """GET bila isi kosong (None kalau dokumen belum ada), selain itu menulis dokumen."""
        permintaan = urllib.request.Request(
            dasar + jalur,
            data=None if isi is None else json.dumps({"fields": isi}).encode(),
            method="GET" if isi is None else "PATCH",
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(permintaan, timeout=30) as jawaban:
                return json.load(jawaban).get("fields", {})
        except urllib.error.HTTPError as e:
            if isi is None and e.code == 404:
                return None
            sys.exit(f"Gagal pada {jalur[:30]}: HTTP {e.code} {e.read().decode()[:300]}")

    daftar = baca_peserta()
    for nama, nik in daftar:
        k = kunci(nik)
        # Nomor papan skor acak (bukan turunan NIK) dan dipertahankan bila sudah ada.
        lama = minta("cat_peserta/" + k) or {}
        no = lama.get("no", {}).get("stringValue") or secrets.token_hex(8)
        minta("cat_peserta/" + k, {"nama": {"stringValue": nama}, "no": {"stringValue": no}})
        minta("cat_nomor/" + no, {"kunci": {"stringValue": k}})
        # Baris papan skor mengikuti jawaban yang sudah tercatat (0 bila belum mulai).
        maju = minta("cat_kemajuan/" + k) or {}
        angka = lambda kolom, kosong: int(maju.get(kolom, {}).get("integerValue", kosong))
        kini = (angka("benar", 0), -angka("dijawab", 0))
        lalu = (angka("terbaikBenar", -1), -angka("terbaikDijawab", 0))
        benar, minus_dijawab = max(kini, lalu)
        minta("cat_nilai/" + no, {
            "nama": {"stringValue": nama},
            "dijawab": {"integerValue": str(-minus_dijawab)},
            "benar": {"integerValue": str(benar)},
            "at": {"timestampValue": datetime.datetime.now(datetime.timezone.utc).isoformat()},
        })
    print(f"{len(daftar)} peserta terunggah.")


if __name__ == "__main__":
    main()
