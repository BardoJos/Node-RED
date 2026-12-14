# Node-RED MELCloud Home

A Node-RED integration for **MELCloud Home** and Mitsubishi Electric
air-conditioning devices.

The node supports device discovery, status retrieval, device control,
authentication-token refresh, and connection testing. Account
credentials are shared through a configuration node, while friendly
device keys keep MELCloud device identifiers out of ordinary flow
definitions.

## Features

-   Shared MELCloud Home account configuration.
-   Username, password, and cached tokens stored through Node-RED's
    credential system.
-   Automatic authentication and token refresh through the
    authentication module.
-   Device discovery and status retrieval.
-   Device control with individually enabled settings.
-   Per-message action, device, and control-value overrides.
-   Optional read-back verification with field-by-field comparisons.
-   Serialized message processing per MELCloud Home node.
-   Three outputs for errors, dashboard/connection status, and action
    results.
-   Account connection status events forwarded to connected MELCloud
    Home nodes.

## Requirements

-   Node-RED.
-   A valid MELCloud Home account.
-   The package runtime files and dependencies, including:
    -   `./lib/auth`
    -   `./lib/client`
    -   `./lib/devices`
    -   `./lib/control`
-   The private device mapping/configuration required by the deployment.

The editor and runtime files supplied for this integration do not
specify the package name, dependency versions, supported
Node.js/Node-RED versions, or the schema and location of
`melcloud-private.json`. Confirm these details in the complete package
before publishing installation instructions.

## Installation

Install the complete package using the Node-RED package deployment
method used in your environment. Restart Node-RED after installation and
locate **MELCloud Home** in the palette.

For a local development installation, place the package in the Node-RED
user directory and install the dependencies declared by its
`package.json`.

> Add the published npm package name and verified installation command
> here when they are known.

## Configuration

### MELCloud Home Account

Create a **MELCloud Home Account** configuration node and enter:

  Field      Description
  ---------- ---------------------------------------
  Name       Friendly name shown in the editor.
  E-mail     MELCloud Home account e-mail address.
  Password   MELCloud Home account password.

The runtime reads the username and password from `node.credentials`. It
also restores cached authentication tokens from the `tokens` credential.

Tokens are managed automatically:

1.  The account node attempts to authenticate when it starts.
2.  It tests the MELCloud connection after obtaining an access token.
3.  It saves exported tokens back into Node-RED credentials.
4.  Before processing an action, it ensures that the account is
    connected and obtains a valid access token.
5.  The **Refresh token** action explicitly invokes the authentication
    module's refresh operation and saves the resulting tokens.

Do not enter or maintain tokens manually. Multiple MELCloud Home nodes
can use the same account configuration.

### MELCloud Device Key

Create a **MELCloud Device Key** configuration for each device.

  Field                Description
  -------------------- -----------------------------------------------------
  Name                 Friendly name, for example `Woonkamer`.
  Device Key           Private flow-friendly key, for example `woonkamer`.
  MELCloud Device ID   The device's MELCloud identifier.

The runtime uses the configured device key to resolve a device ID. The
editor code indicates that device UUIDs are deliberately loaded
server-side from `melcloud-private.json`; keep private device mappings
out of shareable flow exports and public repositories.

The exact file schema and deployment location are defined by the
accompanying package implementation, not by the runtime code shown here.

### MELCloud Home node

Add a **MELCloud Home** node, select an account, and choose one of the
following actions:

  Action         Description                            Device required
  -------------- ------------------------------------ -----------------
  `list`         Retrieve available ATA devices.                     No
  `status`       Retrieve one device's status.                      Yes
  `control`      Send control values to one device.                 Yes
  `refresh`      Refresh the authentication token.                   No
  `connection`   Test the MELCloud connection.                       No

The action can be selected in the editor or overridden with
`msg.action`.

## Input message

