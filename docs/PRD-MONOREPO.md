# PRD — Arsitektur Monorepo Terpadu `p2s` (Lokal & VM Produksi)

**Versi:** 1.0  
**Tanggal:** 2026-12-30  
**Branch Utama:** `main` (`git@github.com:mamatnurahmat/pocketbase.git`)  
**Target Lingkungan:** Laptop Development (Lokal) & VM Produksi (`p2s` — `prestige2.sawangan.web.id`)

---

## 1. Ringkasan Eksekutif & Latar Belakang

### 1.1 Masalah Sebelumnya
Sebelumnya, kode aplikasi Warga Prestige 2 Sawangan (P2S) terpecah di banyak branch dan file compose:
- Branch `main` lama menyimpan backend (`api/`, `pb_hooks/`, `pb_migrations/`) bercampur dengan arsip backup (`*.tar.gz`, `pb_data.corrupted`, `dump.sql`) dan 4 file `docker-compose.*.yml`.
- Branch `app` menyimpan frontend SvelteKit 5 (`src/`, `static/`, `scripts/`) secara terpisah.
- Proses deploy ke VM `p2s` harus menyinkronkan build frontend, hook PocketBase, migrasi, dan Flask API dari lokasi berbeda sehingga rawan drift (contoh: perubahan `pb_hooks` di VM tidak tercatat di repo, atau koleksi `dev_*` tertinggal dari produksi).

### 1.2 Tujuan Monorepo
Menyatukan seluruh komponen sistem ke dalam **1 repository, 1 branch utama (`main`), dan 1 file `compose.yaml`** agar:
1. **Satu sumber kebenaran (Single Source of Truth)**: Frontend, PocketBase (`pb_hooks` & `pb_migrations`), Flask API (`api/`), dan script operasional (`scripts/`) selalu sinkron dalam satu commit.
2. **Paritas Lokal ↔ VM `p2s`**: File `compose.yaml` yang sama dapat dijalankan di laptop developer (baik mode hot-reload maupun simulasi produksi) dan di VM `p2s` hanya dengan mengganti `.env`.
3. **Isolasi Mode Dev Aman**: Toggle **Mode Dev** di aplikasi otomatis mengarahkan PocketBase SDK dan Flask API (`?dev=1`) ke koleksi `dev_*` tanpa risiko mengubah data produksi.
4. **Operasional Sederhana**: Satu set perintah `Makefile` (`make dev`, `make up`, `make down`, `make check`, `make release`).

---

## 2. Arsitektur Sistem

### 2.1 Topologi Mode Lokal (Laptop Developer)

```mermaid
flowchart LR
    Browser["Browser / HP Lokal"]
    subgraph DockerLokal["Docker Compose (name: p2s, profile: dev)"]
        Vite["app-dev\nVite HMR :5173"]
        PB["pocketbase\nPB + /pb_public :8090"]
        API["pocketbase-api\nFlask Gunicorn :8888"]
        VolData[("./pb_data")]
        VolHooks[("./pb_hooks & ./pb_migrations")]
    end

    Browser -->|"Dev HMR (:5173)"| Vite
    Browser -->|"Prod Preview / Admin /_/ (:8090)"| PB
    Browser -->|"API /v1/* (?dev=1 bila Dev Mode)"| API
    API -->|"http://pocketbase:8090"| PB
    PB --- VolData
    PB --- VolHooks
```

### 2.2 Topologi Mode Produksi (VM `p2s`)

```mermaid
flowchart LR
    User["Warga / Pengurus\n(Browser / PWA)"]
    subgraph VM["VM p2s (Linux amd64)"]
        Caddy["caddy-waf\n(Caddy + Coraza OWASP CRS)\n:80 / :443"]
        subgraph Stack["Docker Compose (name: p2s)"]
            PB["pocketbase\n127.0.0.1:8090\nPB + baked /pb_public"]
            API["pocketbase-api\n127.0.0.1:8889 -> :8888"]
        end
        HostData[("/var/data/pocketbase/pb_data")]
        RepoHooks[("./pb_hooks & ./pb_migrations")]
    end

    User -->|"https://prestige2.sawangan.web.id\n(/_/ diblokir publik)"| Caddy
    User -->|"https://api.sawangan.web.id"| Caddy
    Caddy -->|"reverse_proxy"| PB
    Caddy -->|"reverse_proxy"| API
    API -->|"http://pocketbase:8090"| PB
    PB --- HostData
    PB --- RepoHooks
```

