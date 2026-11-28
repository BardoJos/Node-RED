
"use strict";

//import Command from "./command.js";
//import KlikAanKlikUitCommand from "./command.js";

const KlikAanKlikUitCommand = require("./command");

const crypto = require("crypto");
const auth = require("./auth");

const https = require("https");
const { URL } = require("url");

const BASE_API_URL =
    "https://trustsmartcloud2.com/ics2000_api/";

const DEVICE_TYPES = {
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
};

class KlikAanKlikUitAPI {

    constructor(auth, config = {}, credentials) {
        this.auth = auth;
        this.config = config;
        this.credentials = credentials;
 
        this.refreshPromise = null;
        
    }

    async decrypt(encryptedBase64, aesHex) {
        const base = Buffer.from(encryptedBase64, "base64");

        const key = Buffer.from(aesHex, "hex");

        const iv = base.subarray(0, 16);
        const encrypted = base.subarray(16);

        const decipher = crypto.createDecipheriv(
            `aes-${key.length * 8}-cbc`,
            key,
            iv
        );

        return Buffer.concat([
            decipher.update(encrypted),
            decipher.final()
        ]).toString("utf8");
    }

    async encrypt(data, aesHex) {
        const key = Buffer.from(aesHex, "hex");

        const iv = Buffer.alloc(16, 0);

        const cipher = crypto.createCipheriv(
            `aes-${key.length * 8}-cbc`,
            key,
            iv
        );

        const encrypted = Buffer.concat([
            cipher.update(data, "utf8"),
            cipher.final()
        ]);

        return Buffer.concat([
            iv,
            encrypted
        ]);
        }

    async clamp(value, min, max) {
        return Math.max(min, Math.min(max, Number(value)));
    }
    
    async pullDevices() {

        // Apparaten ophalen bij de ICS2000 API
        const response = await this.auth.request(
            BASE_API_URL + "/gateway.php",
            {
                action: "sync",
                email: this.auth.email,
                mac: this.auth.mac,
                password_hash: this.auth.password,
                home_id: this.auth.homeId
            }
        );

        if (!Array.isArray(response)) {
            throw new Error("Invalid gateway sync response");
        }

        const devices = [];

        // Alle bekende device-types
        const knownTypes = Object.keys(DEVICE_TYPES).map(Number);

        for (const item of response) {

            try {

                // Data ontsleutelen
                const decrypted = JSON.parse(
                    await this.decrypt(item.data, this.auth.aeskey)
                );

                // Status ontsleutelen indien aanwezig
                let status = null;

                if (item.status) {
                    status = JSON.parse(
                        await this.decrypt(item.status, this.auth.aeskey)
                    );
                }

                // =================================
                // MODULE
                // =================================

                if (decrypted.module) {

                    const module = decrypted.module;

                    const id = module.id;
                    const name = module.name || "Unknown";
                    const deviceType = Number(module.device);

                    // Module met info
                    if (module.info) {

                        const type = DEVICE_TYPES[deviceType] || "UNKNOWN";

                        devices.push({
                            id: id,
                            name: "module: " + name + " <" + type + ">",
                            type: type,
                            deviceType: deviceType,
                            kind: "module",
                            data: module,
                            status: status
                        });

                    }

                    // Module zonder info
                    else if (module.name) {

                        // Alleen ENERGY_MODULE toevoegen
                        if (knownTypes.includes(deviceType) &&
                            deviceType === 238) {

                            devices.push({
                                id: id,
                                name: "module: " + name,
                                type: "ENERGY_MODULE",
                                deviceType: deviceType,
                                kind: "module",
                                data: module,
                                status: status
                            });

                        }

                    }

                }

                // =================================
                // SCENARIO
                // =================================

                else if (decrypted.scenario) {

                    const scenario = decrypted.scenario;

                    const entities = scenario.entities || [];

                    const entityIds = entities
                        .map(entity => entity.id);

                    devices.push({
                        id: scenario.id,
                        name: "scenario: " +
                            scenario.name +
                            " [" +
                            entityIds.join(",") +
                            "]",

                        type: "SCENARIO",
                        kind: "scenario",
                        entities: entities,
                        data: scenario,
                        status: status
                    });

                }

            } catch (err) {

                throw new Error(
                    `Device ${item.id || "unknown"}: ${err.message}`
                );

            }

        }

        return devices;
    }

