"use strict";

const API_BASE = "https://mobile.bff.melcloudhome.com";
const USER_AGENT = "MonitorAndControl.App.Mobile/52 CFNetwork/3860.400.51 Darwin/25.3.0";

class MelCloudClient {
    constructor(auth, options = {}) {
        if (!auth) throw new Error("Authentication instance required");
        this.auth = auth;
        this.baseUrl = options.baseUrl || API_BASE;
        this.timeout = options.timeout || 30000;
        this.lastRequest = 0;
        this.minimumRequestInterval = options.minimumRequestInterval || 1000;
    }
    async throttle() {
        const elapsed = Date.now() - this.lastRequest;
        const wait = Math.max(0, this.minimumRequestInterval - elapsed);
        if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
        this.lastRequest = Date.now();
    }
    async getHeaders(extraHeaders = {}) {
        const token = await this.auth.getAccessToken();
        return { Accept: "application/json", Authorization: `Bearer ${token}`,
            "User-Agent": USER_AGENT, ...extraHeaders };
    }
    async request(method, path, payload, options = {}) {
        if (!path.startsWith("/") || path.includes("://")) throw new Error("Invalid API path");
        await this.throttle();
        const headers = await this.getHeaders(options.headers || {});
        const requestOptions = { method, headers, redirect: "error", signal: AbortSignal.timeout(this.timeout) };
        if (payload !== undefined) {
            headers["Content-Type"] = "application/json";
            requestOptions.body = JSON.stringify(payload);
        }
        const url = this.baseUrl + path;
        let response = await fetch(url, requestOptions);
        if (response.status === 401) {
            await this.auth.refresh();
            const refreshedHeaders = await this.getHeaders(options.headers || {});
            if (payload !== undefined) refreshedHeaders["Content-Type"] = "application/json";
            response = await fetch(url, { ...requestOptions, headers: refreshedHeaders });
        }
        const responseText = await response.text();
        let data = null;
        if (responseText) { try { data = JSON.parse(responseText); } catch (_) { data = responseText; } }
        if (!response.ok) {
            const message = typeof data === "object" && data !== null ? JSON.stringify(data) : String(data || response.statusText);
            throw new Error(`MELCloud HTTP ${response.status}: ${message}`);
        }
        return data;
    }
    async get(path, options = {}) { return this.request("GET", path, undefined, options); }
    async post(path, payload, options = {}) { return this.request("POST", path, payload, options); }
    async put(path, payload, options = {}) { return this.request("PUT", path, payload, options); }
    async delete(path, options = {}) { return this.request("DELETE", path, undefined, options); }
    async getContext() { return this.get("/context"); }
    async testConnection() {
        const context = await this.getContext();
        return { connected: true, authenticated: true, timestamp: new Date().toISOString(), contextAvailable: Boolean(context) };
    }
}
module.exports = MelCloudClient;
