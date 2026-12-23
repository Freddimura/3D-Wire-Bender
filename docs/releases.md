# Publishing a new version (2026-12-23)

Installed apps look at the repository's **latest GitHub release** and download it by themselves
(`desktop/updater.js`, `desktop/update-source.js`). So publishing a release reaches every user.

## Steps

1. Raise the version in a pull request and merge it: `npm version 0.3.0 --no-git-tag-version` changes
   `package.json` and `package-lock.json`.
2. Tag that commit on `main` and push the tag:

   ```sh
   git checkout main && git pull
   git tag v0.3.0
   git push origin v0.3.0
   ```

3. `.github/workflows/build.yml` tests, builds both installers and publishes the release once both are finished.
   It stops when the tag and `package.json` disagree.

Push the tag only; do not create the release on the GitHub page, because the workflow creates it.
A tag such as `v0.3.0-beta.1` becomes a test version: it is on the releases page, but installed apps skip it.
A run started by hand from the Actions tab builds the installers without publishing anything.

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
- **Trust:** without certificates, what protects an update is the encrypted connection to GitHub and the checksum
  in the release. Whoever can push a tag here can update every installed app, so protect the GitHub account with
  two-factor sign-in.
