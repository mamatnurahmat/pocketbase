import os
import sys
import csv
import io
import uuid
import logging
from datetime import datetime, timezone

import re
import requests
import fitz  # PyMuPDF untuk parse PDF mutasi
from flask import Flask, request, jsonify
from flask_cors import CORS
from flask_restx import Api, Resource, fields, reqparse

# ── Upload Parser (Swagger sample) ──────────────────────────────────
upload_parser = reqparse.RequestParser(bundle_errors=True)
upload_parser.add_argument(
    "warga_id", type=str, required=True,
    location="form",
    help="ID warga (contoh: 9wu3x7k2m1n4v5p6)",
)
upload_parser.add_argument(
    "iuran_ids[]", type=str, required=True,
    action="append", location="form",
    help="ID iuran, bisa dikirim multiple (contoh: 8abc123def456gh)",
)
upload_parser.add_argument(
    "file_bukti", type=type(open), required=True,
    location="files",
    help="File bukti pembayaran (Gambar/PDF, max ~10MB)",
)

# ── Logging ─────────────────────────────────────────────────────────
# Gunicorn captures stdout/stderr from workers with --capture-output.
# Use explicit print/flush + sys.stderr for reliability.
import sys

log = logging.getLogger("kas-warga-api")
log.setLevel(logging.INFO)
# Add a handler that writes to stderr (gunicorn captures stderr)
_h = logging.StreamHandler(sys.stderr)
_h.setFormatter(logging.Formatter(
    "%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
))
log.handlers.clear()
log.addHandler(_h)
# Prevent propagation to root logger to avoid duplicates
log.propagate = False

# ── Config ──────────────────────────────────────────────────────────
PB_URL = os.getenv("PB_URL", "http://pocketbase:8090")
DEV_MODE = os.getenv("DEV_MODE", "").lower() in ("1", "true", "yes")

app = Flask(__name__)
CORS(app)
api = Api(
    app,
    version="1.0",
    title="Kas Warga API",
    description="""
API untuk Kas Warga - Prestige 2 Sawangan.

## Endpoint
- **Auth** → login
- **Tagihan** → approve tagihan, upload lampiran, generate tagihan
- **Iuran** → upload bukti bayar, daftar iuran tersedia
- **Payout** → ajukan klaim pembayaran dana, setujui/tolak/bayar
- **Aktivitas** → log aktivitas warga

## Alur Testing
1. **POST /v1/auth/login** → dapatkan token
2. Copy token, klik tombol **Authorize** 🔒 di kanan atas
3. **POST /v1/tagihan/approve** → approve tagihan
4. **POST /v1/payout/submit** → ajukan pembayaran
""",
    doc="/swagger",
    prefix="/v1",
    authorizations={
        "Bearer": {
            "type": "apiKey",
            "in": "header",
            "name": "Authorization",
            "description": 'Masukkan: <strong>Bearer &lt;token&gt;</strong>',
        }
    },
    security=[{"Bearer": []}],
)

# ── Namespace ───────────────────────────────────────────────────────
auth_ns = api.namespace("auth", description="Autentikasi")
tagihan_ns = api.namespace("tagihan", description="Operasi tagihan")
iuran_ns = api.namespace("iuran", description="Upload bukti bayar")
aktivitas_ns = api.namespace("aktivitas", description="Log aktivitas warga")
payout_ns = api.namespace("payout", description="Klaim & Reimbursement (Pembayaran Dana)")
mutasi_ns = api.namespace("mutasi", description="Upload & lihat mutasi rekening (pengurus)")

# ── Models ──────────────────────────────────────────────────────────

login_model = api.model("LoginRequest", {
    "identity": fields.String(
        required=True,
        description="Nomor HP (08123456789) atau email",
        example="08123456789",
    ),
    "password": fields.String(
        required=True,
        description="Password akun",
        example="rahasia123",
    ),
})

login_response = api.model("LoginResponse", {
    "token": fields.String(description="Bearer token untuk Authorization header"),
    "user_id": fields.String(description="ID user"),
    "name": fields.String(description="Nama / username"),
    "message": fields.String(description="Status"),
})

approve_model = api.model("ApproveRequest", {
    "tagihan_id": fields.String(
        required=True,
        description="ID record tagihan (dari collection tagihan)",
        example="g1y2k3m4n5o6p7q8",
    ),
})

approve_response = api.model("ApproveResponse", {
    "success": fields.Boolean,
    "reference_no": fields.String(description="Nomor referensi transaksi topup"),
    "wallet_type": fields.String(description="Tujuan topup: PERSONAL atau KAS"),
    "balance_before": fields.Float,
    "balance_after": fields.Float,
    "message": fields.String,
})



# ── Mutasi PDF Parser ───────────────────────────────────────────
MONTHS = {"JAN": "01", "FEB": "02", "MAR": "03", "APR": "04", "MEI": "05", "JUN": "06",
          "JUL": "07", "AGS": "08", "SEP": "09", "OKT": "10", "NOV": "11", "DES": "12"}

def parse_tgl_id(tgl_str):
    """Konversi '01 JUL 2026' -> '2026-07-01 00:00:00' (ISO utk PocketBase)."""
    m = re.match(r"^(\d{2})\s+([A-Z]{3})\s+(\d{4})$", tgl_str.strip())
    if not m:
        return None
    month = MONTHS.get(m.group(2).upper())
    if not month:
        return None
    return f"{m.group(3)}-{month}-{m.group(1)} 00:00:00"


def current_bulan():
    """Bulan berjalan dalam format MM-YYYY (waktu server)."""
    now = datetime.now(timezone.utc)
    return f"{now.month:02d}-{now.year}"


# Mapping nama pengirim (dari bank) ke no_rumah warga
BANK_NAMA_MAP = {
    "MOHAMMAD ADI TRYA": "C13",
    "RIYADI WAHYU NUGR": "A04",
    "ARIS NANDAR": "B03",
    "MUHAMMAD ROLANDO": "C01",
    "DAYANA RIZK": "E12",
    "FEDRIAN FADLY": "C06",
    "ANGGA PRAMANA": "G02",
    "MUHAMMAD FIKRI": "C04",
    "FIKI ARI RUSLI": "E05",
    "RACHEL": "A05",
    "INDAH MEY SASINTO": "D01",
    "FADLY OCTAVIANO": "E02",
    "GILANG RAKAPRATAM": "F01",
    "YUNI ANDINI PERAW": "B05",
    "EDWIN REGA PRAYOG": "F03",
    "MAMAT NURAHMAT": "C09",
    "FITRIANTO": "E06",
    "DELLANANDA RIZKI": "F08",
    "MULYADI": "F07",
    "LIDER CAESAR SILI": "B01",
    "RAHMAT WAHYUDI": "A06",
    "EKO BUDI SANTOSO": "A01",
    "MUTHIA DWI ANOM S": "E04",
    "ERNY HENDRIASWATY": "C11",
    "DEVIE SAVITRI YUL": "C14",
    "ADAM SHOFI TARMAD": "D05",
    "RIRIN RESPATIN": "F11",
    "ANNISA NADHIRA SU": "D02",
    "ALBERTUS EKA PURW": "F05",
    "ANDIKA HARRY": "B06",
    "EGI NOPRIANDI": "E10",
    "YANUARI RIZA": "F04",
    "NUR DEWI AFIFAH": "C07",
    "FADHIS ABIPUTRA": "E03",
    "ADES SAPTA WAHYON": "C03",
    "PENNI ARUMDATI": "A02",
    "MUHAMMAD ROLANDO": "C01",
    "RATU CINDY AGNESY": "G04",
    "FEDRIAN FADLY": "C06",
    "MOHAMMAD ADI TRYA": "C13",
    "IBADARROHMAN": "E09",
    "SATRIO UTOMO GUNA": "E07",
    "ANGGA PRAMANA": "G02",
    "NANDA AGUSSAH PUT": "C02",
    "JUHAERAH": "B03",
    "MUKHAMMAD REZA": "E11",
    "FARIS HUMAM JALAL": "G01",
    "FIKI ARI RUSLI": "E05",
    "ADI SETYO PRABOWO": "C05",
    "ALMIRA VANIA": "F06",
    "SARTIKASARI": "E11",
    "DOMPET ANAK BANGS": "C10",
}


def extract_rumah(keterangan):
    """Ekstrak kode rumah dari keterangan transaksi mutasi.
    Pola: Blok C12, IPL C13, C04, B05, E12, G01, dll.
    Return no_rumah (misal C12) atau None.
    """
    if not keterangan:
        return None
    ket = keterangan.upper()
    # Pola: Blok C12 / Blok C 12 / Blok C-12
    m = re.search(r"BLOK\s+([A-G])\s*-?\s*(\d{1,2})", ket)
    if m:
        return f"{m.group(1)}{int(m.group(2)):02d}"
    # Pola: IPL C13 / IPL C 13 / C13 Juni / dll — kode rumah di tengah teks
    m = re.search(r"(?<![A-Z0-9])([A-G])(\d{1,2})(?![0-9])", ket)
    if m:
        return f"{m.group(1)}{int(m.group(2)):02d}"
    # Cek mapping nama pengirim
    for nama, rumah in BANK_NAMA_MAP.items():
        if nama in ket:
            return rumah
    return None


def parse_uang(s):
    """Parse string nominal ke int."""
    try:
        return int(s.replace(".", "").replace(",", ""))
    except Exception:
        return 0




def parse_mutasi_pdf(pdf_bytes, password="08111992"):
    """Parse PDF mutasi BJB ke daftar transaksi."""
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    if doc.needs_pass:
        if not doc.authenticate(password):
            raise ValueError("Password PDF salah")
    lines = []
    for page in doc:
        lines.extend(page.get_text().split("\n"))
    doc.close()

    lines = [l.strip() for l in lines if l.strip()]

    # Ambil periode header
    bulan = ""
    for i, l in enumerate(lines):
        if l.upper().startswith("PERIODE"):
            m = re.search(r"(\d{2})\s+([A-Z]{3})\s+(\d{4})", lines[i+1] if i+1 < len(lines) else "")
            if m:
                bulan = f"{MONTHS.get(m.group(2).upper(), '00')}-{m.group(3)}"
            break

    # Parse transaksi
    transactions = []
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        if not re.match(r"^\d{1,3}$", line):
            i += 1
            continue
        no = int(line)
        if i + 1 >= n:
            break
        m_date = re.match(r"^(\d{2})\s+([A-Z]{3})\s+(\d{4})$", lines[i+1])
        if not m_date:
            i += 1
            continue
        tgl_posting = lines[i+1]
        tgl_valuta = tgl_posting
        j = i + 2
        if j < n and re.match(r"^\d{2}\s+[A-Z]{3}\s+\d{4}$", lines[j]):
            tgl_valuta = lines[j]
            j += 1

        ket_parts = []
        amounts = []
        while j < n:
            l = lines[j]
            if l.upper().startswith(("SALDO AKHIR", "TOTAL", "MUTASI DEBET", "MUTASI KREDIT")):
                break
            if re.match(r"^\d{1,3}$", l) and j + 1 < n and re.match(r"^\d{2}\s+[A-Z]{3}\s+\d{4}$", lines[j+1]):
                break
            if re.match(r"^\d{2}\s+[A-Z]{3}\s+\d{4}$", l) and len(ket_parts) > 0 and amounts:
                break
            m_amount = re.match(r"^(\d{1,3}(?:\.\d{3})+)$", l)
            if m_amount:
                amounts.append(int(l.replace(".", "")))
            else:
                if l and not l.upper().startswith(("NO", "TANGGAL", "MUTASI", "SALDO")):
                    ket_parts.append(l)
            j += 1

        saldo = amounts[-1] if amounts else 0
        debet = kredit = 0
        if len(amounts) >= 2:
            ket_text = " ".join(ket_parts).upper()
            if "TRF KE" in ket_text or "BY TRF" in ket_text or "DEBET" in ket_text or "BIAYA" in ket_text or ket_text.startswith("PAY TOP UP"):
                debet = amounts[-2]
            else:
                kredit = amounts[-2]

        keterangan = re.sub(r"\s+", " ", " ".join(ket_parts)).strip()
        transactions.append({
            "no_urut": no,
            "tanggal_posting": parse_tgl_id(tgl_posting),
            "tanggal_valuta": parse_tgl_id(tgl_valuta),
            "keterangan": keterangan,
            "mutasi_debet": debet,
            "mutasi_kredit": kredit,
            "saldo_akhir": saldo,
        })
        i = j

    return bulan, transactions


