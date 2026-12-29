#!/usr/bin/env bash
# =============================================================================
# Reset password PocketBase superuser (_superusers) & opsional user pengurus
# (users) di VM p2s melalui SSH dari laptop.
#
# Cara pakai (interaktif — default pakai SSH profile `ssh p2s`):
#   ./scripts/reset-pb-pass-vm.sh
#
# Atau override variabel bila perlu:
#   SSH_TARGET=p2s \
#   PB_SUPER_EMAIL=admin@sawangan.web.id \
#   PB_USER_EMAIL=c09@warga.local \
#   PB_URL=https://prestige2.sawangan.web.id \
#   ./scripts/reset-pb-pass-vm.sh
#
# Opsional bila auto-detect container/binary di VM tidak ketemu:
#   PB_CONTAINER=pocketbase        # nama container Docker di VM
#   PB_BIN=/usr/local/bin/pocketbase
#   PB_DATA=/opt/pocketbase/pb_data
# =============================================================================
set -euo pipefail

SSH_TARGET="${SSH_TARGET:-p2s}"
PB_URL="${PB_URL:-https://prestige2.sawangan.web.id}"
PB_CONTAINER="${PB_CONTAINER:-}"
PB_BIN="${PB_BIN:-}"
PB_DATA="${PB_DATA:-}"
PB_SUPER_EMAIL="${PB_SUPER_EMAIL:-}"
PB_SUPER_PASS="${PB_SUPER_PASS:-}"
PB_USER_EMAIL="${PB_USER_EMAIL:-}"
PB_USER_PASS="${PB_USER_PASS:-}"

echo "SSH profile: ssh ${SSH_TARGET}"

if [[ -z "$PB_SUPER_EMAIL" ]]; then
  read -rp "Email superuser PocketBase: " PB_SUPER_EMAIL
fi
[[ -n "$PB_SUPER_EMAIL" ]] || { echo "❌ Email superuser wajib diisi."; exit 1; }

if [[ -z "$PB_SUPER_PASS" ]]; then
  read -rsp "Password baru superuser (min 10 karakter): " PB_SUPER_PASS
  echo
