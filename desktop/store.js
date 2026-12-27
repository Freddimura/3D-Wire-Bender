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

let tmpSeq = 0;

/* The same write without holding up the main process, which also carries the serial bytes to the board: an fsync
   on a slow disk takes tens of milliseconds. Its temporary file has its own name, so a flushSync() on quit can
   write the file while this one is still under way. stillWanted() is asked right before the rename. */
async function atomicWrite(filePath, content, stillWanted) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${++tmpSeq}.async.tmp`;
  const file = await fs.promises.open(tmp, 'w');
  try {
    await file.writeFile(content, 'utf8');
    try {
      await file.sync();
    } catch (_) {
      // Best effort: a file system without fsync still gets the write and the rename
    }
  } finally {
    await file.close();
  }
  const dropTmp = () => {
    try {
      fs.unlinkSync(tmp);
    } catch (_) {
      /* temporary file already removed or inaccessible */
    }
  };
  if (!stillWanted()) {
    dropTmp();
    return false;
  }
  try {
    /* synchronous, so nothing can come between the question above and the rename */
    fs.renameSync(tmp, filePath);
  } catch (err) {
    // Windows fallback when destination is briefly locked by AV/indexer
    fs.copyFileSync(tmp, filePath);
    dropTmp();
  }
  return true;
}

const WIN_RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

function safeId(id) {
  const raw = String(id || '');
  let cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid part ID');
  }
  /* an ID that had to change, or matches a Windows reserved device name, gets a short hash */
  if (cleaned !== raw || WIN_RESERVED.test(cleaned))
    cleaned =
      cleaned.slice(0, 71) + '-' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 8);
  return cleaned;
}

class DiskStore {
  /**
   * @param {string} userDataDir
   * @param {{windowSaveDelayMs?: number, onSaveFailed?: (reason: string) => void}} [opts] onSaveFailed: the
   *   settings could not be written; called once until a write works again
   */
  constructor(userDataDir, opts = {}) {
    this.dataDir = path.join(userDataDir, 'data');
    this.partsDir = path.join(this.dataDir, 'parts');
    this.kvFile = path.join(this.dataDir, 'settings.json');
    this.winFile = path.join(this.dataDir, 'window-state.json');

    fs.mkdirSync(this.partsDir, { recursive: true });

    this.kv = this._loadJson(this.kvFile, {}, { keepDamaged: true });
    this._kvDirty = false;
    this._kvTimer = null;
    /* counts the changes, so a write knows whether it still holds the newest settings */
    this._kvVersion = 0;
    /* the background write under way, or null */
    this._kvWrite = null;
    this._onSaveFailed = opts.onSaveFailed || (() => {});
    this._saveFailedTold = false;

    /* the parts whose write or delete is under way, by file name */
    this._partWrites = new Map();
    this._partDeletes = new Set();
    /* the part writes and deletes one after another */
    this._partQueue = Promise.resolve();

    this._winDelayMs = Number.isFinite(opts.windowSaveDelayMs)
      ? Math.max(0, opts.windowSaveDelayMs)
      : 250;
    this._winState = null;
    this._winDirty = false;
    this._winTimer = null;
    this._winWrite = null;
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
    if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(this.kv, key)) return;
    delete this.kv[key];
    this._scheduleFlush();
  }

  _scheduleFlush() {
    this._kvDirty = true;
    this._kvVersion++;
    this._armFlush();
  }

  _armFlush() {
    /* one write at a time: a change during a write is saved by the next one */
    if (this._kvTimer || this._kvWrite) return;
    this._kvTimer = setTimeout(() => {
      this._kvTimer = null;
      this._kvWrite = this._flushKV().finally(() => {
        this._kvWrite = null;
        if (this._kvDirty && !this._kvFailed) this._armFlush();
      });
    }, 150);
  }

  /** Write the settings in the background. A failed write is tried again with the next change, and on quit. */
  async _flushKV() {
    const version = this._kvVersion;
    this._kvFailed = false;
    try {
      /* flushSync() saved these settings meanwhile (or a newer change arrived): stale copy must not write */
      const wrote = await atomicWrite(
        this.kvFile,
        JSON.stringify(this.kv, null, 2) + '\n',
        () => this._kvDirty && version === this._kvVersion,
      );
      if (wrote && version === this._kvVersion) this._kvDirty = false;
      this._saveFailedTold = false;
    } catch (err) {
      this._kvFailed = true;
      console.error('[store] Failed to write settings.json:', err);
      if (!this._saveFailedTold) this._onSaveFailed(err.code || err.message);
      this._saveFailedTold = true;
    }
  }

  /** Write everything that is pending now and wait for it: for quitting, where nothing runs afterwards. */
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
    for (const sid of this._partDeletes) {
      try {
        fs.rmSync(this._partFile(sid), { force: true });
        this._partDeletes.delete(sid);
      } catch (err) {
        console.error(`[store] Failed to delete part ${sid}:`, err);
      }
    }
    for (const [sid, doc] of this._partWrites) {
      try {
        atomicWriteSync(this._partFile(sid), JSON.stringify(doc, null, 2) + '\n');
        this._partWrites.delete(sid);
      } catch (err) {
        console.error(`[store] Failed to write part ${sid}:`, err);
      }
    }
    this.flushWindowStateSync();
  }

  /* ---------- parts library (one JSON file per part in data/parts/) ---------- */
  listParts() {
    const byId = new Map();
    let entries;
    try {
      entries = fs.readdirSync(this.partsDir, { withFileTypes: true });
    } catch (_) {
      entries = [];
    }
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.json')) continue;
      const sid = ent.name.slice(0, -5);
      if (this._partDeletes.has(sid)) continue;
      const full = path.join(this.partsDir, ent.name);
      try {
        const rec = JSON.parse(fs.readFileSync(full, 'utf8'));
        if (rec && typeof rec === 'object' && !Array.isArray(rec)) {
          if (!rec.id) rec.id = sid;
          byId.set(sid, rec);
        }
      } catch (err) {
        console.warn(`[store] Skipping unreadable part file ${ent.name}:`, err.message);
      }
    }
    for (const [sid, doc] of this._partWrites) byId.set(sid, { ...doc });
    const out = [...byId.values()];
    out.sort((a, b) => (Number(b.updated) || 0) - (Number(a.updated) || 0));
    return out;
  }

  _partFile(sid) {
    return path.join(this.partsDir, `${sid}.json`);
  }

  /** @param {() => Promise<unknown>} work */
  _queuePart(work) {
    const done = this._partQueue.then(work);
    /* the caller gets the failure; the next part is written all the same */
    this._partQueue = done.then(
      () => {},
      () => {},
    );
    return done;
  }

  /** Write a part in the background, like the settings. Resolves with the saved record; a failed write rejects. */
  async savePart(id, record) {
    const sid = safeId(id);
    const doc = { ...record, id: sid };
    this._partDeletes.delete(sid);
    this._partWrites.set(sid, doc);
    await this._queuePart(async () => {
      try {
        /* flushSync() saved it meanwhile, or a newer record of this part is waiting */
        const wanted = () => this._partWrites.get(sid) === doc;
        if (wanted())
          await atomicWrite(this._partFile(sid), JSON.stringify(doc, null, 2) + '\n', wanted);
      } finally {
        if (this._partWrites.get(sid) === doc) this._partWrites.delete(sid);
      }
    });
    return doc;
  }

  async deletePart(id) {
    const sid = safeId(id);
    this._partWrites.delete(sid);
    this._partDeletes.add(sid);
    await this._queuePart(async () => {
      try {
        if (this._partDeletes.has(sid)) await fs.promises.rm(this._partFile(sid), { force: true });
      } finally {
        this._partDeletes.delete(sid);
      }
    });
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
    this._armWindowFlush();
  }

  _armWindowFlush() {
    if (this._winTimer || this._winWrite) return;
    this._winTimer = setTimeout(() => {
      this._winTimer = null;
      this._winWrite = this._flushWindowState().finally(() => {
        this._winWrite = null;
        if (this._winDirty) this._armWindowFlush();
      });
    }, this._winDelayMs);
  }

  /** Write the window's place in the background: it is saved while the window is dragged, also during a run. */
  async _flushWindowState() {
    const state = this._winState;
    try {
      const wrote = await atomicWrite(
        this.winFile,
        JSON.stringify(state, null, 2) + '\n',
        () => this._winDirty && this._winState === state,
      );
      if (wrote && this._winState === state) this._winDirty = false;
    } catch (err) {
      /* tried again with the next change, and on quit */
      console.error('[store] Failed to write window-state.json:', err);
    }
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