# ── Dev Mode ───────────────────────────────────────────────────────
# Collection yang TIDAK ikut dev mode
DEV_EXCLUDE = ['users', 'warga']

def get_collection_name(name: str, dev: bool = False) -> str:
    """Kembalikan nama collection dengan prefix dev_ jika dev=True"""
    if dev and name not in DEV_EXCLUDE:
        return f"dev_{name}"
    return name


def dev_from_request(req) -> bool:
    """Cek apakah request dalam mode dev (dari query param ?dev=1)"""
    return req.args.get('dev') == '1' or req.args.get('dev') == 'true'


# ── PocketBase helper ───────────────────────────────────────────────

def pb_headers(token: str) -> dict:
    return {"Authorization": token, "Content-Type": "application/json"}


def _is_dev_active() -> bool:
    if DEV_MODE:
        return True
    try:
        return (
            request.args.get("dev") in ("1", "true")
            or request.headers.get("X-Dev-Mode", "").lower() in ("1", "true")
        )
    except RuntimeError:
        return False


def _with_dev(path: str) -> str:
    """Tambahkan prefix dev_ pada collection path jika DEV_MODE atau ?dev=1 aktif"""
    if not _is_dev_active():
        return path
    def _repl(m):
        col = m.group(1)
        if col in ("users", "warga", "_superusers") or col.startswith("dev_"):
            return m.group(0)
        return f"collections/dev_{col}{m.group(2)}"
    return re.sub(r'collections/([a-z0-9_]+)(/|$)', _repl, path)


def pb_get(path: str, token: str, **kwargs) -> dict:
    r = requests.get(f"{PB_URL}/api/{_with_dev(path)}", headers=pb_headers(token), params=kwargs)
    r.raise_for_status()
    return r.json()


def pb_post(path: str, token: str, body: dict) -> dict:
    r = requests.post(f"{PB_URL}/api/{_with_dev(path)}", headers=pb_headers(token), json=body)
    r.raise_for_status()
    return r.json()


def pb_patch(path: str, token: str, body: dict) -> dict:
    r = requests.patch(f"{PB_URL}/api/{_with_dev(path)}", headers=pb_headers(token), json=body)
    r.raise_for_status()
    return r.json()


def error_response(msg: str, status: int):
    return {"message": msg, "status": status}, status


def pb_post_multipart(path: str, token: str, data: dict, files: dict) -> dict:
    """POST multipart/form-data ke PocketBase (untuk file upload)."""
    headers = {"Authorization": token}
    r = requests.post(f"{PB_URL}/api/{_with_dev(path)}", headers=headers, data=data, files=files)
    r.raise_for_status()
    return r.json()


def pb_patch_multipart(path: str, token: str, data: dict, files: dict) -> dict:
    """PATCH multipart/form-data ke PocketBase (untuk update file)."""
    headers = {"Authorization": token}
    r = requests.patch(f"{PB_URL}/api/{_with_dev(path)}", headers=headers, data=data, files=files)
    r.raise_for_status()
    return r.json()


def pb_dev_path(collection: str, subpath: str = "", dev: bool = False) -> str:
    """Bangun path API dengan prefix dev_ jika diperlukan
    Contoh: pb_dev_path('tagihan', 'records/xxx', dev=True)
            -> 'collections/dev_tagihan/records/xxx'
    """
    col = get_collection_name(collection, dev)
    if subpath:
        return f"collections/{col}/{subpath}"
    return f"collections/{col}"


# ── Endpoints ───────────────────────────────────────────────────────

# ── Auth ────────────────────────────────────────────────────────

@auth_ns.route("/login")
class AuthLogin(Resource):
    @auth_ns.expect(login_model)
    @auth_ns.response(200, "Login berhasil", login_response)
    @auth_ns.response(401, "Kredensial salah")
    @auth_ns.response(502, "PocketBase error")
    def post(self):
        """Login untuk mendapatkan token Bearer.\n\n
        Return token yang bisa dipakai di semua endpoint dengan header:\n
        `Authorization: <token>`\n
        (atau klik Authorize 🔒 di kanan atas Swagger UI)
        """
        data = request.get_json(silent=True) or {}
        identity = data.get("identity", "").strip()
        password = data.get("password", "").strip()

        if not identity or not password:
            return error_response("identity dan password diperlukan", 400)

        try:
            r = requests.post(f"{PB_URL}/api/collections/users/auth-with-password", json={
                "identity": identity,
                "password": password,
            })
            r.raise_for_status()
            body = r.json()
            return {
                "token": body.get("token", ""),
                "user_id": body.get("record", {}).get("id", ""),
                "name": body.get("record", {}).get("name") or body.get("record", {}).get("username", ""),
                "message": "Login berhasil",
            }, 200
        except requests.HTTPError as e:
            if e.response.status_code == 400:
                log.warning("LOGIN FAILED wrong credentials ip=%s", request.remote_addr)
                return error_response("Nomor HP / Email atau password salah", 401)
            log.error("LOGIN PB_ERROR ip=%s status=%s", request.remote_addr, e.response.status_code)
            return error_response(f"PocketBase error ({e.response.status_code})", 502)
        except Exception as e:
            log.error("LOGIN ERROR ip=%s %s", request.remote_addr, str(e))
            return error_response(str(e), 500)


# ── Tagihan ─────────────────────────────────────────────────────