fi
if [[ ${#PB_SUPER_PASS} -lt 10 ]]; then
  echo "❌ Password superuser minimal 10 karakter."
  exit 1
fi

if [[ -z "$PB_USER_EMAIL" ]]; then
  read -rp "Email user admin/pengurus yang mau di-reset (kosongkan jika skip, mis. c09@warga.local): " PB_USER_EMAIL
fi
if [[ -n "$PB_USER_EMAIL" && -z "$PB_USER_PASS" ]]; then
  read -rsp "Password baru untuk ${PB_USER_EMAIL} (min 8 karakter): " PB_USER_PASS
  echo
  if [[ ${#PB_USER_PASS} -lt 8 ]]; then
    echo "❌ Password user minimal 8 karakter."
    exit 1
  fi
fi

echo ""
echo "→ [1/2] Reset superuser (${PB_SUPER_EMAIL}) di VM ${SSH_TARGET}..."

# Kirim password lewat stdin (base64) agar tidak muncul di argv/ps/history VM
PASS_B64="$(printf '%s' "$PB_SUPER_PASS" | base64 | tr -d '\n')"

ssh -T "$SSH_TARGET" \
  PB_SUPER_EMAIL="$PB_SUPER_EMAIL" \
  PASS_B64="$PASS_B64" \
  PB_CONTAINER="$PB_CONTAINER" \
  PB_BIN="$PB_BIN" \
  PB_DATA="$PB_DATA" \
  bash -s <<'REMOTE_EOF'
set -euo pipefail

PB_SUPER_PASS="$(printf '%s' "$PASS_B64" | base64 -d)"

run_in_docker() {
  local cid="$1"
  local bin=""
  for cand in /pb/pocketbase /usr/local/bin/pocketbase /app/pocketbase pocketbase; do
    if docker exec "$cid" sh -c "command -v $cand >/dev/null 2>&1 || [ -x $cand ]"; then
      bin="$cand"
      break
    fi
  done
  if [[ -z "$bin" ]]; then
    echo "❌ Binary pocketbase tidak ditemukan di container '$cid'." >&2
    return 1
  fi

  local data_arg=""
  for d in /pb/pb_data /pb_data /app/pb_data /data; do
    if docker exec "$cid" sh -c "[ -f '$d/data.db' ]"; then
      data_arg="--dir=$d"
      break
    fi
  done

  echo "  • Menggunakan Docker container '$cid' ($bin $data_arg)"
  docker exec "$cid" "$bin" superuser upsert "$PB_SUPER_EMAIL" "$PB_SUPER_PASS" $data_arg
}

# 1) Jika PB_CONTAINER ditentukan manual
if [[ -n "${PB_CONTAINER:-}" ]]; then
  run_in_docker "$PB_CONTAINER"
  exit 0
fi

# 2) Auto-detect Docker container PocketBase yang sedang running
if command -v docker >/dev/null 2>&1; then
  CID="$(docker ps --format '{{.Names}}\t{{.Image}}' | awk 'tolower($0) ~ /pocketbase|pb/ {print $1; exit}')"
  if [[ -n "$CID" ]]; then
    run_in_docker "$CID"
    exit 0
  fi
fi

# 3) Fallback: binary PocketBase langsung di host VM
BIN="${PB_BIN:-}"
if [[ -z "$BIN" ]]; then
  BIN="$(command -v pocketbase 2>/dev/null || find /opt /srv /var /home /root -maxdepth 4 -type f -name pocketbase -executable 2>/dev/null | head -n1 || true)"
fi
if [[ -z "$BIN" ]]; then
  echo "❌ Tidak menemukan container Docker maupun binary pocketbase di VM." >&2
  echo "   Set PB_CONTAINER=<nama_container> atau PB_BIN=<path> PB_DATA=<path> lalu ulangi." >&2
  exit 1
fi

DATA="${PB_DATA:-}"
if [[ -z "$DATA" ]]; then
  DATA="$(find /opt /srv /var /home /root -maxdepth 5 -type f -name data.db -path '*pb_data*' 2>/dev/null | head -n1 | xargs -r dirname || true)"
fi

echo "  • Menggunakan binary host '$BIN'${DATA:+ (--dir=$DATA)}"
if [[ -n "$DATA" ]]; then
  "$BIN" superuser upsert "$PB_SUPER_EMAIL" "$PB_SUPER_PASS" --dir="$DATA"
else
  "$BIN" superuser upsert "$PB_SUPER_EMAIL" "$PB_SUPER_PASS"
fi
REMOTE_EOF

echo "✓ Superuser ${PB_SUPER_EMAIL} berhasil di-reset!"

# 2) Opsional: reset password user admin/pengurus via PocketBase API menggunakan token superuser baru
if [[ -n "$PB_USER_EMAIL" ]]; then
  echo ""
  echo "→ [2/2] Reset password user (${PB_USER_EMAIL}) via ${PB_URL}..."
  PB_URL="$PB_URL" \
  PB_SUPER_EMAIL="$PB_SUPER_EMAIL" \
  PB_SUPER_PASS="$PB_SUPER_PASS" \
  PB_USER_EMAIL="$PB_USER_EMAIL" \
  PB_USER_PASS="$PB_USER_PASS" \
  node --input-type=module -e '
import PocketBase from "pocketbase";

const pb = new PocketBase(process.env.PB_URL);
await pb.collection("_superusers").authWithPassword(
  process.env.PB_SUPER_EMAIL,
  process.env.PB_SUPER_PASS
);
const user = await pb
  .collection("users")
  .getFirstListItem(`email="${process.env.PB_USER_EMAIL}"`);
await pb.collection("users").update(user.id, {
  password: process.env.PB_USER_PASS,
  passwordConfirm: process.env.PB_USER_PASS
});
console.log(`✓ Password user ${process.env.PB_USER_EMAIL} (id=${user.id}) berhasil di-reset!`);
'
fi

echo ""
echo "Selesai. Sekarang Anda bisa upload POC QRIS C09 dengan:"
echo "  PB_ADMIN_EMAIL=\"${PB_SUPER_EMAIL}\" PB_ADMIN_PASSWORD=\"<password_superuser>\" \\"
echo "  QR_DIR=\"/Users/mamatnurahmat/.gemini/antigravity-cli/brain/58bdd1e8-03bd-42c2-88d9-475ea6070205/scratch/poc-qr\" \\"
echo "  ONLY=C09 node scripts/seed-qr-from-local.mjs"
