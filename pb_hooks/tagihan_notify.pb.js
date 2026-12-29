// Hook: Kirim notifikasi ke ntfy.sh/p2s saat tagihan dibuat atau status berubah
console.log("tagihan_notify: loaded v2");

// ── 1. Notifikasi saat tagihan BARU dibuat ──
onRecordAfterCreateSuccess(function(e) {
  try {
    var record = e.record;
    if (!record) return;

    var baseUrl = "https://prestige2.sawangan.web.id";
    var tagihanId = record.getString("id") || record.get("id") || "";
    var wargaId = record.getString("warga");
    var iuranId = record.getString("iuran");
    var nominal = record.get("nominal");
    var jatuhTempo = record.getString("jatuh_tempo") || "";
    var status = record.getString("status_pembayaran") || "Belum Dibayar";

    if (!wargaId || !iuranId) return;

    var info = { name: "-", noRumah: "-", wa: "" };
    try {
      var wr = $app.findFirstRecordByData("warga", "id", wargaId);
      if (wr) {
        info.noRumah = wr.getString("no_rumah") || "-";
        info.wa = wr.getString("no_wa") || "";
        var uid = wr.getString("user");
        if (uid) {
          var ur = $app.findFirstRecordByData("users", "id", uid);
          if (ur) info.name = ur.getString("name") || "-";
        }
      }
    } catch (err) {
      console.error("tagihan_notify: gagal ambil warga:", err);
    }

    var iuranName = "-";
    try {
      var ir = $app.findFirstRecordByData("iuran", "id", iuranId);
      if (ir) iuranName = ir.getString("kode") || ir.getString("nama") || "-";
    } catch (err) {
      console.error("tagihan_notify: gagal ambil iuran:", err);
    }

    var waktu = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
    var nominalStr = (nominal !== null && nominal !== undefined)
      ? "Rp " + Number(nominal).toLocaleString("id-ID")
      : "-";

    var jatuhStr = "-";
    if (jatuhTempo) {
      try {
        var d = new Date(jatuhTempo);
        jatuhStr = d.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
      } catch (err) {
        jatuhStr = jatuhTempo;
      }
    }

    var message = "🧾 *Tagihan Baru Dibuat*\n\n";
    message += "👤 *Warga:* " + info.name + " (No. " + info.noRumah + ")\n";
    message += "📂 *Iuran:* " + iuranName + "\n";
    message += "💰 *Nominal:* " + nominalStr + "\n";
    message += "📅 *Jatuh Tempo:* " + jatuhStr + "\n";
    message += "📌 *Status:* " + status + "\n";
    message += "🆔 *ID Tagihan:* " + tagihanId + "\n";
    message += "🕐 *Dibuat:* " + waktu + "\n";

    var adminUrl = baseUrl + "/_/#/collections/tagihan/records/" + tagihanId;
    var payload = {
      topic: "p2s",
      title: "🧾 Tagihan Baru: " + iuranName + " - " + info.noRumah,
      message: message,
      tags: ["money", "pocketbase", "dollar"],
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
      console.error("tagihan_notify: gagal kirim notifikasi, status:", res.statusCode);
    }
  } catch (err) {
    console.error("tagihan_notify: error onRecordAfterCreateSuccess:", err);
  }
}, "tagihan");

// ── 2. Notifikasi saat tagihan DIUPDATE (status pembayaran berubah) ──
onRecordAfterUpdateSuccess(function(e) {
  try {
    var record = e.record;
    if (!record) return;

    var baseUrl = "https://prestige2.sawangan.web.id";
    var tagihanId = record.getString("id") || record.get("id") || "";
    var wargaId = record.getString("warga");
    var iuranId = record.getString("iuran");
    var nominal = record.get("nominal");
    var status = record.getString("status_pembayaran") || "";

    if (!wargaId || !iuranId) return;

    var info = { name: "-", noRumah: "-", wa: "" };
    try {
      var wr = $app.findFirstRecordByData("warga", "id", wargaId);
      if (wr) {
        info.noRumah = wr.getString("no_rumah") || "-";
        info.wa = wr.getString("no_wa") || "";
        var uid = wr.getString("user");
        if (uid) {
          var ur = $app.findFirstRecordByData("users", "id", uid);
          if (ur) info.name = ur.getString("name") || "-";
        }
      }
    } catch (err) {
      console.error("tagihan_notify: gagal ambil warga:", err);
    }

    var iuranName = "-";
    try {
      var ir = $app.findFirstRecordByData("iuran", "id", iuranId);
      if (ir) iuranName = ir.getString("kode") || ir.getString("nama") || "-";
    } catch (err) {
      console.error("tagihan_notify: gagal ambil iuran:", err);
    }

    var waktu = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
    var nominalStr = (nominal !== null && nominal !== undefined)
      ? "Rp " + Number(nominal).toLocaleString("id-ID")
      : "-";

    var statusEmoji = "⏳";
    if (status === "Lunas") statusEmoji = "✅";
    else if (status === "Menunggu Konfirmasi") statusEmoji = "⏳";
    else if (status === "Belum Dibayar") statusEmoji = "🔴";

    var message = statusEmoji + " *Status Tagihan Diupdate*\n\n";
    message += "👤 *Warga:* " + info.name + " (No. " + info.noRumah + ")\n";
    message += "📂 *Iuran:* " + iuranName + "\n";
    message += "💰 *Nominal:* " + nominalStr + "\n";
    message += "📌 *Status:* " + status + "\n";
    message += "🆔 *ID Tagihan:* " + tagihanId + "\n";
    message += "🕐 *Diupdate:* " + waktu + "\n";

    var title = statusEmoji + " Tagihan " + iuranName + " - " + info.noRumah + ": " + status;
    var adminUrl = baseUrl + "/_/#/collections/tagihan/records/" + tagihanId;
    var payload = {
      topic: "p2s",
      title: title,
      message: message,
      tags: ["money", "pocketbase"],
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
      console.error("tagihan_notify: gagal kirim notifikasi, status:", res.statusCode);
    }
  } catch (err) {
    console.error("tagihan_notify: error onRecordAfterUpdateSuccess:", err);
  }
}, "tagihan");
