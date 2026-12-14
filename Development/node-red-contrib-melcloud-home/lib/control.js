"use strict";

class MelCloudControl {
    constructor(client, devices) {
        if (!client) throw new Error("MELCloud client required");
        if (!devices) throw new Error("MELCloud devices required");
        this.client = client;
        this.devices = devices;
    }

    getAllowedFields() {
        return [
            "power", "operationMode", "setTemperature", "setFanSpeed",
            "vaneHorizontalDirection", "vaneVerticalDirection",
            "temperatureIncrementOverride", "inStandbyMode"
        ];
    }

    validate(values, device) {
        if (!values || typeof values !== "object" || Array.isArray(values)) {
            throw new Error("Control values must be an object");
        }

        const payload = {};
        for (const [key, value] of Object.entries(values)) {
            if (!this.getAllowedFields().includes(key)) {
                throw new Error(`Unsupported control property: ${key}`);
            }
            if (value !== undefined) payload[key] = value;
        }
        if (Object.keys(payload).length === 0) {
            throw new Error("No control properties supplied");
        }

        for (const key of ["power", "inStandbyMode"]) {
            if (payload[key] !== undefined && typeof payload[key] !== "boolean") {
                throw new Error(`${key} must be true or false`);
            }
        }

        if (payload.setTemperature !== undefined) {
            const t = payload.setTemperature;
            if (typeof t !== "number" || !Number.isFinite(t)) {
                throw new Error("setTemperature must be a valid number");
            }
            if (t < 10 || t > 31) throw new Error("Temperature must be between 10 and 31 °C");
            if (Math.round(t * 2) !== t * 2) {
                throw new Error("Temperature must use 0.5 °C increments");
            }
        }

        if (payload.operationMode !== undefined &&
            !["Heat", "Cool", "Auto", "Dry"].includes(payload.operationMode)) {
            throw new Error("operationMode must be Heat, Cool, Auto or Dry");
        }

        if (payload.setFanSpeed !== undefined) {
            const speeds = ["Auto", "One", "Two", "Three", "Four", "Five"];
            const n = Number(payload.setFanSpeed);
            const numeric = Number.isInteger(n) && n >= 1 && n <= 5;
            if (!(typeof payload.setFanSpeed === "string" && speeds.includes(payload.setFanSpeed)) && !numeric) {
                throw new Error("setFanSpeed must be Auto or a speed from 1 to 5");
            }
        }

        for (const key of ["vaneHorizontalDirection", "vaneVerticalDirection"]) {
            if (payload[key] !== undefined &&
                (typeof payload[key] !== "string" || !payload[key].trim())) {
                throw new Error(`${key} must be a non-empty string`);
            }
        }

        if (payload.temperatureIncrementOverride !== undefined &&
            (typeof payload.temperatureIncrementOverride !== "number" ||
             !Number.isFinite(payload.temperatureIncrementOverride))) {
            throw new Error("temperatureIncrementOverride must be a valid number");
        }

        // The capabilities object is returned to callers, but its exact schema
        // is not assumed here: property names differ between device generations.
        void device;
        return payload;
    }

    async setDevice(deviceId, values) {
        const device = await this.devices.getDevice(deviceId);
        const payload = this.validate(values, device);
        const path = `/monitor/ataunit/${encodeURIComponent(device.id)}`;

        // Retains the existing integration's PUT endpoint and partial JSON body.
        // Confirm partial-update semantics with MELCloud before unattended use.
        const response = await this.client.put(path, payload);
        return {
            success: true,
            acceptedByApi: true,
            deviceId: device.id,
            deviceName: device.name,
            requested: payload,
            response,
            verification: "Device state has not yet been re-read."
        };
    }

    async setPower(deviceId, enabled) {
        if (typeof enabled !== "boolean") throw new Error("enabled must be true or false");
        return this.setDevice(deviceId, { power: enabled });
    }
    async setTemperature(deviceId, temperature) {
        return this.setDevice(deviceId, { setTemperature: Number(temperature) });
    }
    async setMode(deviceId, mode) {
        return this.setDevice(deviceId, { operationMode: mode });
    }
    async setFanSpeed(deviceId, speed) {
        return this.setDevice(deviceId, { setFanSpeed: speed });
    }
}

module.exports = MelCloudControl;