---

## 3. Struktur Direktori Monorepo (`main`)

```text
pocketbase/
├── compose.yaml                 # Satu-satunya file Docker Compose (prod + profile dev)
├── Dockerfile.pocketbase        # Multi-stage: build SvelteKit -> bake ke /pb_public PocketBase
├── Dockerfile                   # Alternatif runner nginx static (opsional/standalone FE)
├── Dockerfile.dev               # Container Vite dev server (hot-reload) untuk --profile dev
├── Makefile                     # Shortcut operasional (up, dev, down, logs, check, release)
├── .env.example                 # Template konfigurasi Preset Lokal & Preset VM p2s
├── .dockerignore                # Exclude node_modules, pb_data, qris-backups, .git
├── .gitignore                   # Ignore .env, pb_data/, qris-backups/, build/, *.bak*
│
├── src/                         # Frontend SvelteKit 5 + TypeScript
│   ├── lib/
│   │   ├── pb.ts                # PocketBase client, applyDevMode(), apiUrl() (?dev=1)
│   │   ├── qrcode.ts            # Lookup QR aktif (active === true) & download PNG
│   │   ├── tagihan.ts           # Approve & upload bukti via apiUrl()
│   │   ├── mutasi.ts            # Upload & list mutasi via apiUrl()
│   │   └── ...
│   └── routes/
│       ├── +layout.svelte       # Navbar icon SVG, sidebar, & floating DEV MODE badge
│       ├── dashboard/           # Dashboard warga (QR HD portrait, tagihan, quick action)
│       └── ...
├── static/                      # Aset statis (PWA manifest, icons, siteplan)
│
├── api/                         # Backend Flask API (pocketbase-api)
│   ├── Dockerfile               # Python 3.12 Alpine + Gunicorn :8888
│   ├── requirements.txt         # Flask, flask-restx, flask-cors, requests, pymupdf, gunicorn
│   └── app.py                   # Endpoint /v1/* + _with_dev() per-request (?dev=1 / X-Dev-Mode)
│
├── pb_hooks/                    # PocketBase Goja JSVM hooks (12 file .pb.js/.helper.js)
│   ├── tagihan_notify.pb.js     # v2: isolated-scope + try/catch (fix HTTP 400 approve/upload)
│   ├── aktivitas_notify.pb.js   # v2: isolated-scope + try/catch
│   ├── wallet_tagihan.pb.js     # v3: placeholder filter {:tagid}
│   └── ...
├── pb_migrations/               # 109 file migrasi skema PocketBase (termasuk semua koleksi dev_*)
│
├── scripts/                     # Tooling operasional & automasi
│   ├── render-qris-poster.py    # Generator poster QRIS HD A4 (1131x1600, watermark + nominal)
│   ├── upgrade-all-qris.mjs     # Batch upgrade + backup + verifikasi + rollback
│   ├── import-qris-version.mjs  # Import versi baru (170k/135k) sambil arsipkan versi lama
│   ├── sync-dev-collections.mjs # Sinkronisasi schema & rules koleksi dev_* dari prod
│   ├── reset-pb-pass-vm.sh      # Reset password superuser/user via SSH profile `ssh p2s`
│   ├── seed-qr-from-local.mjs   # Upload QR dari folder lokal (mendukung ONLY & BACKUP_DIR)
│   └── qris-assets/             # Aset logo bersih (QRIS, Prestige 2, emblem P)
│
└── docs/                        # Dokumentasi teknis
    ├── PRD-MONOREPO.md          # Dokumen ini
    ├── BUILD-RELEASE.md         # Catatan build multi-arch & Docker
    └── QRIS-HD-UPGRADE.md       # Panduan upgrade & rollback QRIS HD
```

