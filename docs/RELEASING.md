# Releasing Home Hub

This page is for the **maintainer** who holds the release key. Nothing here
should ever be run by, or handed to, an automated assistant: the key and its
password stay with you.

Home Hub is alpha. Publish every release on GitHub as a **pre-release** until
the open gates in the README are closed.

Examples use PowerShell on Windows. Replace the paths with your own: `$JDK` is a
JDK 17 or newer folder and `$SDK` is your Android SDK folder (it contains
`build-tools`). Set them once per terminal:

```powershell
$JDK = "C:\path\to\jdk"
$SDK = "C:\path\to\Android\Sdk"
$env:JAVA_HOME = $JDK
$env:ANDROID_HOME = $SDK
```

## 1. Create the release key (once, on your own machine)

Run this in your own terminal. `keytool` asks for the passwords interactively, so
they never appear in a command line or in shell history.

```powershell
& "$JDK\bin\keytool.exe" -genkeypair -v -keystore "D:\keys\home-hub-release.p12" -storetype PKCS12 -alias homehub -keyalg RSA -keysize 4096 -validity 10000
```

- Pick a strong password and store it in a password manager.
- Make at least **two offline backups** of the `.p12` file in different places.
- **If you lose the key you can never ship an update that installs over existing
  installs.** Users would have to uninstall and reconnect.
- **If the key leaks, treat it as a serious incident.** Whoever has it can sign an
  update that Android installs *over* a user's existing Home Hub. That update runs
  with the same app identity and can use the encrypted Home Assistant token stored
  by the app. Users would need to uninstall, **revoke the Home Assistant token**,
  and install a build signed with a new key.
- Never put the key, its password or a copy of it in the repository, an issue, a
  screenshot, chat, or CI secrets for a public repo. `.gitignore` already blocks
  `*.jks`, `*.keystore`, `*.p12` and `*.pfx`.

## 2. Build a signed release

**Easiest way:** run the helper script in your own terminal (with `JAVA_HOME` set
to a JDK 17 or newer). It runs the tests, asks for the key password, builds with
`clean assembleRelease`, clears the password afterwards, verifies the signature,
and writes the APK and its checksum into the git-ignored `verification\` folder.
Switch the keyboard to English before typing the password.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-signed-release.ps1
```

Pass `-KeyFile` and `-Alias` if your key is somewhere else or named differently.
Read the script first; it is short. The manual steps below do the same thing.

### Manual steps

Do the checks first, **without** any key variables in the environment:

```powershell
npm test
npm run sync:android
npm run check:release
```

Then set the signing variables only for the Gradle step and always clear them
afterwards. The build is `clean` on purpose: an old APK left in the output folder
(for example one signed with a test key) must never be mistaken for this build.

```powershell
try {
  $env:HOME_HUB_KEYSTORE = "D:\keys\home-hub-release.p12"
  $env:HOME_HUB_KEY_ALIAS = "homehub"
  $p = Read-Host "Key password" -AsSecureString
  $env:HOME_HUB_KEYSTORE_PASSWORD = [System.Net.NetworkCredential]::new("", $p).Password
  $env:HOME_HUB_KEY_PASSWORD = $env:HOME_HUB_KEYSTORE_PASSWORD
  .\android\gradlew.bat -p android clean assembleRelease
} finally {
  Remove-Item Env:HOME_HUB_* -ErrorAction SilentlyContinue
}
```

For a PKCS12 key created as above, the store and key password are the same. If
the signing variables are missing, Gradle builds `app-release-unsigned.apk`
instead, and the verification below fails for it. The signed APK is
`android\app\build\outputs\apk\release\app-release.apk`.

## 3. Verify the signature

```powershell
npm run verify:apk -- android\app\build\outputs\apk\release\app-release.apk
```

This runs the Android SDK `apksigner` and fails for unsigned or tampered APKs,
for APKs signed with the Android **debug** certificate, and for APKs with more
than one signer. It prints the signer certificate SHA-256 and the APK SHA-256.
It needs `ANDROID_HOME` and `JAVA_HOME` (JDK 17 or newer).

**First release only:** write the signer certificate SHA-256 into the release
notes and the README, and commit it as the single line in
`docs/release-cert.sha256`. From then on the check also **fails if the signer
certificate does not match that file**, which catches a wrong key or a test-signed
build. Do not edit that file again unless you deliberately rotate the key.

## 4. Installing over the debug build changes the signature

A release-signed APK **cannot update** an install that was signed with the debug
certificate. Android refuses with `INSTALL_FAILED_UPDATE_INCOMPATIBLE`. To use the
release build on a device that has a debug build, you must uninstall the debug
build first, which **erases the saved connection and encrypted token**. Plan to
reconnect. Test the first release on a spare device if you can.

## 5. Publish

1. All tests pass, CI is green, `git status` is clean, and the version is bumped
   (`versionCode` must never go down and should go up for every release; keep
   `versionName` and `package.json` equal).
2. Tag the commit, for example `v0.3.1-alpha`.
3. Create a GitHub release marked **pre-release**. Attach only:
   - `home-hub-<version>-alpha.apk` (a renamed copy of the verified `app-release.apk`)
   - `SHA256SUMS.txt` containing the APK SHA-256
4. Release notes: what changed, **alpha** wording, the signer certificate SHA-256,
   the install steps (allow installs from your browser or file manager once), and
   the known gaps from the README.
5. **Never** upload a debug APK, an unsigned APK, the keystore, or anything from
   the `verification/` folder.

## 6. If something goes wrong

- A bad release: delete the release (or its APK asset), publish a fixed version
  with a higher `versionCode`, and say so in the notes. Copies already installed
  stay on users' devices until they update.
- A suspected key leak: stop releasing, delete the affected releases, tell users
  what to do (see section 1: uninstall, revoke the Home Assistant token, install a
  build from a new key), and create a new key.
