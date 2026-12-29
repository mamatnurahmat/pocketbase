// Hook: Kirim notifikasi ke ntfy.sh/p2s saat aktivitas_warga baru dicatat
console.log("aktivitas_notify: loaded v2");

onRecordAfterCreateSuccess(function(e) {
  try {
    var record = e.record;
    if (!record) return;

    var baseUrl = "https://prestige2.sawangan.web.id";
    var aktivitasId = record.getString("id") || record.get("id") || "";
    var wargaId = record.getString("warga");
    var aktivitas = record.getString("aktivitas") || "";
    var detail = record.getString("detail") || "";

    if (!wargaId) return;

    var info = { name: "-", noRumah: "-" };
    try {
      var wr = $app.findFirstRecordByData("warga", "id", wargaId);
      if (wr) {
        info.noRumah = wr.getString("no_rumah") || "-";
        var uid = wr.getString("user");
        if (uid) {
          var ur = $app.findFirstRecordByData("users", "id", uid);
          if (ur) info.name = ur.getString("name") || "-";
        }
      }
    } catch (err) {
      console.error("aktivitas_notify: gagal ambil warga:", err);
    }

    var waktu = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });

    var emoji = "📋";
    var aktivitasLower = aktivitas.toLowerCase();
    if (aktivitasLower.includes("bayar") || aktivitasLower.includes("pembayaran") || aktivitasLower.includes("lunas")) {
      emoji = "💰";
    } else if (aktivitasLower.includes("login") || aktivitasLower.includes("masuk")) {
      emoji = "🔑";
    } else if (aktivitasLower.includes("daftar") || aktivitasLower.includes("registrasi") || aktivitasLower.includes("register")) {
      emoji = "📝";
    } else if (aktivitasLower.includes("ubah") || aktivitasLower.includes("edit") || aktivitasLower.includes("update")) {
      emoji = "✏️";
    } else if (aktivitasLower.includes("hapus") || aktivitasLower.includes("delete") || aktivitasLower.includes("remove")) {
      emoji = "🗑️";
    } else if (aktivitasLower.includes("lapor") || aktivitasLower.includes("laporan") || aktivitasLower.includes("keluhan")) {
      emoji = "📩";
    } else if (aktivitasLower.includes("approve") || aktivitasLower.includes("konfirmasi") || aktivitasLower.includes("setuju")) {
      emoji = "✅";
    } else if (aktivitasLower.includes("tolak") || aktivitasLower.includes("reject")) {
      emoji = "❌";
    }

    var message = emoji + " *Aktivitas Warga Baru*\n\n";
    message += "👤 *Warga:* " + info.name + " (No. " + info.noRumah + ")\n";
    message += emoji + " *Aktivitas:* " + aktivitas + "\n";
    if (detail) {
      message += "📄 *Detail:* " + detail + "\n";
    }
    message += "🕐 *Waktu:* " + waktu + "\n";

    var adminUrl = baseUrl + "/_/#/collections/aktivitas_warga/records/" + aktivitasId;
    var payload = {
      topic: "p2s",
      title: emoji + " " + aktivitas.substring(0, 50) + (aktivitas.length > 50 ? "..." : ""),
      message: message,
      tags: ["pocketbase", "clipboard"],
      priority: 3,
      click: adminUrl
    };

    var res = $http.send({
      url: "https://ntfy.sh",
      method: "POST",
      body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json" },
      timeout: 15
    });
    if (res.statusCode < 200 || res.statusCode >= 300) {
      console.error("aktivitas_notify: gagal kirim notifikasi, status:", res.statusCode);
    }
  } catch (err) {
    console.error("aktivitas_notify: error onRecordAfterCreateSuccess:", err);
  }
}, "aktivitas_warga");