---

## 4. Spesifikasi Service (`compose.yaml`)

| Service | Profile | Image / Build | Port Default | Volume Mount | Peran |
|---|---|---|---|---|---|
| `pocketbase` | default (selalu aktif) | `Dockerfile.pocketbase` (`PB_IMAGE`) | `${PB_BIND:-127.0.0.1}:${PB_PORT:-8090}:8090` | `${PB_DATA_DIR:-./pb_data}:/pb_data`, `./pb_migrations:/pb_migrations`, `./pb_hooks:/pb_hooks` | Database SQLite, Auth, REST API `/api/*`, Admin UI `/_/`, dan Frontend Production `/pb_public` |
| `pocketbase-api` | default (selalu aktif) | `./api/Dockerfile` (`API_IMAGE`) | `${API_BIND:-127.0.0.1}:${API_PORT:-8888}:8888` | *(baked in image)* | Business logic: approve tagihan + topup KAS + ledger, upload lampiran bukti, parser PDF mutasi, rekon. Berkomunikasi internal ke `http://pocketbase:8090` |
| `app-dev` | `dev` (`--profile dev`) | `Dockerfile.dev` | `${DEV_BIND:-0.0.0.0}:${DEV_PORT:-5173}:5173` | `./src`, `./static`, `vite.config.ts`, `svelte.config.js`, `tsconfig.json` | Vite Dev Server dengan Hot Module Replacement (HMR) untuk pengembangan frontend lokal |

### Catatan Desain Penting
- **Healthcheck**: `pocketbase` wajib `healthy` (`GET http://localhost:8090/api/health`) sebelum `pocketbase-api` dan `app-dev` mulai berjalan.
- **Logging**: Seluruh service memakai `json-file` dengan rotasi `max-size: 10m`, `max-file: 3` agar disk VM tidak pernah penuh.
- **Build-time vs Runtime Env**:
  - `PUBLIC_PB_URL` dan `PUBLIC_API_URL` dibaca Vite **saat build** (`Dockerfile.pocketbase`), sehingga mengubah URL publik memerlukan rebuild `pocketbase`.
  - Di `app-dev`, `DEV_PB_URL` dan `DEV_API_URL` dibaca saat runtime Vite dev server.

---

## 5. Matriks Konfigurasi Environment (`.env`)

| Variabel | Preset Lokal (Laptop) | Preset VM `p2s` (Produksi) | Keterangan |
|---|---|---|---|
| `PB_DATA_DIR` | `./pb_data` | `/var/data/pocketbase/pb_data` | Lokasi persisten SQLite (`data.db`) & file storage |
| `PB_BIND` | `0.0.0.0` | `127.0.0.1` | Di VM wajib loopback agar semua traffic lewat Caddy WAF |
| `PB_PORT` | `8090` | `8090` | Port host untuk PocketBase |
| `API_BIND` | `0.0.0.0` | `127.0.0.1` | Di VM wajib loopback di balik Caddy WAF |
| `API_PORT` | `8888` | `8889` | Port host untuk Flask API (sesuai upstream Caddy VM `p2s`) |
| `DEV_BIND` | `0.0.0.0` | *(tidak dipakai)* | Bind Vite dev server (hanya aktif dengan `--profile dev`) |
| `DEV_PORT` | `5173` | *(tidak dipakai)* | Port Vite HMR lokal |
| `PUBLIC_PB_URL` | `http://localhost:8090` | `https://prestige2.sawangan.web.id` | URL PocketBase yang di-bake ke frontend |
| `PUBLIC_API_URL` | `http://localhost:8888` | `https://api.sawangan.web.id` | URL Flask API yang di-bake ke frontend |
| `DEV_PB_URL` | `http://localhost:8090` | *(tidak dipakai)* | Target PocketBase untuk `app-dev` |
| `DEV_API_URL` | `http://localhost:8888` | *(tidak dipakai)* | Target Flask API untuk `app-dev` |
| `API_DEV_MODE` | `false` | `false` | Biarkan `false`; isolasi per-request diatur otomatis via `?dev=1` |
| `PB_ENCRYPTION_KEY` | *(kosong)* | *(sesuai `.env` VM)* | Kunci enkripsi PocketBase (opsional) |
| `PLATFORM` | *(kosong / auto di Mac)* | `linux/amd64` | Wajib `linux/amd64` saat build/push image untuk VM `p2s` |