    async getStatus(deviceId) {

        const response = await this.auth.request(
            BASE_API_URL + "/entity.php", {
            action: "get-multiple",
            email: this.auth.email,
            mac: this.auth.mac,
            password_hash: this.auth.password,
            home_id: this.auth.homeid,
            entity_id: JSON.stringify([deviceId])
        });

        if (!Array.isArray(response) || !response[0]) {
            throw new Error("No device status returned");
        }

        const status = response[0].status;

        if (!status) {
            throw new Error("Device status is missing");
        }
        try {
            const decoded = JSON.parse(
                await this.decrypt(status, this.auth.aeskey)
            );

            return {
                functions: decoded.module?.functions || []
            };
        } catch (err) {

            node.warn(
                `Could not decrypt device status ${entity}: ${err.message}`
            );

            return [];
        }
    }

    async checkDevice(entity) {
        const response = await this.auth.request(
            BASE_API_URL + "/entity.php",
            {
                action: "check",
                email: this.auth.email,
                mac: this.auth.mac,
                password_hash: this.auth.password,
                entity_id: entity
            }
        );

        if (!Array.isArray(response) || response.length !== 4 || !response[3]) {
            return [];
        }

        // 0: data-version
        // 1: data
        // 2: status-version
        // 3: status

        try {
            const decoded = JSON.parse( await this.decrypt(
                response[3],this.auth.aeskey));

            return decoded.module?.functions || [];
        } catch {
            return [];
        }
    }

    async convertString2JSON(msg){
        // Convert string to JSON
        if (typeof msg.payload === "string") {
            try {
                msg.payload = JSON.parse(msg.payload);
            } catch (error) {
                throw new Error(
                    "msg.payload contains invalid JSON: " + error.message
                );
            }
        }

        if (!msg.payload ||
                typeof msg.payload !== "object" ||
                Array.isArray(msg.payload)
        ) {
            throw new Error(
                "msg.payload must be object (json)"
            );
        }				

        // Action validation
        if (
            typeof msg.payload.action !== "string" ||
            !msg.payload.action.trim()
        ) {
            throw new Error(
                "msg.payload.action must be a non-empty string"
            );
        }
        return msg;
    }

    async sendCommand( command) {
        return await this.auth.request(
            BASE_API_URL + "/command.php",
            {
                action: "add",
                email: this.auth.email,
                mac: this.auth.mac,
                password_hash: this.auth.password,
                device_unique_id: "android",
                command
            }
        );
    }

    // ==========================================
    // DEVICE STATUS
    // ==========================================
    async setDevice(id, funct, val){
        const cmd = await this.simpleCmd(id, funct, val);
        return this.sendcommand(cmd.getcommand());
    }

    async getLampStatus(functions) {
        return functions.length > 0
            ? functions[0] === 1
            : false;
    }
    
    async turnOff(entity) {
        const cmd = await this.simpleCmd(entity, 0, 0);
        return this.sendCommand(cmd.getcommand());
    }

    async turnOn(entity) {
        const cmd = await this.simpleCmd(entity, 0, 1);
        return this.sendCommand(cmd.getcommand());
    }
    async dim(entity, level) {
        const cmd = await this.simpleCmd(entity, 1, level);
        return this.sendCommand(cmd.getcommand());
    }
    async zigbeeColorTemp(entity, colorTemp) {
        colorTemp = constraintInt(colorTemp, 0, 600);
        const cmd = await this.simpleCmd(entity, 9, colorTemp);
        return this.sendCommand(cmd.getcommand());
    }

    async zigbeeDim(entity, dimLevel) {
        dimLevel = constraintInt(dimLevel, 1, 254);
        const cmd = await this.simpleCmd(entity, 4, dimLevel);
        return this.sendCommand(cmd.getcommand());
    }

    async zigbeeSwitch(entity, power) {
        const cmd = await this.simpleCmd(
            entity, 3, power ? "1" : "0"
        );

        return this.sendCommand(cmd.getcommand());
    }

    async zigbeeSocket(entity, power) {
        const cmd = await this.simpleCmd(
            entity, 3, power ? 1 : 0
        );

        return this.sendCommand(cmd.getcommand());
    }
    
    // ==========================================
    // CREATE COMMAND
    // ==========================================

    async simpleCmd(entity, func, value) {
        const cmd = new KlikAanKlikUitCommand();

        cmd.setmac(this.auth.mac);
        cmd.settype(128);
        cmd.setmagic();
        cmd.setentityid(entity);

        const data = JSON.stringify({
            module: {
                id: entity,
                function: func,
                value: value
            }
        });

        const dt = await this.encrypt(data,this.credentials.aeskey);
        cmd.setdata(dt);

        //await cmd.setdata(data, this.aes);
        return cmd;
    }
    
}

module.exports = KlikAanKlikUitAPI;
