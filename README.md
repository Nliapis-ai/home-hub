# Home Hub

A free, local-first Android dashboard for your own Home Assistant installation.

**Alpha.** A first signed pre-release is available:
[v0.3.2-alpha](https://github.com/Nliapis-ai/home-hub/releases/tag/v0.3.2-alpha).
It does first-run setup, imports your own rooms and lights, controls the lights
you select (on/off, brightness, colour), shows power/energy readings read-only,
and has an explicit offline demo. Do not use it for safety-critical equipment.

**Rooms:** each room card has one button that switches the room's available lights on or off, one at a time, stopping at the first light that does not reach the requested state. It is an explicit tap only (never dwell).

**Accessibility (opt-in, Settings):** large buttons and text, and dwell: rest a mouse,
pen or eye-control pointer on a light's on/off button, a bar fills, and the light is
switched once. Touch is unchanged, dwell never sends brightness or colour, and it
needs a real pointer movement before it arms. Not yet tested on a real device.

Verify the download before installing. The release signer certificate SHA-256 is
`9e29b197829477e413d64bc754775da101b9af23ae9ac1b4e6950a7f268674db` (also in
[docs/release-cert.sha256](docs/release-cert.sha256)), and the APK hash is listed
in the release's `SHA256SUMS.txt`.

## What you need

- An Android device running Android 6.0 or newer.
- Your own Home Assistant installation and a token created in your Home Assistant
  user profile. Use a dedicated non-administrator account where possible. A token
  is a credential with that account's permissions; selecting lights in this app
  does not reduce the token's server-side privileges.
- Network access from the Android device to Home Assistant.

Maintainers: [docs/RELEASING.md](docs/RELEASING.md) describes owner-held release
signing.

Install and first connection (English/Ελληνικά): [docs/INSTALL.md](docs/INSTALL.md).

See [docs/DEVICES.md](docs/DEVICES.md) for adding Tapo, Hue and Govee devices to
Home Assistant, [SECURITY.md](SECURITY.md) for the threat model and private
reporting, and [CONTRIBUTING.md](CONTRIBUTING.md) to help.

Home Hub does not directly pair Tapo, Hue or Govee devices. Add supported devices
to Home Assistant using the appropriate integrations first. Available controls
vary by device and integration. There is no claim of universal brand support.

## First run

1. Open Home Hub and choose to connect your own Home Assistant, or explicitly
   choose the offline demo.
2. Enter your Home Assistant address and token. HTTPS is recommended. If you
   explicitly enable insecure local HTTP, credentials and commands are not
   encrypted in transit; use only a trusted private network.
3. Verify the connection and choose the rooms/lights to display. Discovery and
   selection must never switch a real light.
4. Control selected lights only through explicit taps. Missing or stale readings
   must not be interpreted as devices being off.
5. Use Settings to edit the selection or forget the connection. Revoking the
   token in Home Assistant is a separate server-side action.

There is no vendor account, subscription, advertising service or application
backend. Connections go to the Home Assistant endpoint you configure. Home
Assistant and its integrations may themselves use vendor cloud services.

## Development

The web interface uses browser-native JavaScript modules without an npm runtime
dependency. Node.js 22 or newer is needed for developer scripts. Android builds
need JDK 17 or newer, Android SDK 36 and the Gradle/Android plugin dependencies.
The wrapper download requires internet on a machine without an existing cache;
`--offline` only works after the build dependencies are cached.

Run from this repository's root:

```powershell
npm test
```

```powershell
npm run test:browser
```

The browser test uses locally installed Chrome, a temporary local-only test
server and an isolated browser profile. Set CHROME to another compatible Chrome
executable if necessary. Screenshots and logs go into ignored verification/.

```powershell
npm run sync:android
```

```powershell
.\android\gradlew.bat -p android assembleDebug
```

```powershell
npm run check:release
```

Set JAVA_HOME and ANDROID_HOME for your machine. Never commit local.properties,
credentials, keystores, private configuration, browser profiles or generated APKs
into source history. Debug APKs are for development; a public release needs a
separately protected release signing key and a verified release build.

The packaging check verifies bundled web hashes and some source-hygiene rules;
it is not a complete security, privacy or license audit.

## Synthetic Android integration test

After installing a debug build on a designated test Android device, run the
native smoke test with its exact serial and the PC's reachable private IPv4
interface. The debug build enables WebView debugging; release builds do not.

```powershell
npm run test:native -- <test-device-serial> <private-PC-interface-IPv4>
```

This starts a temporary authenticated synthetic server on that PC interface,
opens only `org.homehub.dashboard`, submits generated test credentials, selects
synthetic lights/readings, sends three explicit synthetic light commands
(on, brightness and RGB), checks reload/rollback persistence, readings-only and
stale/recovery behavior, and verifies that Forget also clears native credentials
from demo. Switch/sensor commands are explicitly tested as rejected.
It must start from an unconfigured test installation. It does not contact a
real Home Assistant or any real smart device. Do not run it against an existing
user-configured Home Hub installation. The server closes and the temporary
DevTools forwarding is removed when the runner exits. Do not weaken network
security or change firewall settings merely to make this test pass.

## Verified development milestone

The initial milestone was tested on a Huawei Android 8 tablet as a separate
`org.homehub.dashboard` installation. It is still a development preview, not a
signed public release or a universal device-compatibility certification.

The current 0.3.0 preview adds separately selected, read-only switch states and
power/energy sensors. It passed 39 frontend tests, 74 native offline checks,
browser tests, Android debug/release builds and debug lint. On the Huawei,
synthetic tests verified true zero versus Unknown, readings-only dashboards,
hiding stale sensor figures, recovery, and native rejection of non-light
commands. The discovery template has since worked once against one real Home
Assistant installation (read-only, no commands sent). Other Home Assistant versions
and setups are untested; synthetic-server tests do not establish compatibility.

- The initial milestone passed 22 frontend tests and 46 offline native checks.
- The 0.2.0 lighting preview then passed 31 frontend tests and 60 offline native
  endpoint/parser/source-regression checks. The real-device synthetic test
  verified explicit brightness and RGB payloads, with no command from changing
  drafts or opening the extra controls.
- Headless Chrome exercised onboarding, explicit demo, selection, dashboard,
  English/Greek, credential-form retention and three screen sizes with no
  unexpected external browser requests or runtime exceptions.
- Android debug/release builds and debug lint passed; release APK is unsigned.
- A real-device test against an authenticated synthetic server verified invalid
  credentials, discovery, saving two lights, one explicit synthetic command,
  unavailable-light interlock, reload without replay and Forget-from-demo.
- The test connection was forgotten and the new app stopped after verification.
  No real Home Assistant, vendor account or smart light was used.

Host checks run the real HTTPS transport against local TLS servers: a trusted
certificate works, and an untrusted certificate or one for a different hostname is
refused before the token is written. HTTPS against a real Home Assistant behind a
public certificate (for example Nabu Casa or Let's Encrypt) is still untested.

Remaining release gates include real Home Assistant version compatibility,
HTTPS trust on supported Android versions, wider cancellation-race coverage,
network interruption/resume, release signing and broader capability coverage.
The installed 0.2.0 preview additionally passed synthetic on-device cancellation
while verification was delayed and cancellation immediately after verification
committed, restoring the previous selection without replaying commands.
The native source review is not a complete penetration test. Static checks of
cancellation/selection logic do not establish every real-device race outcome.

## Scope and release gates

Before calling a milestone complete, verify the Android build, onboarding with a
synthetic local server, invalid credentials, selection persistence, disconnect,
late replies, offline/resume behavior, unavailable devices, explicit-only
commands and representative portrait/landscape layouts. Real-home checks require
the owner's permission. No private home or existing installation is a test fixture.

Public releases must additionally pass a source/secret/license review, have
reproducible build instructions and record known limitations. Smart-plug switch
control, richer capability support and direct brand connectors are not implied
by the initial light-selection milestone.

## License

Original project code is MIT-licensed. See LICENSE and THIRD_PARTY_NOTICES.txt.
Product and organization names remain the property of their respective owners;
this is an independent project.