---

## 6. Panduan Operasional — Mode Lokal (Laptop)

### 6.1 Prasyarat
- Docker Desktop / OrbStack / Colima dengan Docker Compose v2
- Node.js `>= 22` + `pnpm` (untuk menjalankan `pnpm check` atau script utilitas)
- Python 3 + Pillow (khusus bila menjalankan generator poster QRIS HD)

### 6.2 Setup Awal di Laptop
```bash
git clone git@github.com:mamatnurahmat/pocketbase.git
cd pocketbase
cp .env.example .env
```
*(Untuk laptop Apple Silicon yang hanya menjalankan lokal tanpa push ke VM, Anda bisa mengosongkan `PLATFORM=` di `.env` agar build lebih cepat secara native arm64.)*

### 6.3 Menjalankan Mode Development (Hot-Reload)
```bash
make dev
# Setara dengan: docker compose --profile dev up --build
```
Akses layanan lokal:
- **Frontend HMR (Vite):** `http://localhost:5173` (edit file di `src/` langsung auto-reload)
- **PocketBase Admin UI:** `http://localhost:8090/_/`
- **PocketBase REST API:** `http://localhost:8090/api/`
- **Flask API & Swagger:** `http://localhost:8888/`

### 6.4 Membuat Superuser Lokal (First-Time Setup)
```bash
docker exec -it pocketbase /usr/local/bin/pocketbase superuser upsert admin@warga.local PasswordKuat123 --dir=/pb_data
```
Migrasi skema di `./pb_migrations` (109 file, termasuk semua koleksi `dev_*`) akan otomatis dijalankan PocketBase saat startup pertama kali.

### 6.5 Menjalankan Simulasi Produksi Lokal
Untuk menguji hasil build static SvelteKit yang dibake ke `/pb_public` (sama persis dengan VM `p2s`):
```bash
make up
# Akses langsung di http://localhost:8090 (tanpa Vite dev server)
```

### 6.6 Menghentikan & Membersihkan
```bash
make down          # Stop semua container (data ./pb_data tetap aman)
make logs          # Lihat log semua service
make logs S=pocketbase-api   # Lihat log Flask API saja
make check         # Validasi svelte-check + docker compose config
```

---

## 7. Panduan Operasional — Mode Produksi (VM `p2s`)

### 7.1 Integrasi dengan `caddy-waf` di VM `p2s`
Di VM `p2s`, `caddy-waf` (Caddy + Coraza OWASP CRS) berjalan di port `80`/`443` dan meneruskan traffic ke container backend:
- `https://prestige2.sawangan.web.id` → `pocketbase:8090` (akses publik `/_/` diblokir; akses admin UI dilakukan via SSH tunnel `ssh -L 8090:127.0.0.1:8090 p2s`).
- `https://api.sawangan.web.id` → `pocketbase-api:8888` (host `127.0.0.1:8889`).

### 7.2 Setup Pertama Kali di VM `p2s`
```bash
ssh p2s
git clone git@github.com:mamatnurahmat/pocketbase.git /home/devops/p2s-monorepo
cd /home/devops/p2s-monorepo
cp .env.example .env
```
Edit `.env` dan aktifkan **PRESET 2 (VM `p2s`)**:
```dotenv
PB_DATA_DIR=/var/data/pocketbase/pb_data
PB_BIND=127.0.0.1
PB_PORT=8090
API_BIND=127.0.0.1
API_PORT=8889
PUBLIC_PB_URL=https://prestige2.sawangan.web.id
PUBLIC_API_URL=https://api.sawangan.web.id
PB_IMAGE=newrahmat/p2s:production
PLATFORM=linux/amd64
```

