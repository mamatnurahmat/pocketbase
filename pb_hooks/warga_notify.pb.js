// Hook: Kirim notifikasi ke ntfy.sh/p2s saat warga baru terdaftar atau data warga diupdate
// Catatan: seluruh helper di-inline agar aman di Goja JS VM isolated scope (PocketBase v0.40+).
console.log('warga_notify: loaded v2 (inline helpers)');

// ── 1. Notifikasi saat warga BARU dibuat ──
onRecordAfterCreateSuccess(function(e) {
  try {
    var record = e.record;
    if (!record) return;

    var baseUrl = 'https://prestige2.sawangan.web.id';
    var wargaId = record.getString('id') || record.get('id') || '';
    var noRumah = record.getString('no_rumah') || '-';
    var noWa = record.getString('no_wa') || '';
    var userId = record.getString('user');
    var statusId = record.getString('status');
    var pengurus = record.getBool('pengurus');
    var agama = record.getString('agama') || '';

    var userInfo = { name: '-', email: '' };
    if (userId) {
      try {
        var ur = $app.findFirstRecordByData('users', 'id', userId);
        if (ur) {
          userInfo.name = ur.getString('name') || '-';
          userInfo.email = ur.getString('email') || '';
        }
      } catch (err) {
        console.error('warga_notify: gagal ambil user:', err);
      }
    }

    var statusName = '-';
    if (statusId) {
      try {
        var sr = $app.findFirstRecordByData('status', 'id', statusId);
        if (sr) statusName = sr.getString('nama') || sr.getString('tipe') || '-';
      } catch (err) {
        console.error('warga_notify: gagal ambil status:', err);
      }
    }

    var waktu = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

    var message = '🏠 *Warga Baru Terdaftar*\n\n';
    message += '🏠 *No. Rumah:* ' + noRumah + '\n';
    message += '👤 *Nama:* ' + userInfo.name + '\n';
    if (noWa) message += '📱 *No. WA:* ' + noWa + '\n';
    message += '📧 *Email:* ' + userInfo.email + '\n';
    message += '🏷️ *Status:* ' + statusName + '\n';
    if (agama) message += '🕌 *Agama:* ' + agama.charAt(0).toUpperCase() + agama.slice(1) + '\n';
    if (pengurus) message += '⭐ *Peran:* Pengurus\n';
    message += '🆔 *ID Warga:* ' + wargaId + '\n';
    message += '🕐 *Terdaftar:* ' + waktu + '\n';

    var payload = {
      topic: 'p2s',
      title: '🏠 Warga Baru: ' + userInfo.name + ' (No. ' + noRumah + ')',
      message: message,
      tags: ['house', 'pocketbase', 'wave'],
      priority: 4,
      click: baseUrl + '/_/#/collections/warga/records/' + wargaId
    };

    var res = $http.send({
      url: 'https://ntfy.sh',
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
      timeout: 30
    });
    if (res.statusCode < 200 || res.statusCode >= 300) {
      console.error('warga_notify: gagal kirim notifikasi, status:', res.statusCode);
    }
  } catch (err) {
    console.error('warga_notify: error onRecordAfterCreateSuccess:', err);
  }
}, 'warga');

// ── 2. Notifikasi saat data warga DIUPDATE ──
onRecordAfterUpdateSuccess(function(e) {
  try {
    var record = e.record;
    if (!record) return;

    var baseUrl = 'https://prestige2.sawangan.web.id';
    var wargaId = record.getString('id') || record.get('id') || '';
    var noRumah = record.getString('no_rumah') || '-';
    var noWa = record.getString('no_wa') || '';
    var userId = record.getString('user');
    var statusId = record.getString('status');
    var pengurus = record.getBool('pengurus');
    var agama = record.getString('agama') || '';

    var oldRec = null;
    try {
      oldRec = record.original ? record.original() : null;
    } catch (err) {}

    var oldNoRumah = oldRec ? (oldRec.getString('no_rumah') || '') : noRumah;
    var oldNoWa = oldRec ? (oldRec.getString('no_wa') || '') : noWa;
    var oldStatusId = oldRec ? (oldRec.getString('status') || '') : statusId;
    var oldPengurus = oldRec ? (oldRec.getBool('pengurus') || false) : pengurus;
    var oldAgama = oldRec ? (oldRec.getString('agama') || '') : agama;

    var changes = [];
    if (oldNoRumah !== noRumah) {
      changes.push('No. Rumah: ' + (oldNoRumah || '-') + ' → ' + noRumah);
    }
    if (oldNoWa !== noWa) {
      changes.push('No. WA: ' + (oldNoWa || '-') + ' → ' + (noWa || '-'));
    }
    if (oldStatusId !== statusId) {
      var oldStatusName = '-';
      var newStatusName = '-';
      if (oldStatusId) {
        try {
          var osr = $app.findFirstRecordByData('status', 'id', oldStatusId);
          if (osr) oldStatusName = osr.getString('nama') || osr.getString('tipe') || '-';
        } catch (err) {}
      }
      if (statusId) {
        try {
          var nsr = $app.findFirstRecordByData('status', 'id', statusId);
          if (nsr) newStatusName = nsr.getString('nama') || nsr.getString('tipe') || '-';
        } catch (err) {}
      }
      changes.push('Status: ' + oldStatusName + ' → ' + newStatusName);
    }
    if (oldPengurus !== pengurus) {
      changes.push('Peran: ' + (oldPengurus ? 'Pengurus' : 'Warga') + ' → ' + (pengurus ? 'Pengurus' : 'Warga'));
    }
    if (oldAgama !== agama) {
      changes.push('Agama: ' + (oldAgama || '-') + ' → ' + (agama || '-'));
    }

    if (changes.length === 0) return;

    var userInfo = { name: '-', email: '' };
    if (userId) {
      try {
        var ur = $app.findFirstRecordByData('users', 'id', userId);
        if (ur) userInfo.name = ur.getString('name') || '-';
      } catch (err) {}
    }

    var waktu = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

    var message = '✏️ *Data Warga Diupdate*\n\n';
    message += '👤 *Warga:* ' + userInfo.name + ' (No. ' + noRumah + ')\n';
    message += '📋 *Perubahan:*\n';
    for (var i = 0; i < changes.length; i++) {
      message += '  ' + (i + 1) + '. ' + changes[i] + '\n';
    }
    message += '\n🆔 *ID Warga:* ' + wargaId + '\n';
    message += '🕐 *Diupdate:* ' + waktu + '\n';

    var payload = {
      topic: 'p2s',
      title: '✏️ Data Warga Diupdate: ' + userInfo.name + ' (No. ' + noRumah + ')',
      message: message,
      tags: ['pencil', 'pocketbase'],
      priority: 3,
      click: baseUrl + '/_/#/collections/warga/records/' + wargaId
    };

    var res = $http.send({
      url: 'https://ntfy.sh',
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
      timeout: 30
    });
    if (res.statusCode < 200 || res.statusCode >= 300) {
      console.error('warga_notify: gagal kirim notifikasi, status:', res.statusCode);
    }
  } catch (err) {
    console.error('warga_notify: error onRecordAfterUpdateSuccess:', err);
  }
}, 'warga');