The node has one input. It accepts the following message properties:

  -----------------------------------------------------------------------
  Property                            Description
  ----------------------------------- -----------------------------------
  `msg.action`                        Optional action override.

  `msg.deviceKey`                     Private device key identifying the
                                      device.

  `msg.device`                        Alternative device-key property.

  `msg.deviceId`                      Direct MELCloud device ID override.
                                      Use cautiously in shareable flows.

  `msg.payload.deviceKey`             Alternative device key when the
                                      payload is an object.

  `msg.payload.device`                Alternative device key when the
                                      payload is an object.

  `msg.payload.deviceId`              Direct device ID override in an
                                      object payload.

  `msg.payload.values`                Object containing control values.

  `msg.payload`                       Control values can also be supplied
                                      directly in the payload.

  `msg.verify`                        Set to `true` or `"true"` to
                                      request read-back verification
                                      after control.
  -----------------------------------------------------------------------

### Device ID resolution

For `status` and `control`, the runtime resolves the device in this
order:

1.  Device key from `msg.deviceKey`.
2.  Device key from `msg.device`.
3.  Device key from `msg.payload.deviceKey` or `msg.payload.device`.
4.  The device key configured in the node.

If the selected key matches the configured **MELCloud Device Key**
configuration node, its `deviceId` is used.

If no configured device ID is resolved, the runtime checks direct ID
overrides:

1.  `msg.deviceId`.
2.  `msg.payload.deviceId`.
3.  `config.deviceId`.

If no ID can be resolved, the action fails with an
`Unknown MELCloud device key` error.

**Security recommendation:** Prefer private device keys in flows. Direct
device ID overrides are supported, but may expose internal identifiers
when flows are exported or shared.

## Control values

The runtime supports these control properties:

  Property                    Description                  Example
  --------------------------- ---------------------------- ----------
  `power`                     Turn the unit on or off.     `true`
  `operationMode`             Operating mode.              `"Heat"`
  `setTemperature`            Target temperature in °C.    `21`
  `setFanSpeed`               Fan speed.                   `"Auto"`
  `vaneHorizontalDirection`   Horizontal vane direction.   `"Auto"`
  `vaneVerticalDirection`     Vertical vane direction.     `"Auto"`

The editor offers the following configured values:

  Setting           Editor choices
  ----------------- -------------------------------------------
  Power             On / Off
  Temperature       10--31 °C, in 0.5 °C steps
  Mode              Heat, Cool, Auto, Dry
  Fan speed         Auto, 1, 2, 3, 4, 5
  Horizontal vane   Text value, for example `Auto` or `Swing`
  Vertical vane     Text value, for example `Auto` or `Swing`

The accepted values at runtime ultimately depend on the control
implementation and the device. The editor's choices should not be
interpreted as a guarantee that every device supports every option.

### Configured and dynamic values

In the editor, each control setting has an enable checkbox. Only enabled
settings are included in the configured control values; disabled
settings are left out of the command.

Dynamic values from `msg.payload` are merged over the configured values.
Dynamic values therefore take precedence when both sources specify the
same property.

The runtime accepts either a direct object payload or a nested `values`
object:

``` javascript
msg.payload = {
    power: true,
    setTemperature: 21
};
```

Or:

``` javascript
msg.payload = {
    values: {
        power: true,
        setTemperature: 21
    }
};
```

The runtime removes `deviceId`, `deviceKey`, `device`, and `values` from
the final control-values object so they are not sent as control
settings.

## Actions and examples

### List available devices

Configure the node with **List devices**, or override the action:

``` javascript
msg.action = "list";
return msg;
```

The runtime calls `account.devices.getDevices()`. If the result is an
array, the dashboard status includes the number of ATA devices found.

### Get device status

``` javascript
msg.action = "status";
msg.deviceKey = "woonkamer";
return msg;
```

The runtime resolves the device ID and calls
`account.devices.getStatus(id)`.

### Turn on a device and set its temperature

``` javascript
msg.action = "control";
msg.deviceKey = "woonkamer";
msg.payload = {
    power: true,
    setTemperature: 21
};
return msg;
```

### Set operating mode and fan speed