> [!IMPORTANT]
> Sebelum menjalankan `make up` dari repo baru di VM `p2s`, hentikan dulu container lama (`pocketbase` & `pocketbase-api`) di `/home/devops/p2s-simple` agar tidak bentrok nama container dan port `8090`/`8889`, serta pastikan network Docker yang digunakan `caddy-waf` terhubung (atau jalankan `caddy-waf` tetap di jaringan bersama).

### 7.3 Alur Update / Deploy Harian di VM `p2s`
```bash
# 1. Di laptop: commit & push ke main
make check
git add -A && git commit -m "feat(...): ..."
git push origin main

# 2. Di VM p2s: pull & rebuild tanpa mengubah data /var/data/pocketbase/pb_data
ssh p2s 'cd /home/devops/p2s-monorepo && git pull origin main && make up'

# 3. Verifikasi kesehatan & versi live
ssh p2s 'docker ps --format "table {{.Names}}\t{{.Status}}" && curl -sS https://prestige2.sawangan.web.id/_app/version.json'
```

### 7.4 Prosedur Backup & Rollback di VM `p2s`
1. **Backup Database Sebelum Perubahan Besar:**
   - Backup atomic `/var/data/pocketbase/pb_data` (menggunakan `sqlite3 .backup` atau `make backup-pb` di stack p2s).
2. **Backup Image Sebelum Rebuild:**
   ```bash
   docker tag newrahmat/p2s:production newrahmat/p2s:backup-$(date +%Y%m%d)
   ```
3. **Rollback Cepat:**
   - **Rollback kode:** `git checkout <commit_sebelumnya> && make up`
   - **Rollback image instan:** `docker tag newrahmat/p2s:backup-YYYYMMDD newrahmat/p2s:production && docker compose up -d --no-build pocketbase`
   - **Rollback QRIS (flip flag `active`):**
     ```bash
     BACKUP_DIR="./qris-backups/v2-170k-135k" ROLLBACK=1 node scripts/import-qris-version.mjs
     ```

---

## 8. Konsep & Jaminan Isolasi Mode Dev (`dev_*`)

Mode Dev memungkinkan pengurus menguji fitur di lingkungan produksi **tanpa pernah menyentuh data warga asli**:

