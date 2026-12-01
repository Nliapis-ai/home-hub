# Security policy

Home Hub is alpha software. Please do not use it for safety-critical equipment.

## Reporting a vulnerability

Please report security problems **privately**, not in a public issue.

Use GitHub private vulnerability reporting: open the repository's **Security**
tab and choose **Report a vulnerability** (Security Advisories). Describe what
you found, the steps to reproduce it and the version. Do not include real
tokens, real addresses or private device names; redact them.

If the **Report a vulnerability** button is not available, open a minimal public
issue that only asks for a private contact. Do not put any details of the
problem in that issue.

This is a small volunteer project, so no response time is guaranteed.

## Supported versions

While the project is in alpha, only the **latest** version is supported. Fixes
are not backported.

## Threat model in plain words

- The Home Assistant token is stored on the device in encrypted form. The web
  layer (JavaScript) does not store the token.
- Accessibility settings (large targets, dwell on/off and time) are kept in a small plain
  file on the device. It holds no secret and is not removed by "Forget". Dwell
  only ever sends the same on/off light command as a tap, after a visible countdown.
- Plain HTTP is off by default. It is opt-in, and only for private LAN addresses.
  It does not encrypt credentials or commands, so use it only on a trusted network.
- The native WebView bridge is available only to the web files bundled inside
  the app, not to remote pages.
- Commands are limited to lights. Switches, plugs and sensors are read-only, and
  the native layer rejects commands for anything that is not a light.
- There is no analytics, advertising, vendor account or cloud backend. Traffic
  goes only to the Home Assistant address you configure. Home Assistant and its
  integrations may use vendor clouds on their own.

Not covered: a compromised phone, a compromised Home Assistant server, or an
attacker who already has your token. This is not a full penetration test or audit.

## What you should do

- Create a **dedicated Home Assistant user** for Home Hub, ideally without
  administrator rights. A token carries that account's permissions on the
  server; choosing lights in the app does not reduce them.
- **Revoke the token** in Home Assistant if the device is lost, sold or
  retired. Using "Forget" in the app removes the local copy only.
- Prefer HTTPS. Keep Home Assistant updated.
