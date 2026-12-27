'use strict';

/* Where a new version comes from: the repository's latest GitHub release (.github/workflows/build.yml publishes
   it), read through electron-updater. It compares the version, and checks each download against the checksum in
   the release.
   - Windows: electron-updater downloads the installer and runs it when the app closes.
   - Mac: macOS lets an app replace itself only when it is signed with an Apple certificate, which this one is
     not (docs/signing.md). So the .dmg is downloaded here and opened for the user. */

const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { mkdir, readdir, rename, rm } = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const RELEASES = 'https://github.com/Freddimura/3D-Wire-Bender/releases/download';

/** @typedef {typeof globalThis.fetch} Fetch */
/** @typedef {{ url: string, sha512: string }} ReleaseFile a file of the release, as latest-mac.yml lists it */

/**
 * The disk image for a processor.
 * @param {ReleaseFile[]} files
 * @param {string} arch 'arm64' or 'x64'
 * @returns {ReleaseFile}
 */
function diskImage(files, arch) {
  const found = (files || []).find(
    (file) => file && typeof file.url === 'string' && file.url.endsWith(`-${arch}.dmg`),
  );
  if (!found) throw new Error(`The release has no disk image for ${arch}`);
  /* it becomes a file name on this computer: a plain name only, never a path */
  if (!/^[\w-][\w.-]*$/.test(found.url)) throw new Error(`Unexpected file name: ${found.url}`);
  return found;
}

/** @param {string} file @returns {Promise<string>} */
async function sha512(file) {
  const hash = createHash('sha512');
  await pipeline(createReadStream(file), hash);
  return hash.digest('base64');
}

/**
 * Download a release file into a folder of its own and check it. A file that is already there and complete is
 * used as it is; anything else in the folder (an older version) is removed.
 * @param {object} options
 * @param {string} options.url
 * @param {ReleaseFile} options.file
 * @param {string} options.dir
 * @param {Fetch} options.fetch
 * @param {(percent: number) => void} options.onPercent
 * @param {AbortSignal} options.signal
 * @returns {Promise<string>} the path of the file
 */
async function downloadFile({ url, file, dir, fetch, onPercent, signal }) {
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, file.url);
  let cached = false;
  for (const name of await readdir(dir)) {
    if (name !== file.url) await rm(path.join(dir, name), { recursive: true, force: true });
    else if ((await sha512(target)) === file.sha512) cached = true;
  }
  if (cached) return target;

  const answer = await fetch(url, { signal });
  if (!answer.ok || !answer.body) throw new Error(`Download failed: HTTP ${answer.status}`);
  const total = Number(answer.headers.get('content-length')) || 0;
  let received = 0;
  const part = `${target}.part`;
  const body = Readable.fromWeb(/** @type {any} */ (answer.body));
  body.on('data', (chunk) => {
    received += chunk.length;
    if (total) onPercent(Math.min(100, (received / total) * 100));
  });
  try {
    await pipeline(body, createWriteStream(part), { signal });
    if ((await sha512(part)) !== file.sha512) {
      throw new Error('The downloaded file does not match its checksum');
    }
    await rename(part, target);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
  return target;
}

/** electron-updater, set to do nothing by itself. Loaded only in an installed app. */
function loadAutoUpdater() {
  const { autoUpdater } = require('electron-updater');
  autoUpdater.logger = null;
  autoUpdater.autoDownload = false;
  autoUpdater.disableWebInstaller = true;
  return autoUpdater;
}

/** @returns {import('./updater').UpdateSource} */
function windowsSource() {
  const autoUpdater = loadAutoUpdater();
  /* also when the user never presses the button: the installer runs once the app is closed */
  autoUpdater.autoInstallOnAppQuit = true;
  /** @type {import('electron-updater').UpdateCheckResult | null} */
  let found = null;
  return {
    how: 'restart',
    async check() {
      found = await autoUpdater.checkForUpdates();
      return found && found.isUpdateAvailable ? found.updateInfo.version : null;
    },
    async download(onPercent, signal) {
      const token = found.cancellationToken;
      const cancel = () => token.cancel();
      const progress = (/** @type {{ percent: number }} */ info) => onPercent(info.percent);
      signal.addEventListener('abort', cancel, { once: true });
      autoUpdater.on('download-progress', progress);
      try {
        await autoUpdater.downloadUpdate(token);
      } finally {
        signal.removeEventListener('abort', cancel);
        autoUpdater.off('download-progress', progress);
      }
    },
    async prepare() {},
    /* only now, with the windows closed: the installer ends a Wire Bender that is still running */
    finish: () => autoUpdater.quitAndInstall(true, true),
  };
}

/**
 * @param {object} options
 * @param {string} options.dir the folder for the disk image
 * @param {string} options.arch
 * @param {Fetch} options.fetch
 * @param {(file: string) => Promise<string>} options.openPath gives an error text, or ''
 * @returns {import('./updater').UpdateSource}
 */
function macSource({ dir, arch, fetch, openPath }) {
  const autoUpdater = loadAutoUpdater();
  /** @type {(import('electron-updater').UpdateInfo & { tag?: string }) | null} */
  let info = null;
  /** @type {ReleaseFile | null} */
  let chosen = null;
  let image = '';
  return {
    how: 'open',
    async check() {
      const found = await autoUpdater.checkForUpdates();
      info = found && found.isUpdateAvailable ? found.updateInfo : null;
      chosen = null;
      /* the disk image this version was installed from is not needed any more */
      if (!info) await rm(dir, { recursive: true, force: true });
      return info ? info.version : null;
    },
    async download(onPercent, signal) {
      const file = diskImage(info.files, arch);
      const tag = encodeURIComponent(info.tag || `v${info.version}`);
      const url = `${RELEASES}/${tag}/${encodeURIComponent(file.url)}`;
      image = await downloadFile({ url, file, dir, fetch, onPercent, signal });
      chosen = file;
    },
    async prepare() {
      if (!image || !chosen || (await sha512(image)) !== chosen.sha512) {
        throw new Error('The downloaded disk image failed verification');
      }
      const problem = await openPath(image);
      if (problem) throw new Error(problem);
    },
    finish() {},
  };
}

/**
 * The source for this copy of the app, or null when it cannot update itself: started with npm, or a system
 * without an installer.
 * @returns {import('./updater').UpdateSource | null}
 */
function updateSource() {
  const { app, net, shell } = require('electron');
  if (!app.isPackaged) return null;
  if (process.platform === 'win32') return windowsSource();
  if (process.platform !== 'darwin') return null;
  return macSource({
    dir: path.join(app.getPath('userData'), 'updates'),
    /* the Intel version on an Apple chip (Rosetta) moves to the version for that chip */
    arch: app.runningUnderARM64Translation ? 'arm64' : process.arch,
    fetch: /** @type {Fetch} */ (/** @type {unknown} */ (net.fetch.bind(net))),
    openPath: (file) => shell.openPath(file),
  });
}

module.exports = { RELEASES, diskImage, downloadFile, updateSource };
