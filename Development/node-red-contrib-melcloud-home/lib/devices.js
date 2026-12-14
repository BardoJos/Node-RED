"use strict";

class MelCloudDevices {
    constructor(client) {
        if (!client) throw new Error("MELCloud client required");
        this.client = client;
    }

    async getContext() {
        const context = await this.client.getContext();
        if (!context || typeof context !== "object") {
            throw new Error("MELCloud returned an invalid account context");
        }
        return context;
    }

    async getBuildings() {
        const context = await this.getContext();
        return [
            ...(Array.isArray(context.buildings) ? context.buildings : []),
            ...(Array.isArray(context.guestBuildings) ? context.guestBuildings : [])
        ];
    }

    async getDevices() {
        const buildings = await this.getBuildings();
        const devices = [];
        for (const building of buildings) {
            const units = Array.isArray(building.airToAirUnits) ? building.airToAirUnits : [];
            for (const unit of units) {
                devices.push({
                    id: unit.id,
                    name: String(unit.givenDisplayName || unit.name || "MELCloud ATA").trim(),
                    type: "ATA",
                    buildingId: building.id,
                    building: building.name || "Unknown building",
                    serialNumber: unit.serialNumber || null,
                    settings: Array.isArray(unit.settings) ? unit.settings : [],
                    capabilities: unit.capabilities || {},
                    raw: unit
                });
            }
        }
        return devices;
    }

    async getDevice(deviceId) {
        if (deviceId === undefined || deviceId === null || String(deviceId).trim() === "") {
            throw new Error("Device ID required");
        }
        const devices = await this.getDevices();
        const device = devices.find(item => String(item.id) === String(deviceId));
        if (!device) throw new Error(`MELCloud ATA device not found: ${deviceId}`);
        return device;
    }

    parseSettings(settings) {
        const result = {};
        for (const setting of settings || []) {
            if (!setting || !setting.name) continue;
            result[setting.name] = setting.value;
        }
        return result;
    }

    async getStatus(deviceId) {
        const device = await this.getDevice(deviceId);
        const settings = this.parseSettings(device.settings);
        return {
            id: device.id,
            name: device.name,
            type: device.type,
            building: device.building,
            buildingId: device.buildingId,
            power: settings.Power ?? null,
            roomTemperature: settings.RoomTemperature ?? null,
            setTemperature: settings.SetTemperature ?? null,
            operationMode: settings.OperationMode ?? null,
            setFanSpeed: settings.SetFanSpeed ?? null,
            actualFanSpeed: settings.ActualFanSpeed ?? null,
            vaneVerticalDirection: settings.VaneVerticalDirection ?? null,
            vaneHorizontalDirection: settings.VaneHorizontalDirection ?? null,
            isInError: settings.IsInError ?? null,
            errorCode: settings.ErrorCode ?? null,
            isConnected: settings.IsConnected ?? device.raw.isConnected ?? null,
            capabilities: device.capabilities,
            settings
        };
    }
}

module.exports = MelCloudDevices;
