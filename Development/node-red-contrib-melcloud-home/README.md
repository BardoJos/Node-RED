# MELCloud Home for Node-RED

Version 1.3.0 supports configured control values in the Node-RED editor and dynamic values supplied through `msg.payload`. It also adds optional read-back verification after a control command.

## Keep your device IDs private

The actual device IDs are **not included** in this source package. They belong in a local file named `melcloud-private.json` next to `melcloud-home.js`.

1. Copy `melcloud-private.example.json` to `melcloud-private.json`.
2. Replace the three placeholder IDs with the IDs from your MELCloud account.
3. Keep `melcloud-private.json` out of Git. The supplied `.gitignore` excludes it.
4. Restart Node-RED after changing the file.

The loader also supports an alternate path through the environment variable `MELCLOUD_PRIVATE_CONFIG`.

Example private configuration:

```json
{
  "devices": [
    { "key": "kamer", "name": "Kamer", "id": "YOUR_PRIVATE_ID" },
    { "key": "slaapkamer", "name": "Slaapkamer", "id": "YOUR_PRIVATE_ID" },
    { "key": "werkkamer", "name": "Werkkamer", "id": "YOUR_PRIVATE_ID" }
  ]
}
```

## Node editor

For `status` and `control`, enter a **Device key** such as `kamer`, `slaapkamer`, or `werkkamer`. The key is resolved server-side to the private ID.

In Control mode, tick only the fields you want to send. Dynamic payload values override editor values.

## Dynamic input examples

Set power and temperature:

```js
msg.deviceKey = "kamer";
msg.payload = { power: true, setTemperature: 20.5 };
return msg;
```

Set mode, fan and vanes:

```js
msg.deviceKey = "werkkamer";
msg.payload = {
  operationMode: "Cool",
  setFanSpeed: "Auto",
  vaneVerticalDirection: "Auto",
  vaneHorizontalDirection: "Auto"
};
return msg;
```

Alternatively, use `msg.payload.deviceKey` or `msg.payload.device`.

`msg.deviceId` and `msg.payload.deviceId` remain supported for advanced flows, but avoid putting raw IDs into flows that you intend to publish or commit to GitHub.

## Required existing files

This update replaces `melcloud-home.html`, `melcloud-home.js`, `lib/control.js`, and `lib/devices.js`. Keep your existing `lib/auth.js` and `lib/client.js` beside these files; the main node imports them.

## Safety note

The power, temperature, mode, fan and vane controls have been tested successfully on the user's MELCloud units. Do not assume untested settings are supported. Test changes individually.


## Separate device-list node

The palette now includes **MELCloud device list** as a separate node. Select the same MELCloud account configuration used by the control node. Trigger it with an Inject node. Output 2 returns the available ATA devices and their private `deviceKey` aliases (where configured), names, building and capabilities. Device UUIDs are not included in the output. Output 1 is reserved for errors.

The private file `melcloud-private.json` remains outside this public package. Keep it beside `melcloud-home.js` on the Node-RED host, or set `MELCLOUD_PRIVATE_CONFIG` to its absolute path. Never commit that file.


## Version 1.3.0 – optional control verification

Enable **Verify after control** in the main node editor to request a fresh device status after a control command. The result includes `payload.verification` with `performed`, `matches`, `mismatches`, per-field requested/actual values, and the full read-back status.

Verification can also be selected per message with `msg.verify = true` or disabled with `msg.verify = false`; a message-level value overrides the editor setting. A mismatch immediately after a command is not necessarily a failed command: MELCloud or the unit may need time to apply the change. The read-back is an observation at that moment, not a guarantee of eventual state.

When verification is disabled, the result explicitly reports that no read-back was performed.
