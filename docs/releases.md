# Publishing a new version (2026-12-23)

Installed apps look at the repository's **latest GitHub release** and download it by themselves
(`desktop/updater.js`, `desktop/update-source.js`). So publishing a release reaches every user.

## Steps

1. Raise the version in a pull request and merge it: `npm version 0.3.0 --no-git-tag-version` changes
   `package.json` and `package-lock.json`.
2. On GitHub open [Actions › Build Desktop Installers](https://github.com/Freddimura/3D-Wire-Bender/actions/workflows/build.yml),
   press **Run workflow**, leave the branch on `main`, tick **Publish the version in package.json…** and run it.
3. The workflow tests, builds both installers, and creates the tag `v0.3.0` and the release once both are finished.
   It stops at the start when that version is published already.

Pushing the tag `v0.3.0` from a terminal does the same; it must match `package.json`. Do not create the release on
the releases page yourself, because the workflow creates it. A version such as `0.3.0-beta.1` becomes a test version:
it is on the releases page, but installed apps skip it. Without the tick, a run builds the installers and publishes
nothing.

## What a release holds

| File | For |
|---|---|
| `Wire-Bender-Setup-<version>.exe` | Windows installer |
| `Wire-Bender-<version>-arm64.dmg`, `-x64.dmg` | Mac, Apple chip and Intel |
| `latest.yml`, `latest-mac.yml` | The version and the checksum of each installer. The app reads these. |
| `*.blockmap` | Lets a Windows app download only the parts that changed |

Keep these names: the app asks for exactly them, and GitHub changes spaces in file names.

## Taking a bad version back

Delete the release on GitHub (the one before becomes the latest) and publish a fixed version with a higher
number. An app that has already installed the bad version does not go back by itself.

## Limits

- **Mac:** the user drags the new version onto Applications. Installing by itself needs an Apple certificate
  ([signing.md](signing.md)).
- **Apple chip:** the Mac installers are built on an Intel machine, because GitHub often has no free Apple chip one.
  The build checks the signature of both apps but can start only the Intel one. Before a release, a run with
  `macos-latest` in `build.yml` starts the Apple chip one.
- **Trust:** without certificates, what protects an update is the encrypted connection to GitHub and the checksum
  in the release. Whoever can push to this repository can update every installed app, so protect the GitHub account with
  two-factor sign-in.
