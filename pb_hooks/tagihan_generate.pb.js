// Hook: Endpoint Pengurus — Preview, Generate (Bulk / Per-Warga), dan Custom Update Tagihan IPL
console.log('tagihan_generate: loaded v1');

// ── 1. POST /api/p2s/tagihan/preview (dry-run, tidak mengubah DB) ──
routerAdd('POST', '/api/p2s/tagihan/preview', function (e) {
  try {
    var lib = require(__hooks + '/tagihan_generate.helper.js');
    var gate = lib.requirePengurus(e);
    if (!gate.ok) {
      return e.json(gate.status, { error: gate.error });
    }
    var plan = lib.computePlan(gate.body);
    if (plan.error) {
      return e.json(plan.status || 400, { error: plan.error });
    }
    delete plan._existingById;
    return e.json(200, plan);
  } catch (err) {
    console.error('tagihan_generate preview error:', String(err));
    return e.json(500, { error: String(err) });
  }
});

// ── 2. POST /api/p2s/tagihan/generate (eksekusi atomik bulk / per-warga) ──
routerAdd('POST', '/api/p2s/tagihan/generate', function (e) {
  try {
    var lib = require(__hooks + '/tagihan_generate.helper.js');
    var gate = lib.requirePengurus(e);
    if (!gate.ok) {
      return e.json(gate.status, { error: gate.error });
    }
    var plan = lib.computePlan(gate.body);
    if (plan.error) {
      return e.json(plan.status || 400, { error: plan.error });
    }

    var syncMaster = !!gate.body.sync_master_iuran;
    var skipNtfy = !!gate.body.skip_notify;
    var existingById = plan._existingById;
    var results = [];
    var createdCount = 0;
    var updatedCount = 0;
    var skippedCount = 0;
    var totalNominal = 0;

    $app.runInTransaction(function (txApp) {
      var tagihanColl = txApp.findCollectionByNameOrId('tagihan');

      if (syncMaster) {
        var iuranRec = txApp.findRecordById('iuran', plan.iuran.id);
        iuranRec.set('nominal', plan.params.nominal_dasar);
        txApp.save(iuranRec);
      }

      for (var i = 0; i < plan.items.length; i++) {
        var it = plan.items[i];
        if (it.action === 'skip') {
          skippedCount++;
          results.push({
            warga_id: it.warga_id,
            no_rumah: it.no_rumah,
            action: 'skipped',
            tagihan_id: it.existing_tagihan_id,
            nominal: it.existing_nominal,
            reason: it.reason
          });
          continue;
        }

        if (it.action === 'create') {
          var rec = new Record(tagihanColl);
          var detId = lib.buildId(it.no_rumah, plan.iuran.kode, existingById);
          if (detId) {
            rec.set('id', detId);
            existingById[detId] = true;
          }
          rec.set('warga', it.warga_id);
          rec.set('iuran', plan.iuran.id);
          rec.set('jatuh_tempo', it.jatuh_tempo);
          rec.set('nominal', it.final_nominal);
          rec.set('status_pembayaran', 'Belum Dibayar');
          txApp.save(rec);

          createdCount++;
          totalNominal += it.final_nominal;
          results.push({
            warga_id: it.warga_id,
            no_rumah: it.no_rumah,
            action: 'created',
            tagihan_id: rec.id,
            nominal: it.final_nominal,
            jatuh_tempo: it.jatuh_tempo
          });
        } else if (it.action === 'update' && it.existing_tagihan_id) {
          var exRec = txApp.findRecordById('tagihan', it.existing_tagihan_id);
          exRec.set('nominal', it.final_nominal);
          exRec.set('jatuh_tempo', it.jatuh_tempo);
          txApp.save(exRec);

          updatedCount++;
          totalNominal += it.final_nominal;
          results.push({
            warga_id: it.warga_id,
            no_rumah: it.no_rumah,
            action: 'updated',
            tagihan_id: exRec.id,
            nominal: it.final_nominal,
            jatuh_tempo: it.jatuh_tempo
          });
        }
      }
    });

    if (!skipNtfy && (createdCount > 0 || updatedCount > 0)) {
      lib.sendSummaryNtfy({
        iuran_kode: plan.iuran.kode,
        actor: gate.actorName,
        actor_rumah: gate.actorRumah,
        created: createdCount,
        updated: updatedCount,
        skipped: skippedCount,
        total_nominal: totalNominal
      });
    }

    return e.json(200, {
      ok: true,
      iuran: plan.iuran,
      summary: {
        created: createdCount,
        updated: updatedCount,
        skipped: skippedCount,
        total_nominal: totalNominal
      },
      results: results
    });
  } catch (err) {
    console.error('tagihan_generate execute error:', String(err));
    return e.json(500, { error: String(err) });
  }
});

