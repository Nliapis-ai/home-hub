# Contributing

Thanks for helping. Home Hub is an alpha project; small, focused changes are best.

## Running checks

Node.js 22 or newer is required.

- `npm test` runs the web unit tests.
- `npm run test:browser` runs the browser test. It needs Chrome installed
  (set `CHROME` to another compatible executable if needed).
- `npm run test:a11y` runs the accessibility browser test (fake bridge, real
  mouse events). It needs Chrome installed and takes about 40 seconds.
- Native checks (from the repository root, JDK 17 or newer):

  ```
  javac -d android/tests/out android/tests/HostChecks.java android/tests/TlsChecks.java android/app/src/main/java/org/homehub/dashboard/EndpointPolicy.java android/app/src/main/java/org/homehub/dashboard/Transport.java android/app/src/main/java/org/homehub/dashboard/AccessibilityPrefs.java
  java -cp android/tests/out org.homehub.dashboard.HostChecks android
  ```

  The last argument is the path to the `android/` directory. With it, extra
  source-regression checks run, and they read the generated release
  `BuildConfig`, so run a Gradle release build first. Without the argument only
  the endpoint and parser checks run.
- `npm run test:native -- <test-device-serial> <private-PC-IPv4>` runs the
  on-device smoke test against a synthetic server. Use only a dedicated test
  device with an unconfigured Home Hub install; it replaces any saved connection.
  An Android emulator works well: pass `emulator-5554` and your PC's private LAN
  address. See the README.
- Android build: `npm run sync:android`, then the Gradle wrapper in `android/`
  (for example `assembleDebug`). This needs JDK 17 or newer and Android SDK 36.
- `npm run check:release` checks bundled asset hashes and some hygiene rules.
  It is not a security or licence audit.

## Safety rules to keep

- No command path for non-light entities without explicit review. Switches,
  plugs and sensors stay read-only for now.
- Unknown is never shown as zero. Missing or stale readings must stay visibly unknown.
- No network access from the web layer. All traffic goes through the native layer
  to the user's own Home Assistant.
- The token is never stored in JavaScript, browser storage or logs.
- Keep JavaScript syntax safe for old WebViews (Chrome 70): no optional
  chaining, nullish coalescing or other newer syntax.
- Discovery and selection must never switch a real device.

## Pull request checklist

- [ ] Tests pass (`npm test`, plus the others your change touches)
- [ ] `node scripts/sync-android.mjs` and `node scripts/check-release.mjs` pass
- [ ] Safety rules above are respected
- [ ] No tokens, real URLs, device or room names in code, tests or screenshots
- [ ] Docs updated if behaviour changed

## Never commit

`local.properties`, keystores (`.jks`, `.keystore`), APK/AAB files, `.env`
files, browser profiles, tokens or any private configuration.

## Issues

Do not put private data in issues. Redact tokens, Home Assistant URLs and
device names. For vulnerabilities, follow SECURITY.md instead of opening an issue.

## Licence

By contributing you agree that your contribution is licensed under the MIT
licence of this project.
