'use strict';

const fs = require('node:fs');
const path = require('node:path');

function atomicWriteSync(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    // Windows fallback when destination is briefly locked by AV/indexer
    fs.copyFileSync(tmp, filePath);
    try {
      fs.unlinkSync(tmp);
    } catch (_) {}
  }
}

function safeId(id) {
  const cleaned = String(id || '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid part ID');
  }
  return cleaned;
}

class DiskStore {
  constructor(userDataDir) {
    this.dataDir = path.join(userDataDir, 'data');
    this.partsDir = path.join(this.dataDir, 'parts');
    this.kvFile = path.join(this.dataDir, 'settings.json');
    this.winFile = path.join(this.dataDir, 'window-state.json');

    fs.mkdirSync(this.partsDir, { recursive: true });

    this.kv = this._loadJson(this.kvFile, {});
    this._kvDirty = false;
    this._kvTimer = null;
  }

  _loadJson(filePath, fallback) {
    try {
      if (!fs.existsSync(filePath)) return fallback;
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (err) {
      console.warn(`[store] Could not read ${filePath}:`, err.message);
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
    if (!this._kvDirty) return;
    try {
      atomicWriteSync(this.kvFile, JSON.stringify(this.kv, null, 2) + '\n');
      this._kvDirty = false;
    } catch (err) {
      console.error('[store] Failed to write settings.json:', err);
    }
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
    return this._loadJson(this.winFile, { width: 1440, height: 900, maximized: false });
  }

  saveWindowState(state) {
    try {
      atomicWriteSync(this.winFile, JSON.stringify(state, null, 2) + '\n');
    } catch (_) {}
  }
}

module.exports = { DiskStore };
