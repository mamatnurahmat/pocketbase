// Shared helpers untuk tagihan_generate.pb.js (tidak berakhiran .pb.js agar tidak di-autoload)

function requirePengurus(e) {
  var info = null;
  try {
    info = e.requestInfo();
  } catch (_) {}

  var auth = e.auth || (info && info.auth) || null;
  if (!auth) {
    return { ok: false, status: 401, error: 'Unauthorized: silakan login terlebih dahulu.' };
  }

  var isSuper = false;
  try {
    isSuper = typeof auth.isSuperuser === 'function' ? auth.isSuperuser() : false;
  } catch (_) {}

  if (isSuper) {
    return {
      ok: true,
      isSuperuser: true,
      actorName: auth.getString('email') || 'Superuser',
      actorRumah: 'ADMIN',
      body: (info && info.body) || {}
    };
  }

  var userId = auth.id || (typeof auth.getId === 'function' ? auth.getId() : '');
  var wargaRec = null;
  try {
    wargaRec = $app.findFirstRecordByData('warga', 'user', userId);
  } catch (_) {}

  if (!wargaRec || !wargaRec.getBool('pengurus')) {
    return { ok: false, status: 403, error: 'Forbidden: fitur ini hanya untuk pengurus.' };
  }

  return {
    ok: true,
    isSuperuser: false,
    actorName: auth.getString('name') || auth.getString('email') || userId,
    actorRumah: wargaRec.getString('no_rumah') || '-',
    body: (info && info.body) || {}
  };
}