``` javascript
msg.action = "control";
msg.deviceKey = "woonkamer";
msg.payload = {
    operationMode: "Heat",
    setFanSpeed: "Auto"
};
return msg;
```

### Verify a control command

``` javascript
msg.action = "control";
msg.deviceKey = "woonkamer";
msg.payload = {
    power: true,
    setTemperature: 21
};
msg.verify = true;
return msg;
```

### Refresh authentication

``` javascript
msg.action = "refresh";
return msg;
```

The runtime invokes `account.auth.refresh()`, saves the exported tokens,
and returns an authentication success result if the operation completes
without error.

### Test the connection

``` javascript
msg.action = "connection";
return msg;
```

The runtime invokes `account.client.testConnection()`.

## Read-back verification

Verification can be enabled in the node editor with **Verify after
control**, or requested per message with:

``` javascript
msg.verify = true;
```

A per-message `msg.verify` value takes precedence over the editor
setting. The runtime treats boolean `true` and string `"true"` as
enabled.

When enabled, the node:

1.  Sends the control command.
2.  Reads the device status again.
3.  Compares each requested field with the observed value.
4.  Adds a `verification` object to the control result.
5.  Reports whether all compared fields match.

Numeric values are considered equal when their absolute difference is
less than `0.001`. Other values are compared as case-insensitive
strings.

The runtime skips comparison for `temperatureIncrementOverride` and
`inStandbyMode`.

The verification result has this general structure:

``` javascript
{
    performed: true,
    matches: true,
    mismatches: [],
    fields: {
        power: {
            requested: true,
            actual: true,
            matches: true
        }
    },
    status: {
        // Device status returned by MELCloud
    }
}
```

When verification is disabled, the result contains:

``` javascript
{
    performed: false,
    message: "Read-back verification disabled"
}
```

**Important:** A mismatch immediately after a command does not
necessarily mean the command failed. The unit or MELCloud service may
need time to apply and report the new value. The dashboard message
deliberately describes this as a difference or a value that may not yet
be updated.

## Outputs

The node has three outputs:

  ------------------------------------------------------------------------------
                 Output Label            Topic                  Description
  --------------------- ---------------- ---------------------- ----------------
                      1 Error            `melcloud/error`       Structured error
                                                                information.

                      2 Dashboard        `melcloud/dashboard`   Connection,
                                                                operation, and
                                                                dashboard
                                                                status.

                      3 Data             `melcloud/<action>`    Result of the
                                                                requested
                                                                action.
  ------------------------------------------------------------------------------

### Output 1: Error

Errors are emitted as:

``` javascript
{
    topic: "melcloud/error",
    payload: {
        message: "Error description",
        name: "Error",
        action: "status",
        timestamp: "2026-01-01T12:00:00.000Z"
    }
}
```

The actual timestamp is generated when the message is created. Errors
are also passed to the Node-RED input callback's `done(error)`, making
them available to Node-RED error handling and Catch nodes.

### Output 2: Dashboard

Dashboard messages use this structure:

``` javascript
{
    topic: "melcloud/dashboard",
    payload: {
        state: "connected",
        message: "MELCloud connected",
        timestamp: "2026-01-01T12:00:00.000Z"
    }
}
```

Additional properties may be included, depending on the action. For
example, a successful device listing can include `deviceCount`, while
status and control operations can include `deviceId` and device or
verification data.

Account status events are also forwarded to this output. Possible states
include:

-   `connecting`
-   `connected`
-   `error`
-   `disconnected`

### Output 3: Action result

The third output contains the result returned by the relevant action:

``` javascript
{
    topic: "melcloud/status",
    payload: {
        // Device status returned by the runtime
    }
}
```

The topic suffix is the action name: `list`, `status`, `control`,
`refresh`, or `connection`.

## Runtime behavior

### Account initialization and authentication

When an account configuration node starts, it:

1.  Creates the authentication, client, device, and control service
    instances.
