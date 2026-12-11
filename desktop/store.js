'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function atomicWriteSync(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  // Flush the data to disk before the rename: after a power cut the rename can survive without it,
  // leaving an empty file where the settings or a part used to be
  fs.writeFileSync(tmp, content, 'utf8');
  try {
    const fd = fs.openSync(tmp, 'r+');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch (_) {
    // Best effort: a file system without fsync still gets the write and the rename
  }
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    // Windows fallback when destination is briefly locked by AV/indexer
    fs.copyFileSync(tmp, filePath);
    try {
      fs.unlinkSync(tmp);
    } catch (_) {
      /* the temporary file is replaced by the next write */
    }
  }
}

function safeId(id) {
  const raw = String(id || '');
  let cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid part ID');
  }
  /* an ID that had to change gets a short hash of the original, so two IDs that clean to the same name
     ("a b" and "a_b", or two long ones sharing 80 characters) keep two files */
  if (cleaned !== raw)
    cleaned =
      cleaned.slice(0, 71) + '-' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 8);
  return cleaned;
}

class DiskStore {
  constructor(userDataDir, opts = {}) {
    this.dataDir = path.join(userDataDir, 'data');
    this.partsDir = path.join(this.dataDir, 'parts');
    this.kvFile = path.join(this.dataDir, 'settings.json');
    this.winFile = path.join(this.dataDir, 'window-state.json');

    fs.mkdirSync(this.partsDir, { recursive: true });

    this.kv = this._loadJson(this.kvFile, {}, { keepDamaged: true });
    this._kvDirty = false;
    this._kvTimer = null;

    this._winDelayMs = Number.isFinite(opts.windowSaveDelayMs)
      ? Math.max(0, opts.windowSaveDelayMs)
      : 250;
    this._winState = null;
    this._winDirty = false;
    this._winTimer = null;
  }

  _loadJson(filePath, fallback, opts = {}) {
    try {
      if (!fs.existsSync(filePath)) return fallback;
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      throw new Error('not a JSON object');
    } catch (err) {
      console.warn(`[store] Could not read ${filePath}:`, err.message);
      // The next save replaces this file, so keep the damaged one beside it for recovery
      if (opts.keepDamaged)
        try {
          if (fs.existsSync(filePath)) fs.copyFileSync(filePath, `${filePath}.bad-${Date.now()}`);
        } catch (_) {
          /* no copy could be kept: the warning above is all there is */
        }
      return fallback;
    }
  }

  getAllKV() {
    return { ...this.kv };
  }

  setKV(key, value) {
    if (typeof key !== 'string' || !key) return;
    if (value === null || value === undefined) {
      delete this.kv[key];
    } else {
      this.kv[key] = String(value);
    }
    this._scheduleFlush();
  }

  deleteKV(key) {
    if (typeof key !== 'string' || !(key in this.kv)) return;
    delete this.kv[key];
    this._scheduleFlush();
  }

  _scheduleFlush() {
    this._kvDirty = true;
    if (this._kvTimer) return;
    this._kvTimer = setTimeout(() => {
      this._kvTimer = null;
      this.flushSync();
    }, 150);
  }

  flushSync() {
    if (this._kvTimer) {
      clearTimeout(this._kvTimer);
      this._kvTimer = null;
    }
    if (this._kvDirty) {
      try {
        atomicWriteSync(this.kvFile, JSON.stringify(this.kv, null, 2) + '\n');
        this._kvDirty = false;
      } catch (err) {
        console.error('[store] Failed to write settings.json:', err);
      }
    }
    this.flushWindowStateSync();
  }

  /* ---------- parts library (one JSON file per part in data/parts/) ---------- */
  listParts() {
    const out = [];
    let entries;
    try {
      entries = fs.readdirSync(this.partsDir, { withFileTypes: true });
    } catch (_) {
      return out;
    }
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.json')) continue;
      const full = path.join(this.partsDir, ent.name);
      try {
        const rec = JSON.parse(fs.readFileSync(full, 'utf8'));
        if (rec && typeof rec === 'object') {
          if (!rec.id) rec.id = ent.name.slice(0, -5);
          out.push(rec);
        }
      } catch (err) {
        console.warn(`[store] Skipping unreadable part file ${ent.name}:`, err.message);
      }
    }
    out.sort((a, b) => (Number(b.updated) || 0) - (Number(a.updated) || 0));
    return out;
  }

  savePart(id, record) {
    const sid = safeId(id);
    const doc = { ...record, id: sid };
    const file = path.join(this.partsDir, `${sid}.json`);
    atomicWriteSync(file, JSON.stringify(doc, null, 2) + '\n');
    return doc;
  }

  deletePart(id) {
    const sid = safeId(id);
    const file = path.join(this.partsDir, `${sid}.json`);
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
    return true;
  }

  /* ---------- window state ---------- */
  getWindowState() {
    if (this._winDirty && this._winState) return { ...this._winState };
    return this._loadJson(this.winFile, { width: 1440, height: 900, maximized: false });
  }

  saveWindowState(state, opts = {}) {
    if (!state || typeof state !== 'object') return;
    this._winState = { ...state };
    this._winDirty = true;
    if (opts && opts.immediate) {
      this.flushWindowStateSync();
      return;
    }
    if (this._winTimer) {
      clearTimeout(this._winTimer);
      this._winTimer = null;
    }
    this._winTimer = setTimeout(() => {
      this._winTimer = null;
      this.flushWindowStateSync();
    }, this._winDelayMs);
  }

  flushWindowStateSync() {
    if (this._winTimer) {
      clearTimeout(this._winTimer);
      this._winTimer = null;
    }
    if (!this._winDirty || !this._winState) return false;
    try {
      atomicWriteSync(this.winFile, JSON.stringify(this._winState, null, 2) + '\n');
      this._winDirty = false;
      return true;
    } catch (err) {
      console.error('[store] Failed to write window-state.json:', err);
      return false;
    }
  }
}

module.exports = { DiskStore };
