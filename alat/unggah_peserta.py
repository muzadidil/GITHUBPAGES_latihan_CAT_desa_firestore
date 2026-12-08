"""Mengunggah daftar peserta (data/peserta.csv) ke Firestore.

NIK tidak ikut tersimpan: ID dokumen adalah SHA-256 dari NIK, isinya hanya nama.

Persiapan sekali saja:   npx firebase-tools login
Lalu setiap ada perubahan:
    npx firebase-tools projects:list     (menyegarkan token)
    python alat/unggah_peserta.py
Uji di emulator:         python alat/unggah_peserta.py --emulator
"""
import csv
import hashlib
import json
import pathlib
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
    dasar = f"{host}/v1/projects/{PROJECT}/databases/(default)/documents/cat_peserta/"
    daftar = baca_peserta()
    for nama, nik in daftar:
        permintaan = urllib.request.Request(
            dasar + kunci(nik),
            data=json.dumps({"fields": {"nama": {"stringValue": nama}}}).encode(),
            method="PATCH",
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        )
        try:
            urllib.request.urlopen(permintaan, timeout=30).close()
        except urllib.error.HTTPError as e:
            sys.exit(f"Gagal pada {nama}: HTTP {e.code} {e.read().decode()[:300]}")
    print(f"{len(daftar)} peserta terunggah.")


if __name__ == "__main__":
    main()
