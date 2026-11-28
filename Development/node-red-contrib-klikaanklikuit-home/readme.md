
# node-red-contrib-remeha-home

Standalone KlikAanKlikUit ICS2000 integration for Node-RED.

## Requirements

- Node-RED 4.x
- Node.js 20+
- A working KlikAanKlikUit account

## Installation

From your Node-RED user directory:

    npm install ./node-red-contrib-klikaanklikuit-home

Restart Node-RED.

## Configuration

1. Enter your KlikAanKlikUit email address.
2. Enter your password.
3. Select the polling interval.
4. Select the energy interval (P1 connection).
5. Deploy.

## Outputs

Output 1:
- Dashboard JSON

Output 2:
- Data
- Energy
- Errors

## Commands
"action" and "id" are optional with P1 unit

### Get dashboard

    {
      "action": "dashboard"
    }

### Get Energy array

    {
      "action": "p1"
    }

### Get Find Type (first one)

    {
      "action": "findtype"
      "id": 238
    }

Types:     
    1: "SWITCH",
    2: "DIMMER",
    3: "ACTUATOR",
    4: "MOTION_SENSOR",
    5: "CONTACT_SENSOR",
    6: "DOORBELL_ACDB_7000A",
    7: "WALL_CONTROL_1_CHANNEL",
    8: "WALL_CONTROL_2_CHANNEL",
    9: "REMOTE_CONTROL_1_CHANNEL",
    10: "REMOTE_CONTROL_2_CHANNEL",
    11: "REMOTE_CONTROL_3_CHANNEL",
    12: "REMOTE_CONTROL_16_CHANNEL",
    13: "REMOTE_CONTROL_AYCT_202",
    14: "CHIME",
    15: "DUSK_SENSOR",
    16: "ARC_REMOTE",
    17: "ARC_CONTACT_SENSOR",
    18: "ARC_MOTION_SENSOR",
    19: "ARC_SMOKE_SENSOR",
    20: "ARC_SIREN",
    21: "DOORBELL_ACDB_7000B",
    22: "AWMT",
    23: "SOMFY_ACTUATOR",
    24: "LIGHT",
    25: "WALL_SWITCH_AGST_8800",
    26: "WALL_SWITCH_AGST_8802",
    27: "BREL_ACTUATOR",
    28: "CONTACT_SENSOR_2",
    29: "ARC_KEYCHAIN_REMOTE",
    30: "ARC_ACTION_BUTTON",
    31: "ARC_ROTARY_DIMMER",
    32: "ZIGBEE_UNKNOWN_DEVICE",
    33: "ZIGBEE_SWITCH",
    34: "ZIGBEE_DIMMER",
    35: "ZIGBEE_RGB",
    36: "ZIGBEE_TUNABLE",
    37: "ZIGBEE_MULTI_PURPOSE_SENSOR",
    38: "ZIGBEE_LOCK",
    39: "ZIGBEE_LIGHT_LINK_REMOTE",
    40: "ZIGBEE_LIGHT",
    41: "ZIGBEE_SOCKET",
    42: "ZIGBEE_LEAKAGE_SENSOR",
    43: "ZIGBEE_SMOKE_SENSOR",
    44: "ZIGBEE_CARBON_MONOXIDE_SENSOR",
    45: "ZIGBEE_TEMPERATURE_AND_HUMIDITY_SENSOR",
    46: "ZIGBEE_LIGHT_GROUP",
    47: "ZIGBEE_FIREANGEL_SENSOR",
    48: "CAMERA_MODULE",
    49: "LOCATION_MODULE",
    50: "SYSTEM_MODULE",
    53: "SECURITY_MODULE",
    238: "ENERGY_MODULE",
    244: "WEATHER_MODULE"
                  

### Get Find Type All

    {
      "action": "findtypeall"
      "id": 238
    }

### Get All devices

    {
      "action": "pulldevices"
    }

### Get device Status

    {
      "action": "devicestatus"
      "id": 123456
    }

### Check device

    {
      "action": "devicecheck"
      "id": 123456
    }

### Turn device off

    {
      "action": "turnoff"
      "id": 123456
    }

### Turn device on

    {
      "action": "turnon"
      "id": 123456
    }

### Dim device (%)

    {
      "action": "dim"
      "id": 123456
      "dim": 50
    }

### Set zigbee color

    {
      "action": "zigbeecolor"
      "id": 123456
      "color": 50
    }

### Set zigbee dim

    {
      "action": "zigbeedim"
      "id": 123456
      "dim": 50
    }

### Set zigbee switch

    {
      "action": "zigbeeswitch"
      "id": 123456
      "power": 50
    }

### Set zigbee socket

    {
      "action": "zigbeesocket"
      "id": 123456
      "power": 50
    }

## Notes

The API is an undocumented third-party API.
Authentication and endpoints may change.

This project is not affiliated with KlikAanKlikUit or ICS2000.
Created with help from: AI, python projects
