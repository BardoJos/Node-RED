
"use strict";

const KlikAanKlikUitAuth = require("../lib/auth");
const KlikAanKlikUitAPI = require("../lib/api");

module.exports = function(RED) {

    function KlikAanKlikUitAccountNode(config) {

        RED.nodes.createNode(this, config);

        const node = this;
        const stored = node.credentials || {};

        let credentials = {
            email: stored.email,
            password: stored.password,
            mac: stored.mac,
            aeskey: stored.aeskey || null,
            homeid: stored.homeid || null
        };

        node.getCredentials = function() {
            return { ...credentials };
        };

        
        node.updateToken = async function(token) {

            const data = token.token || token;

            credentials = {
                ...credentials,
                mac: token.mac || credentials.mac,
                aeskey: data.aeskey,
                homeid: data.homeid
            };

            // Synchroniseer de authenticatie-instance
            if (node.auth) {
                node.auth.setToken({
                    ...data,
                    mac: credentials.mac
                });
            }

            await RED.nodes.addCredentials(node.id, {
                email: credentials.email,
                password: credentials.password,
                mac: credentials.mac,
                aeskey: credentials.aeskey,
                homeid: credentials.homeid
            });
        };


        node.auth = new KlikAanKlikUitAuth({
            email: credentials.email,
            password: credentials.password,
            mac: credentials.mac,
            aeskey: credentials.aeskey,
            homeid: credentials.homeid,

            onToken: async token => {
                await node.updateToken(token);
            }
        });

        node.ready = node.auth.login()
            .then(token => {

                node.status({
                    fill: "green",
                    shape: "dot",
                    text: "Connected"
                });

                return token;
            })
            .catch(error => {

                node.status({
                    fill: "red",
                    shape: "ring",
                    text: "Login failed"
                });

                node.error("Login failed: " + error.message);

                throw error;
            });

        node.on("close", function() {
            node.status({});
        });
    }
    
    function KlikAanKlikUitHome(config) {

        RED.nodes.createNode(this, config);

        const node = this;
        const account = RED.nodes.getNode(config.account);

        if (!account) {
            node.error("KlikAanKlikUit account not configured");
            return;
        }

        // ==========================================
        // CONFIGURATION
        // ==========================================

        const pollingEnabled = config.pollingEnabled !== false;

        const pollInterval = Math.max(
            30000,
            Number(config.pollInterval || 60) * 1000
        );

        const energyPollingEnabled =
            config.energyPollingEnabled !== false;

        const energyInterval = Math.max(
            1,
            Number(config.energyInterval || 15)
        ) * 60 * 1000;

        // ==========================================
        // STATE
        // ==========================================

        let initialized = false;
        let initializationError = null;

        let stopped = false;

        let connectionError = false;
        let dashboardError = false;
        let energyError = false;

        let lastDashboard = 0;
        let lastEnergy = 0;

        let dashboard = null;
        let technical = {};
        let energy = {};

        let auth;
        let api;

        let timer = null;
        let energyTimer = null;
        let statusTimer = null;

        let updatePromise = null;
        let energyPromise = null;

        // ==========================================
        // STATUS
        // ==========================================

        function formatTime(timestamp) {

            if (!timestamp) {
                return "--:--";
            }

            return new Date(timestamp).toLocaleTimeString(
                "nl-NL",
                {
                    hour: "2-digit",
                    minute: "2-digit"
                }
            );
        }

        function isStale(lastUpdate, interval) {

            if (!lastUpdate) {
                return true;
            }

            return Date.now() - lastUpdate > interval * 2;
        }

        function updateStatus() {

            if (stopped) {
                node.status({
                    fill: "grey",
                    shape: "ring",
                    text: "Stopped"
                });
                return;
            }

            if (!initialized) {
                node.status({
                    fill: "yellow",
                    shape: "ring",
                    text: "Connecting..."
                });
                return;
            }

            const dashboardStale =
                pollingEnabled &&
                isStale(lastDashboard, pollInterval);

            const energyStale =
                energyPollingEnabled &&
                isStale(lastEnergy, energyInterval);

            const hasDashboardProblem =
                pollingEnabled &&
                (dashboardError || dashboardStale);

            const hasEnergyProblem =
                energyPollingEnabled &&
                (energyError || energyStale);

            const hasProblem =
                connectionError ||
                hasDashboardProblem ||
                hasEnergyProblem;

            const parts = [];

            if (pollingEnabled) {
                parts.push(
                    "D: " +
                    (dashboardError
                        ? "Error"
                        : dashboardStale
                            ? "Stale"
                            : formatTime(lastDashboard))
                );
            }

            if (energyPollingEnabled) {
                parts.push(
                    "E: " +
                    (energyError
                        ? "Error"
                        : energyStale
                            ? "Stale"
                            : formatTime(lastEnergy))
                );
            }

            let label = "Manual";

            if (pollingEnabled && energyPollingEnabled) {
                label = "Connected";
            } else if (pollingEnabled) {
                label = "Dashboard";
            } else if (energyPollingEnabled) {
                label = "Energy";
            }

            const text = parts.length
                ? label + " | " + parts.join(" | ")
                : label;

            node.status({
                fill: hasProblem
                    ? "yellow"
                    : pollingEnabled || energyPollingEnabled
                        ? "green"
                        : "blue",

                shape: hasProblem ? "ring" : "dot",

                text
            });
        }

        async function createClient() {

            await account.ready;

            const credentials = account.getCredentials();

            if (!credentials.aeskey || !credentials.homeid) {
                throw new Error("AES key or Home ID missing");
            }

            auth = account.auth;

            api = new KlikAanKlikUitAPI(auth, config, credentials);
        }
        
    // ==========================================
    // ENERGY UPDATE
    // ==========================================

    async function updateEnergy() {

        if (stopped || !energyPollingEnabled) {
            return energy;
        }

        // Voorkom overlappende energy requests
        if (energyPromise) {
            return energyPromise;
        }

        energyPromise = (async function() {

            try {

                // Haal zelfstandig het dashboard op
                const data = await api.pullDevices();

                if (!Array.isArray(data)) {
                    throw new Error("Invalid dashboard received");
                }

                // Alleen energy apparaten
                const devices = data.filter(
                    item => item.deviceType === 238
                );

                if (devices.length === 0) {
                    throw new Error("No energy devices found");
                }

                let deviceErrors = false;

                const results = await Promise.all(
                    devices.map(async item => {

                        try {

                            return {
                                id: item.id,
                                ...(await api.getStatus(item.id))
                            };

                        } catch (error) {

                            deviceErrors = true;

                            node.warn(
                                "Energy device " +
                                item.id + ": " + error.message
                            );

                            return null;
                        }
                    })
                );

                if (stopped) return energy;

                // save successfull measurements
                //const updatedEnergy = {};
                //for (const result of results) {

                //    if (result) {
                //        updatedEnergy[result.id] = result;
                //    }
                //}
                //energy = updatedEnergy;
                energy = results[0].functions;

                lastEnergy = Date.now();
                energyError = deviceErrors;

                updateStatus();

                // Energy has his own output
                node.send([
                    null,
                    {
                        topic: "klikaanklikuit/energy",
                        payload: results[0].functions
                    },
                    null
                ]);

                return energy;

            } catch (error) {

                node.warn(
                    "Energy polling: " + error.message
                );
                energyError = true;
                updateStatus();
                return energy;

            } finally {

                energyPromise = null;

            }

        })();

        return energyPromise;
    }

    // ==========================================
    // DEVICES UPDATE
    // ==========================================

    function update() {

        if (stopped) {
            return Promise.resolve(dashboard);
        }

        if (updatePromise) {
            return updatePromise;
        }

        updatePromise = (async function() {

            try {

                const data = await api.pullDevices();

                if (!data || !Array.isArray(data)) {
                    throw new Error("Invalid dashboard received");
                }

                dashboard = data;

                lastDashboard = Date.now();
                dashboardError = false;
                connectionError = false;
                updateStatus();

                // Technical information
                for (const item of data) {

                    if (stopped) break;

                    const id = item.id;

                    if (!technical[id]) {
                        technical[id] = item;
                    }
                }

                if (!stopped) {

                    node.send([
                        {
                            topic: "klikaanklikuit/dashboard",
                            payload: dashboard
                        },
                        null,
                        null
                    ]);
                    
                }

                return dashboard;

            } catch (error) {

                dashboardError = true;
                updateStatus();

                node.error(
                    "KlikAanKlikUit update: " + error.message
                );

                if (!stopped) {

                    node.send([
                        null,
                        null,
                        {
                            topic: "klikaanklikuit/error",
                            payload: {
                                message: error.message,
                                statusCode: error.response?.status
                            }
                        }
                    ]);
                }

                throw error;

            }

        })().finally(() => {

            updatePromise = null;

        });

        return updatePromise;
    }

    // ==========================================
    // ENSURE DASHBOARD
    // ==========================================

        async function ensureDashboard() {

            if (updatePromise) {
                await updatePromise;
            }

            if (!dashboard || !Array.isArray(dashboard)) {
                await update();
            }

            if (!dashboard || !Array.isArray(dashboard)) {
                throw new Error("Unable to retrieve dashboard");
            }

            return dashboard;
        }

        async function findTypeFirst(devicetype){
            const device = dashboard.find(
                item => item.deviceType === devicetype
            );
            return device ? device.id : null;
        }

        async function findTypeAll(devicetype){
            const devices = dashboard
                .filter(item => item.deviceType === devicetype)
                .map(item => item.id);

            return devices;
        }

        // ==========================================
        // COMMAND HANDLER
        // ==========================================

        async function command(p) {
            //const credentials = account.getCredentials();
            //const aeskey = auth.aeskey;
            //const homeid = auth.homeid;
            //const mac = auth.mac;

            const dashboardActions = [
                "p1",
                "findtype",
                "findtypeAll"
            ];
            
            // Load dashboard when required
            if (dashboardActions.includes(p.action)) {
                await ensureDashboard();
            }

            let id = p.id;
            switch (p.action) {

                case "p1": {
                    const id1 = await findTypeFirst(238);
                    //const devices = dashboard.filter(
                    //    item => item.deviceType === 238
                    //);

                    //const results = Promise.all(
                    //   devices.map(item => api.getStatus(item.id))
                    //);
                    const results = await api.getStatus(id1);
                    return results.functions;                    
                }

                case "findtype":
                    return findTypeFirst(id);

                case "findtypeall":
                    return findTypeAll(id);

                case "dashboard":
                    await update();
                    return dashboard;

                case "pulldevices":
                    return api.pullDevices();
                
                case "devicestatus":
                    return api.getStatus(id);

                case "devicecheck":
                    return api.checkDevice(id);

                case "turnoff":
                    return api.turnOff(id);

                case "turnon":
                    return api.turnOn(id);

                case "dim":
                    return api.dimn(id, p.dim);

                case "zigbeecolor":
                    return api.zigbeeColorTemp(id, p.color);

                case "zigbeedim":
                    return api.zigbeeDim(id, p.dim);

                case "zigbeeswitch":
                    return api.zigbeeSwitch(id, p.power);

                case "zigbeesocket":
                    return api.zigbeeSocket(id, p.power);

                default:
                    throw new Error("Unknown command: " + p.action);

            }
        }

        // ==========================================
        // INITIALIZATION
        // ==========================================
        
        async function initialize() {

            try {

                updateStatus();

                await createClient();

                initialized = true;
                connectionError = false;

                statusTimer = setInterval(() => {

                    updateStatus();

                }, 10000);

                updateStatus();

                // Dashboard polling
                if (pollingEnabled) {

                    await update();

                    timer = setInterval(() => {

                        update().catch(error => {
                            node.error(error);
                        });

                    }, pollInterval);
                }

                // Energy polling
                if (energyPollingEnabled) {

                    energyTimer = setInterval(() => {

                        updateEnergy().catch(error => {
                            node.warn(error);
                        });

                    }, energyInterval);

                    // Eerste energy meting direct uitvoeren
                    updateEnergy().catch(error => {
                        node.warn(error);
                    });
                }

                updateStatus();

            } catch (error) {

                initializationError = error;
                connectionError = true;

                updateStatus();

                node.error(error);
            }
            updateStatus();
        }

        initialize();

        // ==========================================
        // INPUT
        // ==========================================

        node.on("input", async function(msg, send, done) {

            if (!initialized) {
                const error = initializationError ||
                    new Error("KlikAanKlikUit is not initialized");
                if (done) {
                    done(error);
                } else {
                    node.error(error, msg);
                }
                return;
            }

            send = send || node.send;

            try {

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

                const result = await command(msg.payload);
                if (msg.payload.action === "p1") {                      
                    // Energy heeft een eigen output
                    send([
                        null,
                        {
                            topic: "klikaanklikuit/energy",
                            payload: result
                        },
                        null
                    ]);
                } else {                    
                    send([
                        {
                            ...msg,
                            topic: "klikaanklikuit/command",
                            payload: {
                                success: true,
                                action: msg.payload.action,
                                //...(msg.payload.location !== undefined
                                //	? { location: msg.payload.location }
                                //	: {}),
                                action: result
                            }
                        },
                        null, null
                    ]);
                }

                

                if (done) done();

            } catch (error) {

                send([
                    null,
                    null,
                    {
                        ...msg,
                        topic: "klikaanklikuit/error",
                        payload: {
                            success: false,
                            action: msg.payload?.action,
							//...(msg.payload.location !== undefined
							//	? { location: msg.payload.location }
							//	: {}),
                            error: error.message,
                            statusCode: error.response?.status
                        }
                    }
                ]);

                if (done) {
                    done(error);
                }
            }
        });

        // ==========================================
        // CLOSE
        // ==========================================

        node.on("close", function() {

            stopped = true;
            if (timer) {
                clearInterval(timer);
                timer = null;
            }

            if (energyTimer) {
                clearInterval(energyTimer);
                energyTimer = null;
            }

            if (statusTimer) {
                clearInterval(statusTimer);
                statusTimer = null;
            }
        
            updateStatus();
        });
    }

	RED.nodes.registerType(
        "klikaanklikuit-account",
        KlikAanKlikUitAccountNode,
        {
            credentials: {
                email: { type: "text" },
                password: { type: "password" },
                mac: { type: "text" },
                aeskey: { type: "text" },
                homeid: { type: "text" }
            }
        }
    );

    RED.nodes.registerType(
        "klikaanklikuit-home",
        KlikAanKlikUitHome
    );
    

    RED.nodes.registerType(
        "klikaanklikuit-command",
        KlikAanKlikUitHome
    );
};