@tagihan_ns.route("/approve")
class TagihanApprove(Resource):
    @tagihan_ns.expect(approve_model)
    @tagihan_ns.response(200, "Berhasil", approve_response)
    @tagihan_ns.response(400, "Request tidak valid")
    @tagihan_ns.response(401, "Token tidak valid")
    @tagihan_ns.response(502, "PocketBase error")
    def post(self):
        """Approve tagihan → lunas + topup wallet warga + buat transaksi & ledger.

        Header: Authorization = token user pengurus
        Body:   { "tagihan_id": "..." }
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        data = request.get_json(silent=True) or {}
        tagihan_id = data.get("tagihan_id", "").strip()
        if not tagihan_id:
            return error_response("tagihan_id diperlukan", 400)

        try:
            # 1. Get tagihan (expand iuran untuk cek jatuh_tempo)
            tagihan = pb_get(f"collections/tagihan/records/{tagihan_id}", token, expand="iuran")

            # 2. Update tagihan → Lunas
            pb_patch(f"collections/tagihan/records/{tagihan_id}", token, {
                "status_pembayaran": "Lunas",
            })

            warga_id = tagihan.get("warga")
            nominal = tagihan.get("nominal", 0)

            if not warga_id or nominal <= 0:
                return {
                    "success": True,
                    "reference_no": None,
                    "wallet_type": None,
                    "balance_before": None,
                    "balance_after": None,
                    "message": "Tagihan disetujui tanpa topup (nominal 0 atau warga tidak ditemukan)",
                }, 200

            # 3. Semua tagihan → KAS wallet (PERSONAL wallet untuk topup manual)
            # 4. Get warga → user
            warga = pb_get(f"collections/warga/records/{warga_id}", token)
            user_id = warga.get("user")

            # 5. Cari KAS wallet
            wallet_filter = 'wallet_type="KAS"'
            wallet_type = "KAS"

            wallets = pb_get(
                f"collections/wallets/records",
                token,
                filter=wallet_filter,
            )
            wallet_items = wallets.get("items", [])

            if not wallet_items:
                return error_response(
                    f"Wallet {wallet_type} tidak ditemukan"
                    + (f" untuk user {user_id}" if not transfer_ke_kas else ""),
                    400,
                )

            wallet = wallet_items[0]
            # ponytail: PocketBase v0.39 rejects balance=0 → sentinel 0.01
            raw_before = wallet.get("balance", 0) or 0       # simpanan DB (0.01 sentinel)
            real_before = 0 if raw_before < 1 else raw_before # bersihkan sentinel
            real_after = real_before + nominal

            # 6. Update wallet balance (simpan bersih, kecuali <1 → sentinel)
            new_balance = 0.01 if real_after < 1 else real_after
            pb_patch(f"collections/wallets/records/{wallet['id']}", token, {
                "balance": new_balance,
            })

            # 7. Create TOPUP transaction
            now_iso = datetime.now(timezone.utc).isoformat()
            ref_no = "TRX-" + now_iso[:10].replace("-", "") + "-" + uuid.uuid4().hex[:4].upper()

            trx = pb_post(f"collections/transactions/records", token, {
                "reference_no": ref_no,
                "type": "TOPUP",
                "status": "SUCCESS",
                "to_wallet": wallet["id"],
                "amount": nominal,
                "fee": 0,
                "net_amount": nominal,
                "note": f"Auto topup dari tagihan #{tagihan_id} → {wallet_type}",
                "created_by": _get_user_id(token) or "",
            })

            # 8. Create ledger entry (PB reject 0 → simpan raw/sentinel)
            pb_post(f"collections/ledgers/records", token, {
                "wallet": wallet["id"],
                "transaction": trx["id"],
                "entry_type": "CREDIT",
                "amount": nominal,
                "balance_before": raw_before,
                "balance_after": raw_before + nominal,
            })

            return {
                "success": True,
                "reference_no": ref_no,
                "wallet_type": wallet_type,
                "balance_before": real_before,
                "balance_after": real_after,
                "message": f"Tagihan disetujui, topup ke wallet {wallet_type} berhasil",
            }, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            msg = e.response.text[:200]
            log.error("APPROVE FAILED tagihan=%s pb_error_code=%s", tagihan_id, status)
            return error_response(f"PocketBase error ({status}): {msg}", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("APPROVE ERROR tagihan=%s %s", tagihan_id, str(e))
            return error_response(str(e), 500)


# ── Tagihan Tambah Lampiran (dari halaman Tagihan) ──

tagihan_lampiran_upload_response = api.model("TagihanLampiranUploadResponse", {
    "success": fields.Boolean,
    "lampiran_id": fields.String(description="ID record lampiran"),
    "message": fields.String,
})

tagihan_lampiran_upload_parser = reqparse.RequestParser(bundle_errors=True)
tagihan_lampiran_upload_parser.add_argument(
    "tagihan_id", type=str, required=True,
    location="form",
    help="ID tagihan",
)
tagihan_lampiran_upload_parser.add_argument(
    "file_bukti", type=type(open), required=True,
    location="files",
    help="File bukti pembayaran (Gambar/PDF, max ~10MB)",
)


@tagihan_ns.route("/tambah-lampiran")
class TagihanTambahLampiran(Resource):
    @tagihan_ns.expect(tagihan_lampiran_upload_parser)
    @tagihan_ns.response(200, "Berhasil", tagihan_lampiran_upload_response)
    @tagihan_ns.response(400, "Request tidak valid")
    @tagihan_ns.response(401, "Token tidak valid")
    @tagihan_ns.response(502, "PocketBase error")
    def post(self):
        """Upload lampiran untuk tagihan tertentu (1-to-1 dengan iuran tagihan).

        Menerima multipart/form-data:
        - tagihan_id (string): ID tagihan
        - file_bukti (file): Gambar/PDF

        Membuat lampiran + update tagihan (link lampiran + status Menunggu Konfirmasi).
        Header: Authorization = token pengurus
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        tagihan_id = request.form.get("tagihan_id", "").strip()
        file = request.files.get("file_bukti")

        client_ip = request.remote_addr or "unknown"

        if not tagihan_id:
            return error_response("tagihan_id diperlukan", 400)
        if not file:
            return error_response("file_bukti diperlukan", 400)

        try:
            # 1. Ambil data tagihan (expand iuran + warga)
            tagihan = pb_get(f"collections/tagihan/records/{tagihan_id}", token, expand="iuran,warga")
            warga_id = tagihan.get("warga")
            iuran_id = tagihan.get("iuran")
            iuran_data = (tagihan.get("expand") or {}).get("iuran") or {}
            warga_data = (tagihan.get("expand") or {}).get("warga") or {}

            if not warga_id or not iuran_id:
                return error_response("Tagihan tidak memiliki warga atau iuran", 400)

            no_rumah = warga_data.get("no_rumah", "")

            log.info(
                "TAMBAH_LAMPIRAN tagihan=%s warga=%s iuran=%s file=%s ip=%s",
                tagihan_id, warga_id, iuran_id, file.filename, client_ip,
            )

            # 2. Generate ID lampiran
            lampiran_id = _generate_id()

            # 3. Upload file → create lampiran
            pb_form = [
                ("id", lampiran_id),
                ("warga", warga_id),
                ("iuran", iuran_id),
                ("approval", "false"),
            ]
            pb_files = {"file_bukti": (file.filename, file.stream, file.content_type)}

            headers = {"Authorization": token}
            r = requests.post(
                f"{PB_URL}/api/{_with_dev('collections/lampiran/records')}",
                headers=headers,
                data=pb_form,
                files=pb_files,
            )
            r.raise_for_status()

            # 4. Update tagihan: link lampiran + set status menunggu konfirmasi
            pb_patch(f"collections/tagihan/records/{tagihan_id}", token, {
                "lampiran": lampiran_id,
                "status_pembayaran": "Menunggu Konfirmasi",
            })

            # 5. Catat log aktivitas
            kode_iuran = iuran_data.get("kode", iuran_id)
            log_detail = (
                f"Tujuan Koleksi: lampiran\n"
                f"ID Record: {lampiran_id}\n"
                f"Oleh: Pengurus untuk Warga {no_rumah}\n"
                f"Waktu: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S')}\n"
                f"Keterangan: Iuran {kode_iuran} (via tambah lampiran tagihan)"
            )
            try:
                pb_post("collections/aktivitas_warga/records", token, {
                    "warga": warga_id,
                    "aktivitas": "Upload Bukti Pembayaran (oleh Pengurus)",
                    "detail": log_detail,
                })
            except requests.HTTPError:
                pass

            log.info(
                "TAMBAH_LAMPIRAN SUCCESS tagihan=%s lampiran=%s file=%s",
                tagihan_id, lampiran_id, file.filename,
            )
            return {
                "success": True,
                "lampiran_id": lampiran_id,
                "message": "Lampiran berhasil ditambahkan",
            }, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            msg = e.response.text[:200]
            log.error("TAMBAH_LAMPIRAN FAILED tagihan=%s pb_error=%s", tagihan_id, status)
            return error_response(f"PocketBase error ({status}): {msg}", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("TAMBAH_LAMPIRAN ERROR tagihan=%s %s", tagihan_id, str(e))
            return error_response(str(e), 500)


# ── Iuran Upload Bukti ────────────────────────────

iuran_available_response = api.model("IuranAvailableResponse", {
    "success": fields.Boolean,
    "items": fields.List(fields.Nested(api.model("IuranItem", {
        "id": fields.String,
        "kode": fields.String,
        "nominal": fields.Float,
        "keterangan": fields.String(description="Deskripsi iuran"),
        "jatuh_tempo": fields.String(description="ISO date"),
    }))),
    "total": fields.Integer,
    "message": fields.String,
})

iuran_upload_response = api.model("IuranUploadResponse", {
    "success": fields.Boolean,
    "lampiran_id": fields.String(description="ID record lampiran"),
    "tagihan_count": fields.Integer(description="Jumlah tagihan dibuat/diupdate"),
    "message": fields.String,
})


def _generate_id() -> str:
    """Generate 15-char alphanumeric ID untuk PocketBase."""
    import random
    import string
    chars = string.ascii_lowercase + string.digits
    return ''.join(random.choices(chars, k=15))


@iuran_ns.route("/available")
class IuranAvailable(Resource):
    @iuran_ns.doc(params={
        "warga_id": {
            "description": "ID warga",
            "type": "string",
            "required": True,
            "in": "query",
        },
    })
    @iuran_ns.response(200, "Berhasil", iuran_available_response)
    @iuran_ns.response(400, "Request tidak valid")
    @iuran_ns.response(401, "Token tidak valid")
    @iuran_ns.response(502, "PocketBase error")
    def get(self):
        """Daftar iuran tersedia (belum dibayar) untuk warga.

        Filter otomatis iuran yg sudah punya tagihan (status apa pun).
        Header: Authorization = token user

        ### Contoh response:
        ```json
        {
          "success": true,
          "items": [
            {
              "id": "iuran01",
              "kode": "IPL-06-26",
              "nominal": 170000,
              "keterangan": "Iuran Juni 2026",
              "jatuh_tempo": "2026-06-20T00:00:00.000Z"
            }
          ],
          "total": 1,
          "message": "1 iuran tersedia"
        }
        ```
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        warga_id = request.args.get("warga_id", "").strip()
        if not warga_id:
            return error_response("warga_id diperlukan", 400)

        try:
            # 1. Ambil semua iuran
            all_iuran = pb_get(
                "collections/iuran/records",
                token,
                sort="kode",
                perPage=200,
            )
            iuran_items = all_iuran.get("items", [])

            # 2. Ambil tagihan existing warga ini
            existing_tagihan = pb_get(
                "collections/tagihan/records",
                token,
                filter=f'warga="{warga_id}"',
                perPage=200,
            )
            tagihan_items = existing_tagihan.get("items", [])

            # 3. Filter: skip iuran yg sdh ada tagihan (status apa pun)
            paid_iuran_ids = set(
                t["iuran"] for t in tagihan_items
                if t.get("iuran")
            )

            available = [
                i for i in iuran_items
                if i["id"] not in paid_iuran_ids
            ]

            log.info(
                "IURAN_AVAILABLE warga=%s total=%d available=%d",
                warga_id, len(iuran_items), len(available),
            )

            return {
                "success": True,
                "items": available,
                "total": len(available),
                "message": f"{len(available)} iuran tersedia",
            }, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            msg = e.response.text[:200]
            log.error("IURAN_AVAILABLE FAILED warga=%s pb_error=%s", warga_id, status)
            return error_response(f"PocketBase error ({status}): {msg}", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("IURAN_AVAILABLE ERROR warga=%s %s", warga_id, str(e))
            return error_response(str(e), 500)


@iuran_ns.route("/upload-bukti")
class IuranUploadBukti(Resource):
    @iuran_ns.expect(upload_parser)
    @iuran_ns.response(200, "Berhasil", iuran_upload_response)
    @iuran_ns.response(400, "Request tidak valid")
    @iuran_ns.response(401, "Token tidak valid")
    @iuran_ns.response(502, "PocketBase error")
    def post(self):
        """Upload bukti pembayaran iuran.

        Menerima multipart/form-data:
        - warga_id (string): ID warga
        - iuran_ids[] (array): satu atau lebih ID iuran
        - file_bukti (file): Gambar/PDF

        Membuat/update lampiran + tagihan + log aktivitas.
        Header: Authorization = token user

        ### 🔍 Contoh (gunakan Swagger "Try it out"):
        **warga_id**: `9wu3x7k2m1n4v5p6`  
        **iuran_ids[]**: `8abc123def456gh` (kirim 1 atau lebih)  
        **file_bukti**: pilih file gambar/PDF  

        **Response success:**
        ```json
        {
          "success": true,
          "lampiran_id": "m2n5b7k9x1w3p4q6",
          "tagihan_count": 2,
          "message": "Bukti pembayaran berhasil diupload"
        }
        ```
        """
        token = request.headers.get("Authorization", "")
        if not token:
            log.warning("UPLOAD REJECTED: no Authorization header")
            return error_response("Header Authorization diperlukan", 401)

        warga_id = request.form.get("warga_id", "").strip()
        iuran_ids = request.form.getlist("iuran_ids[]")
        file = request.files.get("file_bukti")

        # ── Log incoming request ──
        client_ip = request.remote_addr or "unknown"
        user_agent = request.headers.get("User-Agent", "unknown")[:120]
        log.info(
            "UPLOAD INCOMING ip=%s ua=%s warga=%s iuran=%s file=%s size=%s type=%s",
            client_ip, user_agent, warga_id, iuran_ids,
            file.filename if file else "NONE",
            file.content_length if file and file.content_length else "?",
            file.content_type if file else "NONE",
        )

        if not warga_id:
            log.warning("UPLOAD REJECTED: missing warga_id ip=%s", client_ip)
            return error_response("warga_id diperlukan", 400)
        if not iuran_ids:
            log.warning("UPLOAD REJECTED: missing iuran_ids[] ip=%s warga=%s", client_ip, warga_id)
            return error_response("iuran_ids[] diperlukan", 400)
        if not file:
            log.warning("UPLOAD REJECTED: missing file_bukti ip=%s warga=%s", client_ip, warga_id)
            return error_response("file_bukti diperlukan", 400)

        try:
            # ── CEK DUPLIKAT: iuran yg sudah ada tagihan (pending/lunas) ──
            existing_tagihan = pb_get(
                "collections/tagihan/records",
                token,
                filter=f'warga="{warga_id}"',
                perPage=200,
            )
            existing_items = existing_tagihan.get("items", [])
            paid_iuran_ids = set(
                t["iuran"] for t in existing_items
                if t.get("iuran") and t.get("status_pembayaran") in ("Menunggu Konfirmasi", "Lunas")
            )

            # Filter iuran_ids: skip yg sudah ada tagihan lunas/pending
            filtered_iuran_ids = [iid for iid in iuran_ids if iid not in paid_iuran_ids]
            skipped_ids = [iid for iid in iuran_ids if iid in paid_iuran_ids]

            if not filtered_iuran_ids:
                log.warning(
                    "UPLOAD REJECTED all iuran already paid ip=%s warga=%s iuran=%s",
                    client_ip, warga_id, iuran_ids,
                )
                return error_response(
                    "Semua iuran yang dipilih sudah memiliki tagihan (lunas/menunggu konfirmasi)",
                    400,
                )

            if skipped_ids:
                log.info(
                    "UPLOAD skip paid iuran ip=%s warga=%s skipped=%s",
                    client_ip, warga_id, skipped_ids,
                )

            # 1. Ambil data warga untuk no_rumah
            warga = pb_get(f"collections/warga/records/{warga_id}", token)
            no_rumah = warga.get("no_rumah", "")
            log.info("UPLOAD warga data no_rumah=%s id=%s", no_rumah, warga_id)

            # 2. Dapatkan daftar iuran untuk nominal & kode
            iuran_map = {}
            for iid in iuran_ids:
                try:
                    i = pb_get(f"collections/iuran/records/{iid}", token)
                    iuran_map[iid] = i
                except requests.HTTPError:
                    pass  # skip invalid iuran

            # 3. Generate ID lampiran
            lampiran_id = _generate_id()

            # 4. Upload file → create lampiran
            # PB accepts repeated form keys for relations
            pb_form = [("id", lampiran_id), ("warga", warga_id), ("approval", "false")]
            for iid in filtered_iuran_ids:
                pb_form.append(("iuran", iid))

            pb_files = {"file_bukti": (file.filename, file.stream, file.content_type)}

            # Forward to PocketBase
            headers = {"Authorization": token}
            r = requests.post(
                f"{PB_URL}/api/{_with_dev('collections/lampiran/records')}",
                headers=headers,
                data=pb_form,
                files=pb_files,
            )
            r.raise_for_status()

            # 5. Loop tiap iuran → cari/buat tagihan, link lampiran
            tagihan_count = 0
            for iuran_id in filtered_iuran_ids:
                iuran_data = iuran_map.get(iuran_id, {})
                nominal = iuran_data.get("nominal", 0)
                jatuh_tempo = iuran_data.get("jatuh_tempo", "")

                # Cari tagihan existing
                existing = pb_get(
                    "collections/tagihan/records",
                    token,
                    filter=f'warga="{warga_id}" && iuran="{iuran_id}"',
                    perPage=1,
                )
                existing_items = existing.get("items", [])

                if existing_items:
                    # Update existing tagihan
                    tag = existing_items[0]
                    pb_patch(f"collections/tagihan/records/{tag['id']}", token, {
                        "lampiran": lampiran_id,
                        "status_pembayaran": "Menunggu Konfirmasi",
                    })
                else:
                    # Buat tagihan baru — biarkan PB auto-generate ID
                    pb_post("collections/tagihan/records", token, {
                        "warga": warga_id,
                        "iuran": iuran_id,
                        "nominal": nominal,
                        "jatuh_tempo": jatuh_tempo or datetime.now(timezone.utc).isoformat(),
                        "status_pembayaran": "Menunggu Konfirmasi",
                        "lampiran": lampiran_id,
                    })
                tagihan_count += 1

            # 6. Catat log aktivitas
            iuran_codes = []
            for iid in filtered_iuran_ids:
                i = iuran_map.get(iid, {})
                iuran_codes.append(i.get("kode", iid))

            log_detail = (
                f"Tujuan Koleksi: lampiran\n"
                f"ID Record: {lampiran_id}\n"
                f"Oleh: Warga {no_rumah}\n"
                f"Waktu: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S')}\n"
                f"Keterangan: Iuran {', '.join(iuran_codes)}"
            )

            try:
                pb_post("collections/aktivitas_warga/records", token, {
                    "warga": warga_id,
                    "aktivitas": "Upload Bukti Pembayaran",
                    "detail": log_detail,
                })
            except requests.HTTPError:
                pass  # log gagal bukan fatal

            log.info(
                "UPLOAD SUCCESS ip=%s warga=%s no_rumah=%s iuran=%s lampiran=%s file=%s tagihan_count=%s skipped=%s",
                client_ip, warga_id, no_rumah, filtered_iuran_ids, lampiran_id,
                file.filename, tagihan_count, skipped_ids,
            )
            return {
                "success": True,
                "lampiran_id": lampiran_id,
                "tagihan_count": tagihan_count,
                "message": "Bukti pembayaran berhasil diupload",
            }, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            msg = e.response.text[:200]
            log.error("UPLOAD FAILED ip=%s warga=%s iuran=%s file=%s pb_error_code=%s pb_msg=%s",
                      client_ip, warga_id, iuran_ids, file.filename, status, msg)
            return error_response(f"PocketBase error ({status}): {msg}", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("UPLOAD FAILED ip=%s warga=%s iuran=%s file=%s error=%s",
                      client_ip, warga_id, iuran_ids, file.filename, str(e))
            return error_response(str(e), 500)


@tagihan_ns.route("/generate")
@tagihan_ns.route("/generate/<path:iuran_id>")
@tagihan_ns.route("/generate/<path:iuran_id>/<path:warga_id>")
class TagihanGenerate(Resource):
    @tagihan_ns.doc(params={
        "iuran_id": {
            "description": "ID iuran. Kosongkan → auto-detect bulan ini",
            "type": "string",
            "required": False,
        },
        "warga_id": {
            "description": "ID warga. Kosongkan → semua warga",
            "type": "string",
            "required": False,
        },
    })
    @tagihan_ns.response(200, "Berhasil")
    @tagihan_ns.response(400, "Request tidak valid")
    @tagihan_ns.response(401, "Token tidak valid")
    @tagihan_ns.response(502, "PocketBase error")
    def post(self, iuran_id=None, warga_id=None):
        """Generate tagihan untuk warga aktif.

        **3 cara panggil (semua POST):**

        ---
        **1. Auto – semua iuran bulan ini + semua warga**
        ```
        POST /v1/tagihan/generate
        ```
        Cari iuran dgn `jatuh_tempo` bulan berjalan, generate tagihan untuk semua warga.

        ---
        **2. Iuran tertentu + semua warga**
        ```
        POST /v1/tagihan/generate/IURAN_ID
        ```
        Contoh: `POST /v1/tagihan/generate/abc123def456`

        ---
        **3. Iuran tertentu + warga tertentu**
        ```
        POST /v1/tagihan/generate/IURAN_ID/WARGA_ID
        ```
        Contoh: `POST /v1/tagihan/generate/abc123def456/xyz789uvw`

        ---
        **Response:**
        ```json
        {
          "success": true,
          "total_created": 10,
          "total_skipped": 2,
          "total_errors": 0,
          "created": [{"warga":"...","iuran":"...","nominal":50000}],
          "skipped": [{"warga":"...","iuran":"...","reason":"duplicate"}],
          "errors": []
        }
        ```

        Header: **Authorization: &lt;token&gt;** (token superuser/pengurus)
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        try:
            now = datetime.now(timezone.utc)
            month_prefix = now.strftime("%Y-%m")  # "2026-06"

            # ── 1. Tentukan iuran ──
            iuran_list = []
            if iuran_id:
                # single iuran by ID
                iuran = pb_get(f"collections/iuran/records/{iuran_id}", token)
                iuran_list = [iuran]
            else:
                # cari iuran where jatuh_tempo starts with YYYY-MM
                # filter: jatuh_tempo~'2026-06'
                result = pb_get(
                    "collections/iuran/records",
                    token,
                    filter=f'jatuh_tempo~"{month_prefix}"',
                )
                iuran_list = result.get("items", [])

            if not iuran_list:
                return error_response(
                    f"Iuran tidak ditemukan" +
                    (f" (id: {iuran_id})" if iuran_id else f" untuk bulan {month_prefix}"),
                    400,
                )

            # ── 2. Tentukan warga ──
            warga_list = []
            if warga_id:
                warga = pb_get(f"collections/warga/records/{warga_id}", token)
                warga_list = [warga]
            else:
                result = pb_get(
                    "collections/warga/records",
                    token,
                    sort="no_rumah",
                    perPage=200,
                )
                # Semua warga dianggap aktif (tidak ada kolom is_active)
                warga_list = result.get("items", [])

            if not warga_list:
                return error_response(
                    f"Warga tidak ditemukan" +
                    (f" (id: {warga_id})" if warga_id else ""),
                    400,
                )

            # ── 3. Generate tagihan ──
            created = []
            skipped = []
            errors = []

            for iuran in iuran_list:
                iuran_id_val = iuran["id"]
                nominal = iuran.get("nominal", 0)
                jatuh_tempo = iuran.get("jatuh_tempo", "")

                for warga in warga_list:
                    warga_id_val = warga["id"]

                    # Cek duplikat: sudah ada tagihan dengan warga+iuran yg sama
                    existing = pb_get(
                        "collections/tagihan/records",
                        token,
                        filter=f'warga="{warga_id_val}" && iuran="{iuran_id_val}"',
                        perPage=1,
                    )
                    if existing.get("totalItems", 0) > 0:
                        skipped.append({
                            "warga": warga_id_val,
                            "iuran": iuran_id_val,
                            "reason": "duplicate",
                        })
                        continue

                    # Buat tagihan baru — biarkan PB auto-generate ID
                    try:
                        pb_post("collections/tagihan/records", token, {
                            "warga": warga_id_val,
                            "iuran": iuran_id_val,
                            "nominal": nominal,
                            "jatuh_tempo": jatuh_tempo,
                            "status_pembayaran": "Belum Dibayar",
                        })
                        created.append({
                            "warga": warga_id_val,
                            "iuran": iuran_id_val,
                            "nominal": nominal,
                        })
                    except requests.HTTPError as e:
                        errors.append({
                            "warga": warga_id_val,
                            "iuran": iuran_id_val,
                            "error": e.response.text[:150],
                        })

            return {
                "success": True,
                "total_created": len(created),
                "total_skipped": len(skipped),
                "total_errors": len(errors),
                "created": created,
                "skipped": skipped,
                "errors": errors,
            }, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            msg = e.response.text[:200]
            log.error("GENERATE FAILED iuran=%s warga=%s pb_error_code=%s", iuran_id, warga_id or "all", status)
            return error_response(f"PocketBase error ({status}): {msg}", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("GENERATE ERROR iuran=%s warga=%s %s", iuran_id, warga_id or "all", str(e))
            return error_response(str(e), 500)


# ── Payout ─────────────────────────────────────────────────────

payout_submit_model = api.model("PayoutSubmitRequest", {
    "nominal": fields.Float(
        required=True,
        description="Jumlah pengajuan (min Rp 1.000)",
        example=50000,
    ),
    "jenis": fields.String(
        required=True,
        description="Jenis: Bank atau E-Wallet",
        example="Bank",
        enum=["Bank", "E-Wallet"],
    ),
    "bank": fields.String(
        required=True,
        description="Nama Bank / Wallet",
        example="BCA",
    ),
    "no_rekening": fields.String(
        required=True,
        description="Nomor rekening / wallet ID",
        example="1234567890",
    ),
    "atas_nama": fields.String(
        required=True,
        description="Nama pemilik rekening",
        example="John Doe",
    ),
    "keterangan_warga": fields.String(
        required=False,
        description="Alasan pengajuan",
        example="Pembelian alat kebersihan lingkungan",
    ),
})

payout_approve_model = api.model("PayoutApproveRequest", {
    "keterangan_pengurus": fields.String(
        required=False,
        description="Catatan pengurus",
        example="Sudah diverifikasi, silakan dicairkan",
    ),
})

payout_reject_model = api.model("PayoutRejectRequest", {
    "keterangan_pengurus": fields.String(
        required=True,
        description="Alasan penolakan",
        example="Bukti tidak lengkap, harap upload ulang",
    ),
})

payout_response = api.model("PayoutResponse", {
    "success": fields.Boolean,
    "payout_id": fields.String,
    "message": fields.String,
})

payout_list_response = api.model("PayoutListResponse", {
    "success": fields.Boolean,
    "items": fields.List(fields.Raw),
    "total": fields.Integer,
})

payout_submit_parser = reqparse.RequestParser(bundle_errors=True)
payout_submit_parser.add_argument(
    "nominal", type=float, required=True, location="form",
    help="Jumlah pengajuan (min Rp 1.000)",
)
payout_submit_parser.add_argument(
    "jenis", type=str, required=True, location="form",
    choices=["Bank", "E-Wallet"],
    help="Jenis: Bank / E-Wallet",
)
payout_submit_parser.add_argument(
    "bank", type=str, required=True, location="form",
    help="Nama Bank / Wallet",
)
payout_submit_parser.add_argument(
    "no_rekening", type=str, required=True, location="form",
    help="Nomor rekening / wallet ID",
)
payout_submit_parser.add_argument(
    "atas_nama", type=str, required=True, location="form",
    help="Nama pemilik rekening",
)
payout_submit_parser.add_argument(
    "keterangan_warga", type=str, required=False, location="form",
    help="Alasan pengajuan",
)
payout_submit_parser.add_argument(
    "lampiran_warga", type=type(open), required=False, location="files",
    help="File bukti/foto (Gambar/PDF, max 5MB)",
)


@payout_ns.route("/submit")
class PayoutSubmit(Resource):
    @payout_ns.expect(payout_submit_parser)
    @payout_ns.response(200, "Berhasil", payout_response)
    @payout_ns.response(400, "Request tidak valid")
    @payout_ns.response(401, "Token tidak valid")
    @payout_ns.response(502, "PocketBase error")
    def post(self):
        """Ajukan pembayaran baru.

        Menerima multipart/form-data:

        **Klaim Warga:**
        - tipe=Klaim Warga, nominal, jenis, bank, no_rekening, atas_nama (wajib)
        - keterangan_warga (opsional), lampiran_warga (file opsional)

        **Pengeluaran Kas (hanya pengurus):**
        - tipe=Pengeluaran Kas, nominal, keterangan_pengurus (wajib), lampiran_pengurus (wajib)
        - Langsung Dibayar, KAS otomatis berkurang

        Header: Authorization = token user
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        tipe = request.form.get("tipe", "Klaim Warga").strip()
        nominal = request.form.get("nominal", type=float)

        if not nominal or nominal < 1000:
            return error_response("Nominal minimal Rp 1.000", 400)

        if tipe == "Pengeluaran Kas":
            return self._handle_pengeluaran_kas(token, nominal, request)
        else:
            return self._handle_klaim_warga(token, nominal, request)

    def _handle_klaim_warga(self, token, nominal, request):
        """Handle Klaim Warga - membutuhkan data rekening bank/wallet"""
        jenis = request.form.get("jenis", "").strip()
        bank = request.form.get("bank", "").strip()
        no_rekening = request.form.get("no_rekening", "").strip()
        atas_nama = request.form.get("atas_nama", "").strip()
        keterangan_warga = request.form.get("keterangan_warga", "").strip()
        file = request.files.get("lampiran_warga")

        if not jenis or jenis not in ("Bank", "E-Wallet"):
            return error_response("Jenis harus Bank atau E-Wallet", 400)
        if not bank:
            return error_response("Nama bank/wallet diperlukan", 400)
        if not no_rekening:
            return error_response("No rekening diperlukan", 400)
        if not atas_nama:
            return error_response("Atas nama diperlukan", 400)

        try:
            warga_id = _get_warga_id(token)
            if not warga_id:
                return error_response("Warga tidak ditemukan untuk user ini", 400)

            payout_id = _generate_id()
            pb_data = [
                ("id", payout_id), ("warga", warga_id),
                ("tipe", "Klaim Warga"),
                ("nominal", str(nominal)),
                ("jenis", jenis), ("bank", bank),
                ("no_rekening", no_rekening), ("atas_nama", atas_nama),
                ("status", "Menunggu Konfirmasi"),
            ]
            if keterangan_warga:
                pb_data.append(("keterangan_warga", keterangan_warga))

            pb_files = {}
            if file:
                pb_files["lampiran_warga"] = (file.filename, file.stream, file.content_type)

            headers = {"Authorization": token}
            r = requests.post(f"{PB_URL}/api/{_with_dev('collections/payout/records')}", headers=headers,
                data=pb_data, files=pb_files if pb_files else None)
            r.raise_for_status()

            try:
                pb_post("collections/aktivitas_warga/records", token, {
                    "warga": warga_id,
                    "aktivitas": "Pengajuan pembayaran dana",
                    "detail": f"Pengajuan pembayaran Rp {nominal:,.0f} - {bank} {no_rekening} a.n. {atas_nama}",
                })
            except requests.HTTPError:
                pass

            log.info("PAYOUT SUBMIT (klaim) warga=%s nominal=%s", warga_id, nominal)
            return {"success": True, "payout_id": payout_id, "message": "Pengajuan pembayaran berhasil dikirim"}, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            msg = e.response.text[:200]
            log.error("PAYOUT SUBMIT FAILED warga=%s pb_error=%s", warga_id, status)
            return error_response(f"PocketBase error ({status}): {msg}", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("PAYOUT SUBMIT ERROR %s", str(e))
            return error_response(str(e), 500)

    def _handle_pengeluaran_kas(self, token, nominal, request):
        """Handle Pengeluaran Kas - langsung bayar, KAS berkurang"""
        keterangan = request.form.get("keterangan_pengurus", "").strip()
        file = request.files.get("lampiran_pengurus")

        if not keterangan:
            return error_response("Deskripsi pengeluaran diperlukan", 400)
        if not file:
            return error_response("Lampiran bukti pengeluaran diperlukan", 400)

        try:
            warga_id = _get_warga_id(token)
            if not warga_id:
                return error_response("User tidak terdaftar sebagai warga", 400)

            warga = pb_get(f"collections/warga/records/{warga_id}", token)
            if not warga.get("pengurus", False):
                return error_response("Hanya pengurus yang dapat input Pengeluaran Kas", 403)

            now_iso = datetime.now(timezone.utc).isoformat()

            # ===== 1. Cari KAS wallet =====
            kas_resp = pb_get("collections/wallets/records", token, filter='wallet_type="KAS"', perPage=1)
            kas_items = kas_resp.get("items", [])
            if not kas_items:
                return error_response("KAS wallet tidak ditemukan", 400)

            kas_wallet = kas_items[0]
            kas_id = kas_wallet["id"]
            balance_before = kas_wallet.get("balance", 0) or 0

            if balance_before < nominal:
                return error_response(f"Saldo KAS tidak cukup (Rp {balance_before:,} < Rp {nominal:,})", 400)

            balance_after = balance_before - nominal
            user_id = _get_user_id(token)
            payout_id = _generate_id()
            ref_no = "KAS-" + now_iso[:10].replace("-", "") + "-" + uuid.uuid4().hex[:4].upper()

            # ===== 2. Buat payout record (langsung Dibayar) =====
            pb_data = [
                ("id", payout_id), ("warga", warga_id),
                ("tipe", "Pengeluaran Kas"),
                ("nominal", str(nominal)),
                ("keterangan_pengurus", keterangan),
                ("status", "Dibayar"),
                ("tanggal_disetujui", now_iso),
                ("tanggal_dibayar", now_iso),
            ]
            pb_files = {}
            if file:
                pb_files["lampiran_pengurus"] = (file.filename, file.stream, file.content_type)

            headers = {"Authorization": token}
            r = requests.post(f"{PB_URL}/api/{_with_dev('collections/payout/records')}", headers=headers,
                data=pb_data, files=pb_files if pb_files else None)
            r.raise_for_status()

            # ===== 3. Update KAS wallet balance =====
            pb_patch(f"collections/wallets/records/{kas_id}", token, {"balance": balance_after})
            log.info("KAS EXPENSE: wallet updated %s -> %s", balance_before, balance_after)

            # ===== 4. Buat transaksi PENGELUARAN =====
            trx = pb_post("collections/transactions/records", token, {
                "reference_no": ref_no,
                "type": "PENGELUARAN",
                "status": "SUCCESS",
                "from_wallet": kas_id,
                "amount": nominal,
                "fee": 0,
                "net_amount": nominal,
                "note": f"Pengeluaran Kas: {keterangan[:50]} ({ref_no})",
                "created_by": user_id or "",
            })
            trx_id = trx["id"]
            log.info("KAS EXPENSE: transaction created %s", ref_no)

            # ===== 5. Buat ledger entry =====
            pb_post("collections/ledgers/records", token, {
                "wallet": kas_id,
                "transaction": trx_id,
                "entry_type": "DEBIT",
                "amount": nominal,
                "balance_before": balance_before,
                "balance_after": balance_after,
            })
            log.info("KAS EXPENSE: ledger DEBIT created")

            # ===== 6. Catat aktivitas =====
            try:
                pb_post("collections/aktivitas_warga/records", token, {
                    "warga": warga_id,
                    "aktivitas": "Pengeluaran Kas",
                    "detail": f"Pengeluaran Kas: {keterangan[:60]} - Rp {nominal:,.0f} ({ref_no})",
                })
            except requests.HTTPError:
                pass

            log.info("KAS EXPENSE: DONE - %s", ref_no)
            return {"success": True, "payout_id": payout_id, "message": "Pengeluaran Kas berhasil. Saldo KAS otomatis berkurang."}, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            msg = e.response.text[:200]
            log.error("KAS EXPENSE FAILED pb_error=%s", status)
            return error_response(f"PocketBase error ({status}): {msg}", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("KAS EXPENSE ERROR %s", str(e))
            return error_response(str(e), 500)


@payout_ns.route("/list")
class PayoutList(Resource):
    @payout_ns.response(200, "Berhasil", payout_list_response)
    @payout_ns.response(401, "Token tidak valid")
    def get(self):
        """Daftar pengajuan payout.

        - Warga biasa: hanya pengajuannya sendiri
        - Pengurus: semua pengajuan

        Query params: status (opsional), page, perPage
        Header: Authorization = token user
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        page = request.args.get("page", 1, type=int)
        perPage = request.args.get("perPage", 50, type=int)
        status_filter = request.args.get("status", "").strip()

        try:
            warga_id = _get_warga_id(token)
            if not warga_id:
                return {"success": True, "items": [], "total": 0}

            warga = pb_get(f"collections/warga/records/{warga_id}", token)
            is_pengurus = warga.get("pengurus", False)

            filters = []
            if not is_pengurus:
                filters.append(f'warga="{warga_id}"')
            if status_filter:
                filters.append(f'status="{status_filter}"')

            params = {
                "sort": "-tanggal_diajukan",
                "expand": "warga",
                "page": page,
                "perPage": perPage,
            }
            if filters:
                params["filter"] = " && ".join(filters)

            result = pb_get("collections/payout/records", token, **params)

            return {
                "success": True,
                "items": result.get("items", []),
                "total": result.get("totalItems", 0),
            }, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            return error_response(f"PocketBase error ({status})", 502 if status >= 500 else 400)
        except Exception as e:
            return error_response(str(e), 500)


@payout_ns.route("/<payout_id>/approve")
class PayoutApprove(Resource):
    @payout_ns.expect(payout_approve_model)
    @payout_ns.response(200, "Berhasil", payout_response)
    @payout_ns.response(400, "Request tidak valid")
    @payout_ns.response(401, "Token tidak valid")
    @payout_ns.response(502, "PocketBase error")
    def post(self, payout_id):
        """Setujui pengajuan payout (ubah status jadi Disetujui).

        Pengurus dapat memberi keterangan (opsional).
        Setelah disetujui, pengurus akan membayar manual lalu
        menggunakan endpoint /bayar untuk menandai sudah dibayar.

        Header: Authorization = token pengurus
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        data = request.get_json(silent=True) or {}
        keterangan = data.get("keterangan_pengurus", "").strip()

        try:
            # Validasi: hanya pengurus yang bisa approve
            warga_id = _get_warga_id(token)
            if not warga_id:
                return error_response("User tidak terdaftar sebagai warga", 400)

            warga = pb_get(f"collections/warga/records/{warga_id}", token)
            if not warga.get("pengurus", False):
                return error_response("Hanya pengurus yang dapat menyetujui payout", 403)

            # Get existing payout
            payout = pb_get(f"collections/payout/records/{payout_id}", token)
            if payout.get("status") != "Menunggu Konfirmasi":
                return error_response("Payout sudah diproses sebelumnya", 400)

            now_iso = datetime.now(timezone.utc).isoformat()

            update_data = {
                "status": "Disetujui",
                "tanggal_disetujui": now_iso,
            }
            if keterangan:
                update_data["keterangan_pengurus"] = keterangan

            pb_patch(f"collections/payout/records/{payout_id}", token, update_data)

            log.info("PAYOUT APPROVED payout=%s by warga=%s", payout_id, warga_id)

            return {
                "success": True,
                "payout_id": payout_id,
                "message": "Payout disetujui",
            }, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            msg = e.response.text[:200]
            return error_response(f"PocketBase error ({status}): {msg}", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("PAYOUT APPROVE ERROR %s", str(e))
            return error_response(str(e), 500)


@payout_ns.route("/<payout_id>/reject")
class PayoutReject(Resource):
    @payout_ns.expect(payout_reject_model)
    @payout_ns.response(200, "Berhasil", payout_response)
    @payout_ns.response(400, "Request tidak valid")
    @payout_ns.response(401, "Token tidak valid")
    @payout_ns.response(502, "PocketBase error")
    def post(self, payout_id):
        """Tolak pengajuan payout.

        Pengurus wajib memberi alasan penolakan.

        Header: Authorization = token pengurus
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        data = request.get_json(silent=True) or {}
        keterangan = data.get("keterangan_pengurus", "").strip()

        if not keterangan:
            return error_response("Alasan penolakan diperlukan", 400)

        try:
            warga_id = _get_warga_id(token)
            if not warga_id:
                return error_response("User tidak terdaftar sebagai warga", 400)

            warga = pb_get(f"collections/warga/records/{warga_id}", token)
            if not warga.get("pengurus", False):
                return error_response("Hanya pengurus yang dapat menolak payout", 403)

            payout = pb_get(f"collections/payout/records/{payout_id}", token)
            if payout.get("status") != "Menunggu Konfirmasi":
                return error_response("Payout sudah diproses sebelumnya", 400)

            pb_patch(f"collections/payout/records/{payout_id}", token, {
                "status": "Ditolak",
                "keterangan_pengurus": keterangan,
                "tanggal_disetujui": datetime.now(timezone.utc).isoformat(),
            })

            log.info("PAYOUT REJECTED payout=%s by warga=%s alasan=%s", payout_id, warga_id, keterangan[:100])

            return {
                "success": True,
                "payout_id": payout_id,
                "message": "Payout ditolak",
            }, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            msg = e.response.text[:200]
            return error_response(f"PocketBase error ({status}): {msg}", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("PAYOUT REJECT ERROR %s", str(e))
            return error_response(str(e), 500)


@payout_ns.route("/<payout_id>/bayar")
class PayoutBayar(Resource):
    @payout_ns.expect(payout_approve_model)
    @payout_ns.response(200, "Berhasil", payout_response)
    @payout_ns.response(400, "Request tidak valid")
    @payout_ns.response(401, "Token tidak valid")
    @payout_ns.response(502, "PocketBase error")
    def post(self, payout_id):
        """Tandai payout sudah dibayar + upload bukti transfer.

        Menerima multipart/form-data:
        - keterangan_pengurus (opsional)
        - lampiran_pengurus (file: bukti transfer)

        Ketika status berubah jadi Dibayar, otomatis:
        - Saldo KAS wallet berkurang
        - Transaksi PENGELUARAN tercatat
        - Ledger ter-update

        Header: Authorization = token pengurus
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        keterangan = request.form.get("keterangan_pengurus", "").strip()
        file = request.files.get("lampiran_pengurus")

        try:
            warga_id = _get_warga_id(token)
            if not warga_id:
                return error_response("User tidak terdaftar sebagai warga", 400)

            warga = pb_get(f"collections/warga/records/{warga_id}", token)
            if not warga.get("pengurus", False):
                return error_response("Hanya pengurus yang dapat membayar payout", 403)

            payout = pb_get(f"collections/payout/records/{payout_id}", token)
            if payout.get("status") != "Disetujui":
                return error_response("Payout harus disetujui terlebih dahulu", 400)

            nominal = payout.get("nominal", 0)
            warga_pengaju = payout.get("warga", "")

            if nominal <= 0:
                return error_response("Nominal tidak valid", 400)

            now_iso = datetime.now(timezone.utc).isoformat()

            # ===== 1. Update payout status =====
            pb_data = [
                ("status", "Dibayar"),
                ("tanggal_dibayar", now_iso),
            ]
            if keterangan:
                pb_data.append(("keterangan_pengurus", keterangan))

            pb_files = {}
            if file:
                pb_files["lampiran_pengurus"] = (file.filename, file.stream, file.content_type)

            headers = {"Authorization": token}
            r = requests.patch(
                f"{PB_URL}/api/{_with_dev('collections/payout/records')}/{payout_id}",
                headers=headers,
                data=pb_data,
                files=pb_files if pb_files else None,
            )
            r.raise_for_status()

            # ===== 2. Cari KAS wallet =====
            kas_resp = pb_get("collections/wallets/records", token, filter='wallet_type="KAS"', perPage=1)
            kas_items = kas_resp.get("items", [])
            if not kas_items:
                log.error("PAYOUT BAYAR: KAS wallet not found")
                return {
                    "success": True,
                    "payout_id": payout_id,
                    "message": "Payout dibayarkan, tetapi KAS wallet tidak ditemukan. Saldo tidak terupdate.",
                }, 200

            kas_wallet = kas_items[0]
            kas_id = kas_wallet["id"]
            balance_before = kas_wallet.get("balance", 0) or 0

            if balance_before < nominal:
                log.error("PAYOUT BAYAR: saldo KAS tidak cukup %s < %s", balance_before, nominal)
                return error_response(f"Saldo KAS tidak cukup (Rp {balance_before:,} < Rp {nominal:,})", 400)

            balance_after = balance_before - nominal

            # ===== 3. Update KAS wallet balance =====
            pb_patch(f"collections/wallets/records/{kas_id}", token, {
                "balance": balance_after,
            })
            log.info("PAYOUT BAYAR: KAS wallet updated %s -> %s", balance_before, balance_after)

            # ===== 4. Buat transaksi PENGELUARAN =====
            ref_no = "POUT-" + now_iso[:10].replace("-", "") + "-" + uuid.uuid4().hex[:4].upper()

            user_id = _get_user_id(token)

            trx = pb_post("collections/transactions/records", token, {
                "reference_no": ref_no,
                "type": "PENGELUARAN",
                "status": "SUCCESS",
                "from_wallet": kas_id,
                "amount": nominal,
                "fee": 0,
                "net_amount": nominal,
                "note": f"Pembayaran dana ke warga #{warga_pengaju} ({ref_no})",
                "created_by": user_id or "",
            })
            trx_id = trx["id"]
            log.info("PAYOUT BAYAR: transaction created %s %s", ref_no, trx_id)

            # ===== 5. Buat ledger entry (DEBIT) =====
            pb_post("collections/ledgers/records", token, {
                "wallet": kas_id,
                "transaction": trx_id,
                "entry_type": "DEBIT",
                "amount": nominal,
                "balance_before": balance_before,
                "balance_after": balance_after,
            })
            log.info("PAYOUT BAYAR: ledger DEBIT created for KAS wallet %s", kas_id)

            # ===== 6. Catat aktivitas warga =====
            try:
                pb_post("collections/aktivitas_warga/records", token, {
                    "warga": warga_pengaju,
                    "aktivitas": "Pembayaran dana",
                    "detail": f"Pembayaran Rp {nominal:,.0f} - {ref_no}",
                })
                log.info("PAYOUT BAYAR: aktivitas_warga created")
            except requests.HTTPError as e:
                log.warning("PAYOUT BAYAR: gagal catat aktivitas: %s", e.response.text[:100])

            log.info("PAYOUT BAYAR: DONE - %s", ref_no)

            return {
                "success": True,
                "payout_id": payout_id,
                "message": "Payout dibayarkan. Saldo KAS otomatis berkurang.",
            }, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            msg = e.response.text[:200]
            return error_response(f"PocketBase error ({status}): {msg}", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("PAYOUT PAY ERROR %s", str(e))
            return error_response(str(e), 500)


# ── Aktivitas ──────────────────────────────────────────────────

aktivitas_model = api.model("AktivitasItem", {
    "id": fields.String(description="ID record"),
    "warga": fields.String(description="ID warga"),
    "aktivitas": fields.String(description="Nama aktivitas"),
    "detail": fields.String(description="Detail aktivitas"),
    "created": fields.String(description="Waktu dibuat"),
})

aktivitas_list_response = api.model("AktivitasListResponse", {
    "items": fields.List(fields.Nested(aktivitas_model)),
    "total": fields.Integer,
    "page": fields.Integer,
    "perPage": fields.Integer,
})


@aktivitas_ns.route("")
class AktivitasList(Resource):
    @aktivitas_ns.response(200, "Berhasil", aktivitas_list_response)
    @aktivitas_ns.response(401, "Token tidak valid")
    def get(self):
        """Daftar aktivitas warga.

        - Warga biasa: hanya aktivitas miliknya sendiri
        - Pengurus: semua aktivitas (global)
        Urut descending (terbaru dulu).
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        page = request.args.get("page", 1, type=int)
        perPage = request.args.get("perPage", 50, type=int)

        try:
            warga_id = _get_warga_id(token)
            if not warga_id:
                return {"items": [], "total": 0, "page": page, "perPage": perPage}

            # Cek apakah user adalah pengurus
            warga_me = pb_get(f"collections/warga/records/{warga_id}", token)
            is_pengurus = warga_me.get("pengurus", False)

            # Filter: pengurus lihat semua, warga biasa lihat miliknya
            filter_str = None if is_pengurus else f'warga="{warga_id}"'

            params = {
                "sort": "-id",
                "expand": "warga",
                "page": page,
                "perPage": perPage,
            }
            if filter_str:
                params["filter"] = filter_str

            result = pb_get("collections/aktivitas_warga/records", token, **params)

            items = result.get("items", [])
            # Format response: parser detail + expand warga name
            formatted = []
            for item in items:
                warga_expand = (item.get("expand") or {}).get("warga") or {}
                no_rumah = warga_expand.get("no_rumah", "")
                warga_name = warga_expand.get("name", no_rumah) or no_rumah

                # Parse detail jadi structured fields
                detail_text = item.get("detail", "") or ""
                detail_lines = {}
                for line in detail_text.split("\n"):
                    if ":" in line:
                        key, val = line.split(":", 1)
                        detail_lines[key.strip()] = val.strip()

                formatted.append({
                    "id": item["id"],
                    "warga_id": item.get("warga", ""),
                    "warga_label": warga_name or item.get("warga", ""),
                    "aktivitas": item.get("aktivitas", ""),
                    "detail": detail_lines,
                    "detail_raw": detail_text,
                    "created": item.get("created", ""),
                })

            return {
                "items": formatted,
                "total": result.get("totalItems", 0),
                "page": result.get("page", page),
                "perPage": result.get("perPage", perPage),
            }, 200

        except requests.HTTPError as e:
            status = e.response.status_code
            log.error("AKTIVITAS LIST error token=%s code=%s", token[:20], status)
            return error_response(f"PocketBase error ({status})", 502 if status >= 500 else 400)
        except Exception as e:
            log.error("AKTIVITAS LIST error %s", str(e))
            return error_response(str(e), 500)


def _get_warga_id(token: str) -> str | None:
    """Get warga id for the current user from token."""
    user_id = _get_user_id(token)
    if not user_id:
        return None
    try:
        warga_result = pb_get("collections/warga/records", token, filter=f'user="{user_id}"', perPage=1)
        items = warga_result.get("items", [])
        return items[0]["id"] if items else None
    except Exception:
        return None


def _get_user_id(token: str) -> str | None:
    """Extract user id from token (decode JWT payload without verification)."""
    try:
        parts = token.replace("Bearer ", "").split(".")
        if len(parts) == 3:
            import base64, json
            payload = parts[1]
            # pad base64
            payload += "=" * (4 - len(payload) % 4)
            decoded = json.loads(base64.urlsafe_b64decode(payload))
            return decoded.get("id")
    except Exception:
        pass
    return None




# ── Mutasi ──────────────────────────────────────────────────────

@mutasi_ns.route("/upload")
class MutasiUpload(Resource):
    @mutasi_ns.expect(upload_parser)
    @mutasi_ns.response(200, "Berhasil", iuran_upload_response)
    @mutasi_ns.response(400, "Request tidak valid")
    @mutasi_ns.response(401, "Token tidak valid")
    @mutasi_ns.response(502, "PocketBase error")
    def post(self):
        """Upload PDF mutasi bank, parse, dan simpan ke collection file_mutasi + mutasi.

        Menerima multipart/form-data:
        - file_pdf (file): File PDF mutasi (wajib)
        - password (string, optional): Password PDF (default 08111992)

        Alur:
        1. Parse PDF dengan PyMuPDF
        2. Buat/update record di collection `file_mutasi` (grouping per bulan MM-YYYY,
           jika bulan sama file lama dihapus/ditimpa)
        3. Simpan tiap transaksi ke collection `mutasi`
        4. Buat record di collection `report` per transaksi (dengan keterangan)

        **Response success:**
        ```json
        {
          "success": true,
          "file_mutasi_id": "...",
          "bulan": "07-2026",
          "jumlah_transaksi": 79,
          "saldo_awal": 15971491,
          "saldo_akhir": 17242565,
          "message": "Mutasi berhasil diupload"
        }
        ```
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        file = request.files.get("file_pdf")
        if not file:
            return error_response("file_pdf diperlukan", 400)

        password = request.form.get("password", "08111992").strip()
        bulan_pilihan = request.form.get("bulan", "").strip()

        try:
            # ── Parse PDF ──
            pdf_bytes = file.read()
            bulan, transactions = parse_mutasi_pdf(pdf_bytes, password)

            if not transactions:
                return error_response("Tidak ada transaksi yang bisa diparse dari PDF", 400)

            # ── Buat/update file_mutasi (grouping per bulan) ──
            if bulan_pilihan:
                # Bulan dari form (MM-YYYY) override auto-detect
                bulan = bulan_pilihan
            elif not bulan:
                # Fallback: pakai bulan dari transaksi terakhir
                tp = transactions[-1].get("tanggal_posting") or ""
                m = re.match(r"^(\d{4})-(\d{2})-", tp)
                if m:
                    bulan = f"{m.group(2)}-{m.group(1)}"

            # Validasi format bulan (MM-YYYY)
            if not re.match(r"^\d{2}-\d{4}$", bulan):
                return error_response(f"Format bulan tidak valid: {bulan} (harus MM-YYYY)", 400)

            # Cek file_mutasi existing utk bulan ini
            existing = pb_get("collections/file_mutasi/records", token, filter=f'bulan="{bulan}"', perPage=1)
            existing_items = existing.get("items", [])
            file_mutasi_id = None
            if existing_items:
                # Hanya bulan berjalan yang boleh ditimpa/update
                if bulan != current_bulan():
                    return error_response(
                        f"Data mutasi bulan {bulan} sudah ada dan bukan bulan berjalan. "
                        f"Hanya bulan berjalan ({current_bulan()}) yang bisa diperbarui.",
                        400,
                    )
                file_mutasi_id = existing_items[0]["id"]
                # Hapus data lama yg terkait (urutan penting: rekon → report → mutasi)
                try:
                    # 1. Hapus rekon lama (relasi mutasi required=True)
                    old_rekon = pb_get("collections/rekon/records", token, filter=f'file_mutasi="{file_mutasi_id}"', perPage=500)
                    for ork in old_rekon.get("items", []):
                        try:
                            requests.delete(f"{PB_URL}/api/{_with_dev('collections/rekon/records')}/{ork['id']}", headers={"Authorization": token}).raise_for_status()
                        except Exception:
                            pass
                    # 2. Hapus report lama
                    old_reports = pb_get("collections/report/records", token, filter=f'mutasi ~ "{file_mutasi_id}"', perPage=500)
                    for orp in old_reports.get("items", []):
                        try:
                            requests.delete(f"{PB_URL}/api/{_with_dev('collections/report/records')}/{orp['id']}", headers={"Authorization": token}).raise_for_status()
                        except Exception:
                            pass
                    # 3. Hapus mutasi lama
                    old_mutasi = pb_get("collections/mutasi/records", token, filter=f'file_mutasi="{file_mutasi_id}"', perPage=500)
                    for om in old_mutasi.get("items", []):
                        try:
                            requests.delete(f"{PB_URL}/api/{_with_dev('collections/mutasi/records')}/{om['id']}", headers={"Authorization": token}).raise_for_status()
                        except Exception:
                            pass
                except Exception:
                    pass

            # Upload file PDF (multipart)
            uploaded_id = _generate_id() if not file_mutasi_id else file_mutasi_id
            upload_data = {
                "id": uploaded_id,
                "nama_file": f"Mutasi {bulan}",
                "bulan": bulan,
                "periode_awal": "2026-07-23 00:00:00",
                "periode_akhir": "2026-08-08 00:00:00",
                "saldo_awal": transactions[0]["saldo_akhir"] - (transactions[0]["mutasi_kredit"] - transactions[0]["mutasi_debet"]),
                "saldo_akhir": transactions[-1]["saldo_akhir"],
                "total_debet": sum(t["mutasi_debet"] for t in transactions),
                "total_kredit": sum(t["mutasi_kredit"] for t in transactions),
                "jumlah_transaksi": len(transactions),
            }
            upload_files = {"file_pdf": (file.filename or "mutasi.pdf", pdf_bytes, "application/pdf")}
            if file_mutasi_id:
                # Update file existing (PATCH)
                pb_result = pb_patch_multipart(f"collections/file_mutasi/records/{file_mutasi_id}", token, upload_data, upload_files)
                file_mutasi_id = pb_result.get("id", file_mutasi_id)
            else:
                pb_result = pb_post_multipart("collections/file_mutasi/records", token, upload_data, upload_files)
                file_mutasi_id = pb_result.get("id", uploaded_id)

            # ── Simpan tiap transaksi ke mutasi + report ──
            saved_count = 0
            for t in transactions:
                mutasi_data = {
                    "id": _generate_id(),
                    "no_urut": t["no_urut"],
                    "tanggal_posting": t.get("tanggal_posting"),
                    "tanggal_valuta": t.get("tanggal_valuta"),
                    "keterangan": t["keterangan"],
                    "mutasi_debet": t["mutasi_debet"],
                    "mutasi_kredit": t["mutasi_kredit"],
                    "saldo_akhir": t["saldo_akhir"],
                    "file_mutasi": file_mutasi_id,
                }
                try:
                    m_result = pb_post("collections/mutasi/records", token, mutasi_data)
                    saved_count += 1

                    # Buat report
                    report_data = {
                        "id": _generate_id(),
                        "tanggal": t.get("tanggal_posting"),
                        "keterangan": t["keterangan"],
                        "debet": t["mutasi_debet"],
                        "kredit": t["mutasi_kredit"],
                        "saldo": t["saldo_akhir"],
                        "mutasi": m_result.get("id", ""),
                    }
                    try:
                        pb_post("collections/report/records", token, report_data)
                    except Exception:
                        pass
                except Exception as e:
                    log.error("MUTASI save tx#%s error %s", t.get("no_urut"), str(e))

            log.info("MUTASI UPLOAD success bulan=%s count=%s file=%s", bulan, saved_count, file_mutasi_id)
            return {
                "success": True,
                "file_mutasi_id": file_mutasi_id,
                "bulan": bulan,
                "jumlah_transaksi": saved_count,
                "saldo_awal": transactions[0]["saldo_akhir"] - (transactions[0]["mutasi_kredit"] - transactions[0]["mutasi_debet"]),
                "saldo_akhir": transactions[-1]["saldo_akhir"],
                "message": "Mutasi berhasil diupload",
            }, 200

        except requests.HTTPError as e:
            log.error("MUTASI UPLOAD PB_ERROR status=%s", e.response.status_code if e.response else "?")
            return error_response(f"PocketBase error ({e.response.status_code if e.response else '?'})", 502)
        except Exception as e:
            log.error("MUTASI UPLOAD error %s", str(e))
            return error_response(str(e), 500)


@mutasi_ns.route("/list")
class MutasiList(Resource):
    @mutasi_ns.response(200, "Berhasil")
    @mutasi_ns.response(401, "Token tidak valid")
    def get(self):
        """Daftar file mutasi (grouping per bulan) + jumlah transaksi.

        **Response:**
        ```json
        {
          "success": true,
          "items": [
            {"id": "...", "nama_file": "Mutasi 07-2026", "bulan": "07-2026", "jumlah_transaksi": 79, "saldo_awal": 15971491, "saldo_akhir": 17242565}
          ]
        }
        ```
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)
        try:
            result = pb_get("collections/file_mutasi/records", token, sort="-created", perPage=100)
            items = result.get("items", [])
            return {"success": True, "items": items}, 200
        except requests.HTTPError as e:
            return error_response(f"PocketBase error ({e.response.status_code if e.response else '?'})", 502)
        except Exception as e:
            return error_response(str(e), 500)


@mutasi_ns.route("/detail/<file_id>")
class MutasiDetail(Resource):
    @mutasi_ns.response(200, "Berhasil")
    @mutasi_ns.response(401, "Token tidak valid")
    def get(self, file_id):
        """Detail transaksi mutasi utk satu file (data table).

        **Response:**
        ```json
        {
          "success": true,
          "file_mutasi": {...},
          "mutasi": [{"no_urut": 1, "keterangan": "...", "mutasi_debet": 0, "mutasi_kredit": 170000, "saldo_akhir": 16141491}]
        }
        ```
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)
        try:
            fm = pb_get(f"collections/file_mutasi/records/{file_id}", token)
            mutasi = pb_get("collections/mutasi/records", token, filter=f'file_mutasi="{file_id}"', sort="no_urut", perPage=500)
            return {
                "success": True,
                "file_mutasi": fm,
                "mutasi": mutasi.get("items", []),
            }, 200
        except requests.HTTPError as e:
            return error_response(f"PocketBase error ({e.response.status_code if e.response else '?'})", 502)
        except Exception as e:
            return error_response(str(e), 500)





# ── Rekon ──────────────────────────────────────────────────────

@mutasi_ns.route("/rekon/proses")
class RekonProses(Resource):
    @mutasi_ns.response(200, "Berhasil")
    @mutasi_ns.response(401, "Token tidak valid")
    def post(self):
        """Proses rekon: cocokkan transaksi mutasi bank (sumber valid) dengan tagihan aplikasi.

        Body (JSON):
        - file_mutasi_id (string, optional): ID file mutasi. Default: file terbaru.
        - bulan (string, optional): MM-YYYY.

        Logika:
        1. Ambil semua transaksi mutasi dari file
        2. Ekstrak kode rumah dari keterangan (Blok C12, C04, B05, dll) atau nama pengirim
        3. Cari tagihan aplikasi utk warga tsb (IPL Juli / 17an) yang belum lunas
        4. Cocokkan nominal & tanggal → status COCOK / TIDAK_COCOK / BELUM_ADA_TAGIHAN
        5. Simpan hasil ke collection rekon

        **Response:**
        ```json
        {
          "success": true,
          "total_mutasi": 74,
          "cocok": 60,
          "tidak_cocok": 5,
          "belum_ada_tagihan": 9,
          "detail": [{"no_urut": 1, "rumah": "C13", "nominal": 170000, "status": "COCOK", "tagihan_id": "..."}]
        }
        ```
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)

        body = request.get_json(silent=True) or {}
        file_id = body.get("file_mutasi_id", "")
        bulan = body.get("bulan", "")

        try:
            # 1. Tentukan file mutasi
            if not file_id:
                if bulan:
                    files = pb_get("collections/file_mutasi/records", token, filter=f'bulan="{bulan}"', perPage=1, sort="-created")
                    items = files.get("items", [])
                else:
                    files = pb_get("collections/file_mutasi/records", token, perPage=1, sort="-created")
                    items = files.get("items", [])
                if not items:
                    return error_response("Tidak ada file mutasi. Upload PDF mutasi dulu.", 400)
                file_id = items[0]["id"]

            # 2. Ambil semua mutasi dari file
            mutasi = pb_get("collections/mutasi/records", token, filter=f'file_mutasi="{file_id}"', perPage=500, sort="no_urut")
            mutasi_items = mutasi.get("items", [])

            if not mutasi_items:
                return error_response("Tidak ada transaksi mutasi utk file ini.", 400)

            # 3. Ambil semua tagihan (belum lunas + lunas utk perbandingan)
            tagihan = pb_get("collections/tagihan/records", token, perPage=500)
            tagihan_items = tagihan.get("items", [])

            # 4. Ambil semua warga
            warga = pb_get("collections/warga/records", token, perPage=200)
            warga_items = warga.get("items", [])
            warga_by_rumah = {w["no_rumah"]: w for w in warga_items}

            # Hapus rekon lama utk file ini
            try:
                old_rekon = pb_get("collections/rekon/records", token, filter=f'file_mutasi="{file_id}"', perPage=500)
                for ork in old_rekon.get("items", []):
                    try:
                        requests.delete(f"{PB_URL}/api/{_with_dev('collections/rekon/records')}/{ork['id']}", headers={"Authorization": token}).raise_for_status()
                    except Exception:
                        pass
            except Exception:
                pass

            # 5. Matching
            detail = []
            cocok = tidak = belum = 0

            for mtx in mutasi_items:
                ket = mtx.get("keterangan", "")
                rumah = extract_rumah(ket)
                nominal = mtx.get("mutasi_kredit") or 0
                if nominal == 0:
                    nominal = mtx.get("mutasi_debet") or 0
                tgl = mtx.get("tanggal_posting", "")
                tagihan_multi = []

                warga_rec = warga_by_rumah.get(rumah) if rumah else None
                status = "BELUM_ADA_TAGIHAN"
                tagihan_id = ""
                ket_rekon = ket

                if warga_rec:
                    # Cari tagihan warga (status apa pun)
                    tg_candidates = [t for t in tagihan_items
                                     if t.get("warga") == warga_rec["id"]]
                    matched_ids = []
                    # Cek semua kombinasi tagihan yg totalnya mendekati nominal
                    # 1 tagihan
                    for t in tg_candidates:
                        diff = abs((t.get("nominal") or 0) - nominal)
                        if diff <= 1000:
                            matched_ids = [t["id"]]
                            break
                    # 2 tagihan (IPL + 17an = 270.000, dst)
                    if not matched_ids and len(tg_candidates) >= 2:
                        for i in range(len(tg_candidates)):
                            for j in range(i + 1, len(tg_candidates)):
                                total2 = (tg_candidates[i].get("nominal") or 0) + (tg_candidates[j].get("nominal") or 0)
                                if abs(total2 - nominal) <= 1000:
                                    matched_ids = [tg_candidates[i]["id"], tg_candidates[j]["id"]]
                                    break
                            if matched_ids:
                                break
                    # 3+ tagihan (misal IPL 3 bulan, dst)
                    if not matched_ids and len(tg_candidates) >= 3:
                        from itertools import combinations
                        for r in range(2, min(len(tg_candidates), 5) + 1):
                            for combo in combinations(tg_candidates, r):
                                total_n = sum(t.get("nominal") or 0 for t in combo)
                                if abs(total_n - nominal) <= 1000:
                                    matched_ids = [t["id"] for t in combo]
                                    break
                            if matched_ids:
                                break
                    if matched_ids:
                        status = "COCOK"
                        tagihan_id = matched_ids[0] if matched_ids else ""
                        # Simpan semua tagihan yg cocok
                        tagihan_multi = matched_ids
                        if len(matched_ids) > 1:
                            ket_rekon = f"{ket} [KOMBINASI: {len(matched_ids)} tagihan]"
                        cocok += 1
                    else:
                        # Ada warga tapi nominal tidak cocok tagihan manapun
                        if tg_candidates:
                            status = "TIDAK_COCOK"
                            tidak += 1
                        else:
                            status = "BELUM_ADA_TAGIHAN"
                            belum += 1
                else:
                    belum += 1

                # Simpan ke collection rekon
                rekon_data = {
                    "id": _generate_id(),
                    "mutasi": mtx["id"],
                    "tagihan": tagihan_multi,
                    "warga": warga_rec["id"] if warga_rec else "",
                    "status": status,
                    "keterangan": ket_rekon[:500],
                    "no_urut": mtx.get("no_urut", 0),
                    "tanggal_posting": tgl,
                    "mutasi_debet": mtx.get("mutasi_debet") or 0,
                    "mutasi_kredit": mtx.get("mutasi_kredit") or 0,
                    "saldo_akhir": mtx.get("saldo_akhir") or 0,
                    "file_mutasi": file_id,
                }
                try:
                    if status == "COCOK":
                        log.info("REKON DEBUG no=%s matched_ids=%s tagihan_multi=%s", mtx.get("no_urut"), matched_ids, tagihan_multi)
                    pb_post("collections/rekon/records", token, rekon_data)
                except Exception as e:
                    log.error("REKON save error %s", str(e))

                detail.append({
                    "no_urut": mtx.get("no_urut", 0),
                    "rumah": rumah or "",
                    "nominal": nominal,
                    "tanggal": tgl,
                    "status": status,
                    "tagihan_id": tagihan_id,
                })

            log.info("REKON PROSES file=%s cocok=%s tidak=%s belum=%s", file_id, cocok, tidak, belum)
            return {
                "success": True,
                "file_mutasi_id": file_id,
                "total_mutasi": len(mutasi_items),
                "cocok": cocok,
                "tidak_cocok": tidak,
                "belum_ada_tagihan": belum,
                "detail": detail,
            }, 200

        except requests.HTTPError as e:
            log.error("REKON PROSES PB_ERROR status=%s", e.response.status_code if e.response else "?")
            return error_response(f"PocketBase error ({e.response.status_code if e.response else '?'})", 502)
        except Exception as e:
            log.error("REKON PROSES error %s", str(e))
            return error_response(str(e), 500)


@mutasi_ns.route("/rekon/upload-csv")
class RekonUploadCsv(Resource):
    def post(self):
        """Import CSV bulk ke collection dev_report untuk testing."""
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)
        file = request.files.get("file_csv") or request.files.get("file")
        if not file:
            return error_response("file_csv diperlukan", 400)
        try:
            text = file.read().decode("utf-8-sig")
            try:
                dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
            except csv.Error:
                dialect = csv.excel
            rows = list(csv.DictReader(io.StringIO(text), dialect=dialect))
            if not rows:
                return error_response("CSV kosong", 400)
            def val(row, *names):
                for key, value in row.items():
                    if str(key or '').strip().lower() in names and str(value or '').strip():
                        return str(value).strip()
                return ''
            def number(value):
                value = str(value or '').strip().replace('Rp','').replace('rp','').replace(' ','')
                if ',' in value and '.' in value: value=value.replace('.','').replace(',','.')
                elif value.count('.') > 1: value=value.replace('.','')
                elif ',' in value: value=value.replace(',','.')
                return float(value or 0)
            if request.form.get('replace','').lower() in ('1','true','yes','on'):
                old = pb_get('collections/dev_report/records', token, perPage=500)
                for rec in old.get('items',[]):
                    requests.delete(f"{PB_URL}/api/collections/dev_report/records/{rec['id']}", headers={'Authorization':token}).raise_for_status()
            created=0; errors=[]
            for line_no,row in enumerate(rows,start=2):
                try:
                    ket=val(row,'keterangan','description','deskripsi')
                    if not ket: raise ValueError('keterangan kosong')
                    data={'tanggal':val(row,'tanggal','tanggal_posting','date'),'keterangan':ket[:500], 'debet':number(val(row,'debet','mutasi_debet','keluar')), 'kredit':number(val(row,'kredit','mutasi_kredit','masuk')), 'saldo':number(val(row,'saldo','saldo_akhir','balance'))}
                    pb_post('collections/dev_report/records', token, data); created+=1
                except Exception as exc: errors.append({'baris':line_no,'error':str(exc)})
            return {'success':True,'collection':'dev_report','total_csv':len(rows),'berhasil':created,'gagal':len(errors),'errors':errors[:20]},200
        except UnicodeDecodeError: return error_response('CSV harus UTF-8',400)
        except Exception as exc: return error_response(str(exc),400)