function buildId(noRumah, iuranKode, existingById) {
  var cleanRumah = String(noRumah || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  var m = /^ipl-(\d{2})-(\d{2})$/i.exec(String(iuranKode || '').trim());
  if (m && cleanRumah.length === 3) {
    var mm = m[1];
    var yy = m[2];
    var legacyId = 'tag' + cleanRumah + 'ipl' + mm + 'a000';
    if (yy === '26' && !existingById[legacyId]) {
      return legacyId;
    }
    var yearId = 'tag' + cleanRumah + 'ipl' + yy + mm + '00';
    if (!existingById[yearId]) {
      return yearId;
    }
  }
  return '';
}

function sendSummaryNtfy(summary) {
  try {
    var lines = [
      '🧾 *Generate Tagihan IPL*',
      '',
      '📂 *Iuran:* ' + summary.iuran_kode,
      '👤 *Pengurus:* ' + summary.actor + ' (' + summary.actor_rumah + ')',
      '➕ *Dibuat:* ' + summary.created + ' tagihan',
      '✏️ *Diupdate:* ' + summary.updated + ' tagihan',
      '⏭️ *Dilewati:* ' + summary.skipped + ' tagihan',
      '💰 *Total Nominal Baru/Update:* Rp ' + Number(summary.total_nominal).toLocaleString('id-ID')
    ];
    $http.send({
      url: 'https://ntfy.sh',
      method: 'POST',
      body: JSON.stringify({
        topic: 'p2s',
        title: '🧾 Generate ' + summary.iuran_kode + ': ' + summary.created + ' baru, ' + summary.updated + ' update',
        message: lines.join('\n'),
        tags: ['money', 'pocketbase'],
        priority: 3,
        click: 'https://prestige2.sawangan.web.id/tagihan'
      }),
      headers: { 'Content-Type': 'application/json' },
      timeout: 15
    });
  } catch (err) {
    console.error('tagihan_generate: gagal kirim ntfy summary:', String(err));
  }
}

function computePlan(body) {
  var iuranId = String(body.iuran_id || '').trim();
  if (!iuranId) {
    return { error: 'iuran_id wajib diisi.', status: 400 };
  }

  var iuranRec = null;
  try {
    iuranRec = $app.findRecordById('iuran', iuranId);
  } catch (_) {}
  if (!iuranRec) {
    return { error: 'Iuran tidak ditemukan: ' + iuranId, status: 404 };
  }

  var iuranKode = iuranRec.getString('kode') || iuranId;
  var nominalDasar = body.nominal_dasar !== undefined && body.nominal_dasar !== null && body.nominal_dasar !== ''
    ? Number(body.nominal_dasar)
    : Number(iuranRec.getInt('nominal') || 0);
  if (isNaN(nominalDasar) || nominalDasar < 0) {
    return { error: 'nominal_dasar tidak valid.', status: 400 };
  }

  var potongan = body.potongan_non_kebersihan !== undefined && body.potongan_non_kebersihan !== null && body.potongan_non_kebersihan !== ''
    ? Number(body.potongan_non_kebersihan)
    : 35000;
  if (isNaN(potongan) || potongan < 0) {
    return { error: 'potongan_non_kebersihan tidak valid.', status: 400 };
  }

  var jatuhTempo = String(body.jatuh_tempo || iuranRec.getString('jatuh_tempo') || '').trim();
  if (!jatuhTempo) {
    return { error: 'jatuh_tempo wajib diisi.', status: 400 };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(jatuhTempo)) {
    jatuhTempo = jatuhTempo + ' 00:00:00.000Z';
  }

  var mode = String(body.mode || 'bulk').toLowerCase();
  var wargaIdsFilter = {};
  if (Array.isArray(body.warga_ids)) {
    for (var i = 0; i < body.warga_ids.length; i++) {
      wargaIdsFilter[String(body.warga_ids[i])] = true;
    }
  }
  var excludeStatus = {};
  if (Array.isArray(body.exclude_status_ids)) {
    for (var j = 0; j < body.exclude_status_ids.length; j++) {
      excludeStatus[String(body.exclude_status_ids[j])] = true;
    }
  }
  var updateExistingUnpaid = !!body.update_existing_unpaid;

  var overrideMap = {};
  if (Array.isArray(body.overrides)) {
    for (var k = 0; k < body.overrides.length; k++) {
      var ov = body.overrides[k];
      if (ov && ov.warga_id) {
        overrideMap[String(ov.warga_id)] = ov;
      }
    }
  }

  var allWarga = $app.findAllRecords('warga');
  var allUsers = $app.findAllRecords('users');
  var allStatus = $app.findAllRecords('status');
  var allTagihan = $app.findAllRecords('tagihan');

  var userNameById = {};
  for (var u = 0; u < allUsers.length; u++) {
    userNameById[allUsers[u].id] = allUsers[u].getString('name') || '';
  }
  var statusNameById = {};
  for (var s = 0; s < allStatus.length; s++) {
    statusNameById[allStatus[s].id] = allStatus[s].getString('nama') || '';
  }

  var existingForIuran = {};
  var existingById = {};
  for (var t = 0; t < allTagihan.length; t++) {
    var tr = allTagihan[t];
    existingById[tr.id] = true;
    if (tr.getString('iuran') === iuranId) {
      existingForIuran[tr.getString('warga')] = tr;
    }
  }

  allWarga.sort(function (a, b) {
    var na = a.getString('no_rumah') || '';
    var nb = b.getString('no_rumah') || '';
    return na < nb ? -1 : na > nb ? 1 : 0;
  });

  var items = [];
  var counts = { create: 0, update: 0, skip: 0 };
  var totalNominal = 0;

  for (var w = 0; w < allWarga.length; w++) {
    var wr = allWarga[w];
    var wid = wr.id;
    var statusId = wr.getString('status') || '';

    if (mode === 'selected' && !wargaIdsFilter[wid]) continue;
    if (statusId && excludeStatus[statusId]) continue;

    var noRumah = wr.getString('no_rumah') || '';
    var kebersihan = wr.getBool('kebersihan');
    var baseComputed = kebersihan ? nominalDasar : Math.max(0, nominalDasar - potongan);

    var ovItem = overrideMap[wid] || null;
    var finalNominal = baseComputed;
    var finalJatuhTempo = jatuhTempo;
    var forceSkip = false;
    var isCustom = false;

    if (ovItem) {
      if (ovItem.skip) forceSkip = true;
      if (ovItem.nominal !== undefined && ovItem.nominal !== null && ovItem.nominal !== '') {
        var ovNom = Number(ovItem.nominal);
        if (!isNaN(ovNom) && ovNom >= 0) {
          if (ovNom !== baseComputed) isCustom = true;
          finalNominal = ovNom;
        }
      }
      if (ovItem.jatuh_tempo) {
        var ovJt = String(ovItem.jatuh_tempo).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(ovJt)) ovJt = ovJt + ' 00:00:00.000Z';
        if (ovJt !== jatuhTempo) isCustom = true;
        finalJatuhTempo = ovJt;
      }
    }

    var ex = existingForIuran[wid] || null;
    var action = 'create';
    var reason = '';

    if (forceSkip) {
      action = 'skip';
      reason = 'Dilewati manual';
    } else if (ex) {
      var exStatus = ex.getString('status_pembayaran') || '';
      if (updateExistingUnpaid && exStatus === 'Belum Dibayar') {
        action = 'update';
        reason = 'Update tagihan Belum Dibayar';
      } else {
        action = 'skip';
        reason = 'Sudah ada (' + (exStatus || 'existing') + ')';
      }
    }

    counts[action] = (counts[action] || 0) + 1;
    if (action === 'create' || action === 'update') {
      totalNominal += finalNominal;
    }

    items.push({
      warga_id: wid,
      no_rumah: noRumah,
      nama_warga: userNameById[wr.getString('user')] || '',
      status_id: statusId,
      status_warga: statusNameById[statusId] || '',
      kebersihan: kebersihan,
      computed_nominal: baseComputed,
      final_nominal: finalNominal,
      jatuh_tempo: finalJatuhTempo,
      is_custom: isCustom,
      existing_tagihan_id: ex ? ex.id : null,
      existing_nominal: ex ? ex.getInt('nominal') : null,
      existing_status: ex ? ex.getString('status_pembayaran') : null,
      action: action,
      reason: reason
    });
  }

  return {
    status: 200,
    iuran: {
      id: iuranRec.id,
      kode: iuranKode,
      nominal: iuranRec.getInt('nominal'),
      jatuh_tempo: iuranRec.getString('jatuh_tempo')
    },
    params: {
      mode: mode,
      nominal_dasar: nominalDasar,
      potongan_non_kebersihan: potongan,
      jatuh_tempo: jatuhTempo,
      update_existing_unpaid: updateExistingUnpaid
    },
    summary: {
      total_target: items.length,
      create: counts.create,
      update: counts.update,
      skip: counts.skip,
      total_nominal: totalNominal
    },
    items: items,
    _existingById: existingById
  };
}

module.exports = {
  requirePengurus: requirePengurus,
  buildId: buildId,
  sendSummaryNtfy: sendSummaryNtfy,
  computePlan: computePlan
};
