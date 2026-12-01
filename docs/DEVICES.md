# Adding your devices (Tapo, Hue, Govee and others)

Home Hub is an alpha-stage Android dashboard. It does not pair with lamps, plugs
or hubs itself. It talks only to **your own Home Assistant (HA)**. The path is
always:

1. Add the device to Home Assistant, using the right HA integration.
2. Check in Home Assistant that the device appears and works there.
3. Connect Home Hub to Home Assistant and choose which lights and readings to show.

If a device does not work in Home Assistant, it will not work in Home Hub.
Whether a given model works depends on its Home Assistant integration, the
device firmware and your network. Nothing here is a promise that any model works.

## What Home Hub shows today

- **Lights:** on/off, brightness and RGB colour, where the light entity reports
  that it supports them. Home Hub only sends commands to lights.
- **Switches and plugs:** state shown read-only. There is **no switch or plug
  control yet**.
- **Power and energy sensors:** shown read-only. A missing or stale reading is
  shown as unknown, never as zero.
- Not supported: direct vendor pairing, vendor cloud logins, cameras, vacuums,
  scenes, climate and anything else that is not a light.

## Brand notes

The notes below come from the Home Assistant documentation at the time of
research. Integrations change between HA versions, so always check the current
page for your device. Items marked "not confirmed" were not verified.

### Tapo (TP-Link)

- HA integration: **TP-Link Smart Home** (`tplink`), built into Home Assistant.
- Control is local over your LAN, but setup asks for your TP-Link cloud account
  credentials (the email is case-sensitive) for Tapo and newer Kasa devices.
- Some firmware needs **Third-Party Compatibility** enabled in the Tapo app
  (Tapo Lab) before HA can connect.
- HA creates `switch` entities (plugs, wall switches, power strips), `light`
  entities (bulbs, strips, dimmers) and energy-monitoring `sensor` entities on
  devices that support it. It also creates camera and vacuum entities, which
  Home Hub ignores.
- Tapo and newer Kasa devices do not report total consumption, so that sensor
  can show as unavailable.
- Not documented by HA: whether a specific plug exposes separate power and
  energy sensors. On one tested setup, a Tapo P110 showed up as a switch plus
  separate current-consumption (W), today's and this month's consumption (kWh)
  sensors, and Home Hub displayed them read-only. Other models and firmware may
  differ, so check the entities in HA.
- Plugs appear in Home Hub as read-only switch states only.

### Philips Hue

- With a Hue Bridge: HA integration **Philips Hue** (`hue`), built in, local.
  The V2 (square) bridge has full support and instant updates. The V1 (round)
  bridge is discontinued, is polled, and has fewer features.
- Each Hue room and zone gets a light entity in HA, but these are **disabled by
  default**. Enable them in the integration's entity list if you want them.
- Without a bridge (Bluetooth-only bulbs): a separate integration, **Philips Hue
  BLE** (`hue_ble`), exists in recent HA versions. It needs a Bluetooth
  connection from the HA host (not from your phone), and bulbs must be in
  pairing mode. Not confirmed: which entity types it creates (lights are
  expected).

### Govee

- HA integration: **Govee Lights Local** (`govee_light_local`), built in, local
  LAN only, available since HA 2024.2.
- The device must support the LAN API and have local/LAN control switched on in
  the Govee Home app. The exact name of that toggle is not confirmed from an
  official page, so follow Govee's own guide and the HA page. Only some models
  are supported; check the model list in the HA documentation.
- Not confirmed: the exact entity types created (lights are expected).
- Community projects (for example govee2mqtt or HACS integrations) exist, but
  they are not part of Home Assistant core and were not verified here.

### Other brands

Any device that Home Assistant exposes as a `light` entity can appear in Home
Hub; switches and power/energy sensors appear read-only. That is the whole
model. There is no per-brand code in Home Hub.

## Connecting Home Hub

1. In Home Assistant, open your user profile (bottom of the sidebar), go to the
   **Security** tab and create a **long-lived access token**. Copy it right away;
   Home Assistant will not show it again.
2. Consider creating a dedicated, non-administrator HA user for this. This is a
   least-privilege suggestion from this project, not an official HA
   recommendation. Home Hub cannot reduce what a token is allowed to do on the
   server.
3. In Home Hub, enter your HA address and the token, verify, and pick the lights
   and readings to show.

## Troubleshooting

- **A light shows as unavailable:** it is unavailable in Home Assistant too.
  Check power, Wi-Fi and the integration there first.
- **A room or light is missing, or the area name looks wrong:** rooms come from
  Home Assistant areas. Assign the device or entity to an area in HA. For Hue,
  make sure the room light entities are enabled.
- **A reading is empty or shows unknown:** the device may not report it (for
  example total consumption on Tapo), or the entity is unavailable. Unknown is
  not zero.
- **HTTP versus HTTPS:** HTTPS is recommended. Plain HTTP works only if you
  explicitly turn it on and the address is on a private LAN; credentials and
  commands are then not encrypted in transit. Use it only on a network you trust.
- **Token revoked or rejected:** create a new token in the HA profile and enter
  it again in Home Hub. Use "Forget" in Home Hub settings to remove the stored
  connection (accessibility settings are device preferences and are kept). Revoking a token in HA is a separate step done on the server.

## Trademarks

Tapo, TP-Link, Kasa, Philips Hue, Govee and Home Assistant are names that belong
to their respective owners. They are used here only to describe compatibility.
Home Hub is an independent project and is not affiliated with or endorsed by them.