// ── 3. PATCH /api/p2s/tagihan/custom (update custom 1 atau beberapa tagihan) ──
routerAdd('PATCH', '/api/p2s/tagihan/custom', function (e) {
  try {
    var lib = require(__hooks + '/tagihan_generate.helper.js');
    var gate = lib.requirePengurus(e);
    if (!gate.ok) {
      return e.json(gate.status, { error: gate.error });
    }

    var body = gate.body || {};
    var items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) {
      return e.json(400, { error: 'items wajib diisi minimal 1 tagihan.' });
    }

    var allowPaidOverride = !!body.allow_paid_override;
    var updated = [];
    var rejected = [];

    $app.runInTransaction(function (txApp) {
      for (var i = 0; i < items.length; i++) {
        var it = items[i] || {};
        var tid = String(it.tagihan_id || '').trim();
        if (!tid) {
          rejected.push({ tagihan_id: '', error: 'tagihan_id kosong' });
          continue;
        }

        var rec = null;
        try {
          rec = txApp.findRecordById('tagihan', tid);
        } catch (_) {}
        if (!rec) {
          rejected.push({ tagihan_id: tid, error: 'Tagihan tidak ditemukan' });
          continue;
        }

        var curStatus = rec.getString('status_pembayaran') || '';
        if (curStatus === 'Lunas' && !allowPaidOverride) {
          rejected.push({ tagihan_id: tid, error: 'Tagihan sudah Lunas (aktifkan allow_paid_override untuk memaksa)' });
          continue;
        }

        var changed = false;
        if (it.nominal !== undefined && it.nominal !== null && it.nominal !== '') {
          var nom = Number(it.nominal);
          if (isNaN(nom) || nom < 0) {
            rejected.push({ tagihan_id: tid, error: 'Nominal tidak valid' });
            continue;
          }
          rec.set('nominal', nom);
          changed = true;
        }

        if (it.jatuh_tempo !== undefined && it.jatuh_tempo !== null && String(it.jatuh_tempo).trim() !== '') {
          var jt = String(it.jatuh_tempo).trim();
          if (/^\d{4}-\d{2}-\d{2}$/.test(jt)) jt = jt + ' 00:00:00.000Z';
          rec.set('jatuh_tempo', jt);
          changed = true;
        }

        if (it.status_pembayaran !== undefined && it.status_pembayaran !== null && String(it.status_pembayaran).trim() !== '') {
          var st = String(it.status_pembayaran).trim();
          if (st !== 'Belum Dibayar' && st !== 'Menunggu Konfirmasi' && st !== 'Lunas') {
            rejected.push({ tagihan_id: tid, error: 'Status pembayaran tidak valid: ' + st });
            continue;
          }
          rec.set('status_pembayaran', st);
          changed = true;
        }

        if (changed) {
          txApp.save(rec);
          updated.push({
            tagihan_id: rec.id,
            nominal: rec.getInt('nominal'),
            jatuh_tempo: rec.getString('jatuh_tempo'),
            status_pembayaran: rec.getString('status_pembayaran')
          });
        }
      }
    });

    return e.json(200, {
      ok: true,
      updated_count: updated.length,
      rejected_count: rejected.length,
      updated: updated,
      rejected: rejected
    });
  } catch (err) {
    console.error('tagihan_generate custom update error:', String(err));
    return e.json(500, { error: String(err) });
  }
});

// ── 4. POST /api/p2s/iuran/create (buat master iuran baru oleh pengurus) ──
routerAdd('POST', '/api/p2s/iuran/create', function (e) {
  try {
    var lib = require(__hooks + '/tagihan_generate.helper.js');
    var gate = lib.requirePengurus(e);
    if (!gate.ok) {
      return e.json(gate.status, { error: gate.error });
    }

    var body = gate.body || {};
    var kode = String(body.kode || '').trim().toUpperCase();
    if (!kode) {
      return e.json(400, { error: 'Kode iuran wajib diisi (contoh: IPL-01-27).' });
    }

    var nominal = Number(body.nominal);
    if (isNaN(nominal) || nominal < 0) {
      return e.json(400, { error: 'Nominal tidak valid.' });
    }

    var jatuhTempo = String(body.jatuh_tempo || '').trim();
    if (!jatuhTempo) {
      return e.json(400, { error: 'Jatuh tempo wajib diisi.' });
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(jatuhTempo)) {
      jatuhTempo = jatuhTempo + ' 00:00:00.000Z';
    }

    var keterangan = String(body.keterangan || '').trim();
    if (!keterangan) {
      var km = /^IPL-(\d{2})-(\d{2})$/i.exec(kode);
      if (km) {
        keterangan = 'Iuran Pengelolaan Lingkungan Bulan ' + Number(km[1]) + ' 20' + km[2];
      } else {
        keterangan = kode;
      }
    }

    // Cek duplikat kode (case-insensitive)
    var allIuran = $app.findAllRecords('iuran');
    var existingIds = {};
    for (var i = 0; i < allIuran.length; i++) {
      existingIds[allIuran[i].id] = true;
      if (String(allIuran[i].getString('kode') || '').trim().toUpperCase() === kode) {
        return e.json(409, { error: 'Iuran dengan kode ' + kode + ' sudah ada.' });
      }
    }

    var coll = $app.findCollectionByNameOrId('iuran');
    var rec = new Record(coll);
    var im = /^IPL-(\d{2})-(\d{2})$/i.exec(kode);
    if (im) {
      var detId = 'iuranipl' + im[2] + 'bln' + im[1];
      if (!existingIds[detId]) {
        rec.set('id', detId);
      }
    }
    rec.set('kode', kode);
    rec.set('nominal', nominal);
    rec.set('jatuh_tempo', jatuhTempo);
    rec.set('keterangan', keterangan);
    $app.save(rec);

    return e.json(200, {
      ok: true,
      iuran: {
        id: rec.id,
        kode: rec.getString('kode'),
        nominal: rec.getInt('nominal'),
        jatuh_tempo: rec.getString('jatuh_tempo'),
        keterangan: rec.getString('keterangan')
      }
    });
  } catch (err) {
    console.error('tagihan_generate create iuran error:', String(err));
    return e.json(500, { error: String(err) });
  }
});
