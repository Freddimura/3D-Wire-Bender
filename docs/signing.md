# Signing the installers (2026-12-11)

The installers built by `.github/workflows/build.yml` (on a `v*` tag, or by hand from the Actions tab) are
**without a certificate** until you add certificate secrets. They work, but each system asks first:

- **Windows** shows a SmartScreen warning ("Windows protected your PC" → More info → Run anyway).
- **macOS** refuses the first start. Open the app once, close the message, then choose *Open Anyway* in System
  Settings › Privacy & Security
  ([Apple's steps](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unidentified-developer-mh40616/mac)).

The Mac app gets an *ad-hoc* signature in this case: complete, but naming no developer. Without it an Apple
silicon Mac calls the downloaded app "damaged" and offers no *Open Anyway*. Installers built before 2026-12-24
have that fault; `xattr -cr "/Applications/Wire Bender.app"` in Terminal opens them. An app you build
yourself with `npm run dist:mac` and no certificate has the same fault once it is downloaded to another Mac.

Each platform is signed as soon as its secrets exist (GitHub › Settings › Secrets and variables › Actions).
Nothing else needs to change. The "Check signatures" step writes the result to the run's summary, and fails
the build if secrets were given but the installer still comes out unsigned, or if a Mac app's signature is not
complete. The Mac build also starts the app from the finished `.dmg`.

## macOS: Apple Developer Program (99 USD a year)

| Secret | What |
|---|---|
| `MAC_CSC_LINK` | Your *Developer ID Application* certificate exported from Keychain Access as a `.p12`, base64-encoded (`base64 -i cert.p12 \| pbcopy`) |
| `MAC_CSC_KEY_PASSWORD` | The password you gave the `.p12` |
| `APPLE_ID` | Your Apple ID e-mail (for notarization) |
| `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password from account.apple.com › Sign-In and Security |
| `APPLE_TEAM_ID` | The 10-character team ID from developer.apple.com › Membership |

With the first two the app is signed; with all five it is also notarized, so it opens without a warning.
electron-builder signs with the hardened runtime and its default entitlements (JIT for Electron).

## Windows: three ways, pick one

Certificates sold since June 2023 are kept on a hardware token or in a cloud HSM, so a plain `.pfx` file
is only possible with an older certificate. For signing in CI:

1. **Azure Artifact Signing** (formerly Trusted Signing, about 10 USD a month). Open to organizations in the
   EU, but to *individual* developers only in the USA and Canada
   ([Microsoft quickstart](https://learn.microsoft.com/azure/artifact-signing/quickstart)), so it needs a
   registered business here. Secrets: `AZURE_SIGN_ENDPOINT` (e.g. `https://weu.codesigning.azure.net`),
   `AZURE_SIGN_ACCOUNT`, `AZURE_SIGN_PROFILE`, and an app registration with the *Artifact Signing Certificate
   Profile Signer* role: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`.
2. **An existing `.pfx` certificate**: `WIN_CSC_LINK` (the file, base64-encoded) and `WIN_CSC_KEY_PASSWORD`.
3. **SignPath Foundation**: free signing for open-source projects built on GitHub ([signpath.org](https://signpath.org/)).
   This repository is public and GPL, so it may qualify. It works differently (SignPath signs the built file
   after an approval), so it would need its own workflow step. Not set up.

A certificate on a USB token (for example Certum's open-source certificate) can only sign on the computer
the token is plugged into: build with `npm run dist:win` there and sign the `.exe` with the token vendor's signing tool.

## Not done

- On the Mac the app downloads a new version but cannot install it by itself: macOS allows that only for an app
  signed with an Apple certificate. Once the Mac secrets above exist, add a `zip` target for the Mac in
  `package.json` and let `desktop/update-source.js` use electron-updater there as on Windows. See
  [releases.md](releases.md).
- Neither signing route has been tried yet, because no certificate exists. Run the workflow once after adding
  the secrets and check the summary.