2.  Restores cached tokens from Node-RED credentials.
3.  Attempts an initial connection.
4.  Obtains an access token and tests the MELCloud connection.
5.  Saves the exported tokens and reports its connection status.

An initial connection failure is logged with `node.warn`. The account
can attempt to connect again when a downstream node processes a message.

### Shared login protection

The account configuration node stores an in-progress login promise.
Concurrent requests using the same account configuration share that
promise rather than starting multiple simultaneous login attempts.

### Sequential message processing

Each MELCloud Home node maintains a promise queue. Incoming messages are
processed in order, so commands sent to the same node do not run
concurrently.

This serialization is per node instance. It does not imply a global
queue across different MELCloud Home nodes.

### Status propagation

Account connection events are forwarded to each MELCloud Home node using
that account. The account node updates its own Node-RED status, and
dependent nodes update their status and send dashboard messages.

### Shutdown

When a MELCloud Home node closes, it stops processing queued work and
removes its account status listener. When the account configuration node
closes, it marks itself disconnected and prevents further connection
attempts through that instance.

## Troubleshooting

### Authentication or connection errors

1.  Check the MELCloud account e-mail and password.
2.  Confirm that the Node-RED host can reach the MELCloud service.
3.  Inspect the account configuration node's status.
4.  Use the **Connection test** action.
5.  Try **Refresh token** if authentication state appears stale.
6.  Inspect Node-RED logs and output 1 for the underlying error message.

### Device key cannot be resolved

Check that:

-   The device key is spelled correctly.
-   The key matches the configured MELCloud Device Key node.
-   The configured device ID is correct.
-   The correct account is selected.
-   A direct ID override, if used, is supplied in one of the supported
    locations.

The runtime throws an error when it cannot resolve a device ID.

### Control command does not change the device

1.  Confirm that the intended setting is enabled in the editor, or
    supplied dynamically in `msg.payload`.
2.  Check that dynamic values are not overriding the configured values
    unexpectedly.
3.  Confirm that the device supports the requested setting.
4.  Read the device status after allowing time for the command to take
    effect.
5.  If verification is enabled, inspect `payload.verification.fields`
    and `payload.verification.mismatches`.

### Requests appear delayed

Messages sent to the same MELCloud Home node are deliberately processed
sequentially. A slow API request therefore delays subsequent messages in
that node's queue.

## Security and privacy

-   Never hard-code MELCloud passwords in Function nodes or flow
    definitions.
-   Use Node-RED credentials for account credentials and cached tokens.
-   Keep private device mapping files out of public repositories.
-   Prefer friendly device keys in shareable flows.
-   Avoid direct device ID overrides in flows that will be exported or
    shared.
-   Restrict access to the Node-RED editor, runtime, credentials, and
    backups.
-   Do not publish logs or diagnostic exports containing credentials,
    tokens, or private identifiers.

## Package structure

The runtime entry point imports these modules:

``` text
lib/
  auth.js
  client.js
  devices.js
  control.js
```

The package also needs the Node-RED editor definition and package
metadata. The runtime imports the modules as follows:

-   `lib/auth` --- authentication and token handling.
-   `lib/client` --- MELCloud API client and connection testing.
-   `lib/devices` --- device discovery and status retrieval.
-   `lib/control` --- device control operations.

The exact implementation and API contracts of these modules are not
included in the supplied runtime excerpt.

## Development and release checklist

Before publishing the package, verify and document:

-   The npm package name and installation command.
-   Minimum Node.js and Node-RED versions.
-   Runtime dependency versions.
-   MELCloud API behavior and supported device types.
-   The exact schema and location of `melcloud-private.json`.
-   Accepted control values for each supported device type.
-   The precise result structures returned by the service modules.
-   Authentication expiry, refresh, and retry behavior.
-   Whether rate limiting or API request throttling is required.

## Disclaimer

This is an independently developed integration and is not an official
Mitsubishi Electric or MELCloud product unless explicitly stated by the
package maintainer. MELCloud service behavior, API availability, and
device compatibility may change.