@mutasi_ns.route("/rekon/list")
class RekonList(Resource):
    @mutasi_ns.response(200, "Berhasil")
    @mutasi_ns.response(401, "Token tidak valid")
    def get(self):
        """Daftar hasil rekon utk satu file mutasi.

        Query params:
        - file_mutasi_id (string): ID file mutasi
        - status (string, optional): COCOK / TIDAK_COCOK / BELUM_ADA_TAGIHAN
        """
        token = request.headers.get("Authorization", "")
        if not token:
            return error_response("Header Authorization diperlukan", 401)
        try:
            file_id = request.args.get("file_mutasi_id", "")
            status_filter = request.args.get("status", "")
            if not file_id:
                return error_response("file_mutasi_id diperlukan", 400)

            filter_str = f'file_mutasi="{file_id}"'
            if status_filter:
                filter_str += f' && status="{status_filter}"'

            result = pb_get("collections/rekon/records", token, filter=filter_str, perPage=500, sort="no_urut",
                            expand="mutasi,tagihan,warga,warga.user")
            return {"success": True, "items": result.get("items", [])}, 200
        except requests.HTTPError as e:
            return error_response(f"PocketBase error ({e.response.status_code if e.response else '?'})", 502)
        except Exception as e:
            return error_response(str(e), 500)



@app.route("/health")
def health():
    return {"status": "ok", "service": "p2s-api", "build": "release-test-20261231"}, 200


if __name__ == "__main__":
    log.info("Kas Warga API starting on port 8888, PB_URL=%s", PB_URL)
    app.run(host="0.0.0.0", port=8888, debug=True)
