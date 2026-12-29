# Panduan Upgrade QRIS HD Semua Warga & Rencana Backup/Rollback Lokal

Dokumen ini menjelaskan cara meng-upgrade gambar QRIS seluruh warga di `https://prestige2.sawangan.web.id` menjadi poster HD (`1131×1600 px`, `< 1 MB`, ber-watermark Prestige 2 Sawangan + emblem monogram di tengah QR) secara aman dengan **backup lokal penuh**, **verifikasi payload 100% identik**, dan **rollback 1 perintah**.

---

## Arsitektur Backup Lokal

Setiap eksekusi `scripts/upgrade-all-qris.mjs` membuat folder backup lokal (otomatis di-ignore oleh `.gitignore`):

```text
qris-backups/<YYYYMMDD-HHMMSS>/
├── manifest.json          # Peta lengkap: wargaId, no_rumah, qrRecordId, payload asli, ukuran lama/baru, status
├── original/              # Salinan gambar QRIS LAMA sebelum ditimpa (A01.png, ..., C09.png)
└── hd-generated/          # Hasil poster QRIS HD baru yang sudah lulus verifikasi decode payload
```

**Jaminan keamanan bawaan:**
- Setiap gambar lama di-download dan disimpan ke `original/` **sebelum** generate maupun upload.
- Setiap poster HD hasil render di-decode ulang dengan `jsqr` dan dibandingkan dengan payload EMVCo asli (`decoded === original`). Jika berbeda atau gagal dibaca atau ukuran `> 1 MB`, unit tersebut **otomatis gagal & tidak di-upload**.
- Record non-QRIS (payload tidak diawali `000201`) otomatis dilewati (`skippedNonQris`).

---

## Langkah Eksekusi

### Tahap 1 — Dry-Run (Backup Semua Warga + Generate HD + Verifikasi Lokal, TANPA Ubah Server)

Jalankan terlebih dahulu untuk mem-backup seluruh QRIS lama ke laptop dan memeriksa hasil render di folder `hd-generated/`:

```bash
PB_ADMIN_EMAIL="<email_superuser>" PB_ADMIN_PASSWORD="<password_superuser>" \
BACKUP_DIR="./qris-backups/all-$(date +%Y%m%d)" \
node scripts/upgrade-all-qris.mjs
```

Cek hasil di:
- `./qris-backups/all-YYYYMMDD/original/` → backup semua gambar lama
- `./qris-backups/all-YYYYMMDD/hd-generated/` → preview poster HD semua warga
- `./qris-backups/all-YYYYMMDD/manifest.json` → ringkasan status per rumah (`verified-dry-run` / `failed` / `skipped`)

### Tahap 2 — Uji Bertahap (Opsional, 2–3 Rumah Dulu)

Upload ke 2–3 rumah sebagai sample sebelum seluruh warga:

```bash
PB_ADMIN_EMAIL="<email_superuser>" PB_ADMIN_PASSWORD="<password_superuser>" \
BACKUP_DIR="./qris-backups/all-$(date +%Y%m%d)" \
ONLY="A01,C09" \
APPLY=1 \
node scripts/upgrade-all-qris.mjs
```

*(Atau tambahkan `DEV=1` untuk menarget koleksi `dev_qr_codes` terlebih dahulu.)*

### Tahap 3 — Upload Semua Warga ke Produksi

Setelah sample terverifikasi baik di dashboard dan bisa di-scan aplikasi pembayaran:

```bash
PB_ADMIN_EMAIL="<email_superuser>" PB_ADMIN_PASSWORD="<password_superuser>" \
BACKUP_DIR="./qris-backups/all-$(date +%Y%m%d)" \
APPLY=1 \
node scripts/upgrade-all-qris.mjs
```

---

## Rencana Rollback Lokal (Jika Perlu Mengembalikan Gambar Lama)

### Rollback 1 atau Beberapa Rumah
```bash
PB_ADMIN_EMAIL="<email_superuser>" PB_ADMIN_PASSWORD="<password_superuser>" \
BACKUP_DIR="./qris-backups/all-<YYYYMMDD>" \
ONLY="C09" \
ROLLBACK=1 \
node scripts/upgrade-all-qris.mjs
```

### Rollback Semua Warga Sekaligus
```bash
PB_ADMIN_EMAIL="<email_superuser>" PB_ADMIN_PASSWORD="<password_superuser>" \
BACKUP_DIR="./qris-backups/all-<YYYYMMDD>" \
ROLLBACK=1 \
node scripts/upgrade-all-qris.mjs
```

---

## Deploy Perbaikan Tampilan Dashboard (Portrait HD)

CSS dashboard (`src/routes/dashboard/+page.svelte`) sudah diperbarui agar poster portrait HD tampil tajam tanpa `pixelated` dan tanpa terpotong kotak 1:1. Setelah `pnpm build` / `make release`, deploy image terbaru agar tampilan fullscreen & thumbnail di `https://prestige2.sawangan.web.id/dashboard` langsung maksimal.
