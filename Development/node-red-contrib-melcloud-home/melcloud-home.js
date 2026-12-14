"use strict";

const EventEmitter = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const MelCloudAuth = require("./lib/auth");
const MelCloudClient = require("./lib/client");
const MelCloudDevices = require("./lib/devices");
const MelCloudControl = require("./lib/control");

module.exports = function (RED) {
    //let deviceListConfig = RED.nodes.getNode(config.deviceList);

    function parseStoredTokens(value) {
        if (!value) return {};

        try {
            const parsed = JSON.parse(value);
            return parsed && typeof parsed === "object" && !Array.isArray(parsed)
                ? parsed
                : {};
        } catch (error) {
            // A malformed cached token must not prevent a fresh login.
            return {};
        }
    }

    function getErrorMessage(error) {
        return error && error.message
            ? error.message
            : String(error || "Unknown MELCloud error");
    }

    function MelCloudHomeAccountNode(config) {
        RED.nodes.createNode(this, config);

        const node = this;
        const credentials = node.credentials || {};

        this.username = credentials.username;
        this.password = credentials.password;
        this.events = new EventEmitter();
        this.auth = new MelCloudAuth({
            username: this.username,
            password: this.password,
            tokens: parseStoredTokens(credentials.tokens)
        });
        this.client = new MelCloudClient(this.auth);
        this.devices = new MelCloudDevices(this.client);
        this.control = new MelCloudControl(this.client, this.devices);

        this.ready = false;
        this.loginPromise = null;
        this.closed = false;

        this.setStatus = function (state, message) {
            if (this.closed && state !== "disconnected") return;

            node.status({
                fill: state === "connected" ? "green" :
                    state === "connecting" ? "yellow" :
                    state === "error" ? "red" : "grey",
                shape: "dot",
                text: message
            });

            this.events.emit("status", {
                state,
                message,
                timestamp: new Date().toISOString()
            });
        };

        this.saveTokens = function () {
            if (this.closed) return;

            const tokens = this.auth.exportTokens();
            RED.nodes.addCredentials(node.id, {
                username: this.username,
                password: this.password,
                tokens: JSON.stringify(tokens || {})
            });
        };

        // Prevent simultaneous nodes from starting multiple logins.
        this.connect = async function () {
            if (this.closed) {
                throw new Error("MELCloud account configuration is closed");
            }

            if (this.loginPromise) return this.loginPromise;

            this.loginPromise = (async () => {
                this.setStatus("connecting", "Authenticating");

                try {
                    await this.auth.getAccessToken();
                    await this.client.testConnection();

                    this.saveTokens();
                    this.ready = true;
                    this.setStatus("connected", "MELCloud connected");
                    return true;
                } catch (error) {
                    this.ready = false;
                    this.setStatus("error", getErrorMessage(error));
                    this.events.emit("auth-error", error);
                    throw error;
                } finally {
                    this.loginPromise = null;
                }
            })();

            return this.loginPromise;
        };

        this.ensureConnected = async function () {
            if (this.closed) {
                throw new Error("MELCloud account configuration is closed");
            }

            if (!this.ready) await this.connect();

            // The auth module should return a valid token or refresh it.
            await this.auth.getAccessToken();
            this.saveTokens();
            return true;
        };

        this.connect().catch((error) => {
            if (!this.closed) {
                node.warn("MELCloud initial connection failed: " +
                    getErrorMessage(error));
            }
        });

        node.on("close", function (removed, done) {
            node.closed = true;
            node.ready = false;
            node.setStatus("disconnected", "Disconnected");
            if (typeof done === "function") done();
        });
    }

    function MelCloudDeviceKeyNode(config) {
        RED.nodes.createNode(this, config);

        this.name = config.name;
        this.deviceKey = config.deviceKey;
        this.deviceId = config.deviceId;
    }

    function MelCloudHomeNode(config) {
        RED.nodes.createNode(this, config);

        const node = this;
        const account = RED.nodes.getNode(config.account);
        const deviceKeyConfig = RED.nodes.getNode(config.deviceKey);

        const configuredDeviceKey = deviceKeyConfig
            ? deviceKeyConfig.deviceKey
            : config.deviceKey;

        if (!account) {
            node.error("MELCloud account is not configured or could not be found");
            return;
        }

        let closing = false;
        let queue = Promise.resolve();

        node.status({
            fill: "grey",
            shape: "ring",
            text: "Initializing"
        });

        function dashboard(state, message, extra) {
            return {
                topic: "melcloud/dashboard",
                payload: {
                    state,
                    message,
                    timestamp: new Date().toISOString(),
                    ...(extra || {})
                }
            };
        }

        function errorOutput(error, action) {
            return {
                topic: "melcloud/error",
                payload: {
                    message: getErrorMessage(error),
                    name: error && error.name ? error.name : "Error",
                    action,
                    timestamp: new Date().toISOString()
                }
            };
        }

        function sendOutputs(send, errorMsg, dashboardMsg, dataMsg) {
            if (closing) return;
            send([errorMsg || null, dashboardMsg || null, dataMsg || null]);
        }

        function resolveDeviceId(msg) {
            const payload = msg.payload;

            const payloadKey = payload && typeof payload === "object"
                ? (payload.deviceKey || payload.device)
                : undefined;

            const key =
                msg.deviceKey ||
                msg.device ||
                payloadKey ||
                configuredDeviceKey;

            // Configured Device Key
            if (
                deviceKeyConfig &&
                (!key || String(key) === String(deviceKeyConfig.deviceKey))
            ) {
                if (deviceKeyConfig.deviceId) {
                    return deviceKeyConfig.deviceId;
                }
            }

            // Direct device ID override
            const payloadId = payload && typeof payload === "object"
                ? payload.deviceId
                : undefined;

            const id = msg.deviceId || payloadId || config.deviceId;

            if (id !== undefined && id !== null && String(id).trim() !== "") {
                return id;
            }

            throw new Error(
                `Unknown MELCloud device key: ${key || "not specified"}`
            );
        }

        function configuredControlValues() {
            const values = {};
            if (config.controlPowerEnabled) {
                values.power = config.controlPower === true || config.controlPower === "true";
            }
            if (config.controlTemperatureEnabled) values.setTemperature = Number(config.controlTemperature);
            if (config.controlModeEnabled) values.operationMode = config.controlMode;
            if (config.controlFanEnabled) values.setFanSpeed = config.controlFan;
            if (config.controlHorizontalVaneEnabled) values.vaneHorizontalDirection = config.controlHorizontalVane;
            if (config.controlVerticalVaneEnabled) values.vaneVerticalDirection = config.controlVerticalVane;
            return values;
        }

        function resolveControlValues(msg) {
            const payload = msg.payload;
            let dynamicValues = {};
            if (payload && typeof payload === "object" && !Array.isArray(payload)) {
                const source = Object.prototype.hasOwnProperty.call(payload, "values")
                    ? payload.values : payload;
                if (source !== undefined && source !== null) {
                    if (typeof source !== "object" || Array.isArray(source)) {
                        throw new Error("Control values must be an object");
                    }
                    dynamicValues = { ...source };
                }
            }
            delete dynamicValues.deviceId;
            delete dynamicValues.deviceKey;
            delete dynamicValues.device;
            delete dynamicValues.values;
            return { ...configuredControlValues(), ...dynamicValues };
        }

        async function processMessage(msg) {
            const action = msg.action || config.action || "list";

            await account.ensureConnected();

            let result;
            let dashboardMsg;

            switch (action) {
                case "list": {
                    result = await account.devices.getDevices();
                    const count = Array.isArray(result) ? result.length : undefined;
                    dashboardMsg = dashboard(
                        "connected",
                        count === undefined
                            ? "Device list received"
                            : `${count} ATA device(s) found`,
                        count === undefined ? {} : { deviceCount: count }
                    );
                    break;
                }

                case "status": {
                    const id = resolveDeviceId(msg);
                    result = await account.devices.getStatus(id);
                    dashboardMsg = dashboard(
                        "connected",
                        "Device status received",
                        { deviceId: id, device: result }
                    );
                    break;
                }

                case "control": {
                    const id = resolveDeviceId(msg);
                    const values = resolveControlValues(msg);
                    result = await account.control.setDevice(id, values);
                    const verify = msg.verify !== undefined
                        ? msg.verify === true || msg.verify === "true"
                        : config.verifyAfterControl === true || config.verifyAfterControl === "true";
                    if (verify) {
                        // Read back the unit after the write. MELCloud may need a moment
                        // to apply a command, so the result reports observed values and
                        // mismatches without pretending that an immediate mismatch is final.
                        const actual = await account.devices.getStatus(id);
                        const comparisons = {};
                        const mismatches = [];
                        for (const [key, requested] of Object.entries(result.requested)) {
                            if (key === "temperatureIncrementOverride" || key === "inStandbyMode") continue;
                            const observed = actual[key];
                            const equal = typeof requested === "number" && typeof observed === "number"
                                ? Math.abs(requested - observed) < 0.001
                                : String(requested).toLowerCase() === String(observed).toLowerCase();
                            comparisons[key] = { requested, actual: observed, matches: equal };
                            if (!equal) mismatches.push(key);
                        }
                        result.verification = {
                            performed: true,
                            matches: mismatches.length === 0,
                            mismatches,
                            fields: comparisons,
                            status: actual
                        };
                    } else {
                        result.verification = { performed: false, message: "Read-back verification disabled" };
                    }
                    dashboardMsg = dashboard(
                        "connected",
                        verify
                            ? (result.verification.matches ? "Control applied and read-back matches" : "Control sent; read-back differs or is not yet updated")
                            : "Control request accepted by MELCloud API; read-back verification disabled",
                        { deviceId: id, requested: result.requested, verification: result.verification }
                    );
                    break;
                }

                case "refresh": {
                    await account.auth.refresh();
                    account.saveTokens();
                    result = { success: true, authenticated: true };
                    dashboardMsg = dashboard("connected", "Authentication token refreshed");
                    break;
                }

                case "connection": {
                    result = await account.client.testConnection();
                    dashboardMsg = dashboard("connected", "MELCloud connection is active");
                    break;
                }

                default:
                    throw new Error(`Unknown MELCloud action: ${action}`);
            }

            return {
                dashboard: dashboardMsg,
                data: {
                    topic: `melcloud/${action}`,
                    payload: result
                }
            };
        }

        node.on("input", function (msg, send, done) {
            send = typeof send === "function" ? send : node.send.bind(node);

            // Serialize requests so that commands from this node run in order.
            queue = queue.then(async () => {
                if (closing) return;

                const action = msg.action || config.action || "list";

                try {
                    const result = await processMessage(msg);
                    if (closing) return;

                    node.status({
                        fill: "green",
                        shape: "dot",
                        text: "Connected"
                    });

                    sendOutputs(send, null, result.dashboard, result.data);
                    if (typeof done === "function") done();
                } catch (error) {
                    if (!closing) {
                        const message = getErrorMessage(error);

                        node.status({
                            fill: "red",
                            shape: "ring",
                            text: "Error"
                        });

                        sendOutputs(
                            send,
                            errorOutput(error, action),
                            dashboard("error", message),
                            null
                        );
                    }

                    if (typeof done === "function") done(error);
                }
            }).catch((error) => {
                // Keep the queue usable even if an unexpected callback error occurs.
                node.error("Unexpected MELCloud input processing error: " +
                    getErrorMessage(error), msg);
            });
        });

        const onStatus = (status) => {
            if (closing) return;

            node.status({
                fill: status.state === "connected" ? "green" :
                    status.state === "connecting" ? "yellow" :
                    status.state === "error" ? "red" : "grey",
                shape: "dot",
                text: status.message
            });

            node.send([
                null,
                {
                    topic: "melcloud/dashboard",
                    payload: status
                },
                null
            ]);
        };

        account.events.on("status", onStatus);

        node.on("close", function (removed, done) {
            closing = true;
            account.events.removeListener("status", onStatus);
            if (typeof done === "function") done();
        });
    }

    RED.nodes.registerType("melcloud-home-account", MelCloudHomeAccountNode, {
        credentials: {
            username: { type: "text" },
            password: { type: "password" },
            tokens: { type: "password" }
        }
    });
    RED.nodes.registerType("melcloud-device-key", MelCloudDeviceKeyNode);
    RED.nodes.registerType("melcloud-home", MelCloudHomeNode);
};