1. **Frontend ([src/lib/pb.ts](file:///Users/mamatnurahmat/pocketbase/src/lib/pb.ts))**:
   - Toggle **Mode Dev** di `/profil` menyimpan `localStorage.devMode = 'true'` lalu me-reload aplikasi.
   - `applyDevMode()` membungkus `pb.collection(name)` → `dev_<name>` (kecuali `users`, `warga`, `_superusers`).
   - Helper `apiUrl(path)` otomatis menambahkan query `?dev=1` pada setiap panggilan Flask API (`approve`, `tambah-lampiran`, `mutasi/upload`).
2. **Indikator Visual ([src/routes/+layout.svelte](file:///Users/mamatnurahmat/pocketbase/src/routes/+layout.svelte))**:
   - Saat Mode Dev aktif, floating pill badge **`DEV MODE dev_*`** tampil permanen di **pojok kiri atas** (ponsel & desktop) dan dapat diketuk untuk langsung ke `/profil`.
3. **Flask API ([api/app.py](file:///Users/mamatnurahmat/pocketbase/api/app.py))**:
   - `_is_dev_active()` mengecek env `DEV_MODE`, query `?dev=1`, atau header `X-Dev-Mode: 1`.
   - `_with_dev(path)` otomatis mengarahkan seluruh `pb_get`, `pb_post`, `pb_patch`, multipart upload, dan `delete` ke `collections/dev_<name>/...`.
4. **Sinkronisasi Skema `dev_*` ([scripts/sync-dev-collections.mjs](file:///Users/mamatnurahmat/pocketbase/scripts/sync-dev-collections.mjs))**:
   - Setiap kali ada migrasi skema baru di produksi, jalankan `node scripts/sync-dev-collections.mjs` untuk memastikan seluruh 19 koleksi `dev_*` memiliki field & API rules 100% identik dengan produksi.

---

## 9. Konvensi Branching, Keamanan & Hygiene Repo

- **Single Main Branch**: Semua pengembangan dan rilis bermuara di `main`. History lama diarsipkan aman di `origin/archive/old-main`.
- **Dilarang Commit Rahasia & Data Runtime**: `.env`, `pb_data/`, `qris-backups/`, `*.tar.gz`, `*.bak*`, `api/__pycache__/` sudah di-ignore di `.gitignore` dan `.dockerignore`.
- **Aturan Wajib `pb_hooks/*.pb.js` (Goja JSVM)**:
  - Jangan pernah memanggil fungsi/variabel top-level dari dalam callback `onRecordAfterCreateSuccess` / `onRecordAfterUpdateSuccess` (selalu inline di dalam callback atau `require(__hooks + '/...')`).
  - Selalu bungkus hook notifikasi dalam `try { ... } catch (err) { console.error(...) }` agar kegagalan notifikasi tidak pernah memicu HTTP 400 pada transaksi utama.
  - Selalu gunakan placeholder filter (`note ~ {:tagid}`) bukan string concatenation.

---

## 10. Troubleshooting Umum

| Gejala | Penyebab | Solusi |
|---|---|---|
| Approve / Upload bukti balas `400 Failed to update record` padahal data tersimpan | Error di dalam `pb_hooks` (mis. `ReferenceError` Goja isolated-scope) | Cek `_logs` PocketBase (`data.status >= 400`), pastikan semua helper berada di dalam callback + `try/catch`, lalu `docker compose restart pocketbase` |
| Update skema koleksi via HTTPS kena `403` / respon `{}` | Diblokir aturan Coraza WAF pada `caddy-waf` | Jalankan operasi admin koleksi langsung ke `http://127.0.0.1:8090` di VM `p2s` (atau lewat SSH tunnel) |
| Lupa password superuser PocketBase | Kredensial `_superusers` tidak tersimpan | Jalankan `./scripts/reset-pb-pass-vm.sh` (pakai profile `ssh p2s`) |
| Aset UI lama masih muncul setelah deploy | Cache Service Worker PWA | Tutup-buka tab atau hard-refresh (`Cmd+Shift+R`), verifikasi `/_app/version.json` |
| Build di Mac gagal jalan di VM (`exec format error`) | Image ter-build `linux/arm64` | Pastikan `PLATFORM=linux/amd64` saat menjalankan `make release` |

---

## 11. Kriteria Penerimaan (Acceptance Criteria)

- [ ] **Lokal (`make dev`)**: `pocketbase` (`:8090`), `pocketbase-api` (`:8888`), dan `app-dev` (`:5173`) menyala bersih dari 1 perintah `make dev` dengan hot-reload aktif.
- [ ] **Lokal (`make up`)**: `pocketbase` menyajikan frontend production di `http://localhost:8090` dan terhubung ke `pocketbase-api` (`:8888`).
- [ ] **VM `p2s` (`make up`)**: container `pocketbase` (`healthy`) dan `pocketbase-api` berjalan menggunakan `/var/data/pocketbase/pb_data` dengan versi live `/_app/version.json` sesuai build terbaru.
- [ ] **Isolasi Mode Dev**: saat Mode Dev aktif, badge `DEV MODE dev_*` muncul di pojok kiri atas, dan aksi Approve / Upload Bukti / Upload Mutasi hanya mengubah koleksi `dev_*` (0 perubahan di koleksi produksi).
- [ ] **Validasi Otomatis**: `make check` (`pnpm check` + `docker compose --profile dev config -q`) dan `python3 -m py_compile api/app.py` lulus tanpa error.
