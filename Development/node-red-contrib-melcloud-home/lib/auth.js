"use strict";

const crypto = require("node:crypto");

const AUTH = "https://auth.melcloudhome.com";
const CLIENT_ID = "homemobile";
const REDIRECT_URI = "melcloudhome://";
const SCOPE = "openid profile email offline_access IdentityServerApi";
const USER_AGENT = "MonitorAndControl.App.Mobile/52 CFNetwork/3860.400.51 Darwin/25.3.0";

function decodeHtmlEntities(value) {
    return value
        .replace(/&amp;/gi, "&")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">");
}

function getFormAction(html, currentUrl) {
    const match = html.match(/<form\b[^>]*\baction\s*=\s*["']([^"']+)["']/i);
    if (!match) throw new Error("Cognito login form action not found");
    return new URL(decodeHtmlEntities(match[1]), currentUrl).toString();
}

class MelCloudAuth {
    constructor({ username, password, tokens = {} }) {
        this.username = username;
        this.password = password;
        this.accessToken = tokens.accessToken || null;
        this.refreshToken = tokens.refreshToken || null;
        this.expiresAt = tokens.expiresAt || 0;
        this.verifier = null;
        this.state = null;
        this.cookies = new Map();
    }

    getMetaRefreshUrl(html, currentUrl) {
        const match = html.match(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*url\s*=\s*([^"']+)["']/i);
        if (!match) return null;
        const target = decodeHtmlEntities(match[1].trim().replace(/^['"]|['"]$/g, ""));
        return new URL(target, currentUrl).href;
    }

    async request(url, options = {}) {
        const headers = {
            Accept: "text/html,application/json",
            "User-Agent": USER_AGENT,
            ...options.headers
        };
        if (this.cookies.size) {
            headers.Cookie = [...this.cookies]
                .map(([key, value]) => `${key}=${value}`)
                .join("; ");
        }
        const response = await fetch(url, {
            ...options,
            headers,
            redirect: "manual",
            signal: AbortSignal.timeout(30000)
        });
        for (const cookie of response.headers.getSetCookie()) {
            const pair = cookie.split(";")[0];
            const index = pair.indexOf("=");
            if (index > 0) this.cookies.set(pair.slice(0, index), pair.slice(index + 1));
        }
        return response;
    }

    pkce() {
        this.verifier = crypto.randomBytes(32).toString("base64url");
        return crypto.createHash("sha256").update(this.verifier).digest("base64url");
    }

    async follow(url, options = {}) {
        let current = url;
        let settings = { ...options };
        for (let i = 0; i < 20; i++) {
            const response = await this.request(current, settings);
            if ([301, 302, 303, 307, 308].includes(response.status)) {
                const location = response.headers.get("location");
                if (!location) throw new Error("OAuth redirect missing Location header");
                const next = new URL(location, current).href;
                if (next.startsWith(REDIRECT_URI)) return { response, url: next };
                current = next;
                if (response.status === 303 ||
                    ((response.status === 301 || response.status === 302) && settings.method === "POST")) {
                    settings = { method: "GET" };
                }
                continue;
            }
            const contentType = response.headers.get("content-type") || "";
            if (contentType.includes("text/html")) {
                const html = await response.text();
                const next = this.getMetaRefreshUrl(html, current);
                if (next) {
                    if (next.startsWith(REDIRECT_URI)) return { response, url: next };
                    current = next;
                    settings = { method: "GET" };
                    continue;
                }
                return { response: new Response(html, { status: response.status, headers: response.headers }), url: current };
            }
            return { response, url: current };
        }
        throw new Error("OAuth redirect limit exceeded");
    }

    parseCallback(value) {
        const callback = new URL(value);
        const nested = callback.searchParams.get("RedirectUri");
        if (nested) {
            const decoded = new URL(nested, AUTH);
            const code = decoded.searchParams.get("code");
            const state = decoded.searchParams.get("state");
            if (code) return { code, state };
        }
        return { code: callback.searchParams.get("code"), state: callback.searchParams.get("state") };
    }

    parseForm(html, pageUrl) {
        const action = getFormAction(html, pageUrl);
        const fields = new URLSearchParams();
        const hiddenInputs = html.matchAll(/<input\b[^>]*>/gi);
        for (const match of hiddenInputs) {
            const tag = match[0];
            const type = tag.match(/\btype\s*=\s*["']([^"']+)["']/i);
            const name = tag.match(/\bname\s*=\s*["']([^"']+)["']/i);
            const value = tag.match(/\bvalue\s*=\s*["']([^"']*)["']/i);
            if (type && type[1].toLowerCase() === "hidden" && name) {
                fields.set(decodeHtmlEntities(name[1]), decodeHtmlEntities(value ? value[1] : ""));
            }
        }
        fields.set("cognitoAsfData", "");
        return { action, fields };
    }

    async login() {
        if (!this.username || !this.password) throw new Error("MELCloud credentials missing");
        this.cookies.clear();
        const challenge = this.pkce();
        this.state = crypto.randomBytes(24).toString("base64url");

        const par = await this.request(`${AUTH}/connect/par`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                client_id: CLIENT_ID,
                response_type: "code",
                redirect_uri: REDIRECT_URI,
                scope: SCOPE,
                state: this.state,
                code_challenge: challenge,
                code_challenge_method: "S256"
            })
        });
        if (!par.ok) {
            const errorBody = await par.text();
            throw new Error(`OAuth PAR failed: HTTP ${par.status} - ${errorBody}`);
        }
        const parData = await par.json();
        if (!parData.request_uri) throw new Error("OAuth request_uri missing");

        const authorize = new URL(`${AUTH}/connect/authorize`);
        authorize.searchParams.set("client_id", CLIENT_ID);
        authorize.searchParams.set("request_uri", parData.request_uri);
        const loginPage = await this.follow(authorize.href);
        if (loginPage.url.startsWith(REDIRECT_URI)) throw new Error("Unexpected callback before login");
        const loginResponse = loginPage.response;
        const loginUrl = loginPage.url;
        if (!new URL(loginUrl).hostname.endsWith(".amazoncognito.com")) {
            throw new Error(`Unexpected login page: ${new URL(loginUrl).hostname}`);
        }
        const html = await loginResponse.text();
        const { action, fields } = this.parseForm(html, loginUrl);
        fields.set("username", this.username);
        fields.set("password", this.password);

        const submitted = await this.follow(action, {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Origin: new URL(loginUrl).origin,
                Referer: loginUrl
            },
            body: fields
        });

        let callbackUrl = submitted.url;
        if (!callbackUrl.startsWith(REDIRECT_URI)) {
            const responseText = await submitted.response.text();
            const match = responseText.match(/melcloudhome:\/\/[^"'\\\s<>]+/i);
            if (match) callbackUrl = match[0];
        }
        if (!callbackUrl.startsWith(REDIRECT_URI)) {
            throw new Error("No OAuth callback received. Cognito may require MFA, CAPTCHA or another challenge.");
        }
        const { code, state } = this.parseCallback(callbackUrl);
        if (!code || state !== this.state) throw new Error("Invalid OAuth callback or state");

        const tokenResponse = await this.request(`${AUTH}/connect/token`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                grant_type: "authorization_code",
                client_id: CLIENT_ID,
                code,
                redirect_uri: REDIRECT_URI,
                code_verifier: this.verifier
            })
        });
        if (!tokenResponse.ok) throw new Error(`Token exchange failed: HTTP ${tokenResponse.status}`);
        this.setTokens(await tokenResponse.json());
        this.verifier = null;
        this.state = null;
        return true;
    }

    setTokens(tokens) {
        this.accessToken = tokens.access_token;
        this.refreshToken = tokens.refresh_token || this.refreshToken;
        this.expiresAt = Date.now() + (Number(tokens.expires_in || 3600) * 1000);
    }

    async refresh() {
        if (!this.refreshToken) throw new Error("Refresh token unavailable");
        const response = await this.request(`${AUTH}/connect/token`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                grant_type: "refresh_token",
                client_id: CLIENT_ID,
                refresh_token: this.refreshToken
            })
        });
        if (!response.ok) throw new Error(`Token refresh failed: HTTP ${response.status}`);
        this.setTokens(await response.json());
    }

    async getAccessToken() {
        if (this.accessToken && Date.now() < this.expiresAt - 60000) return this.accessToken;
        if (this.refreshToken) {
            try {
                await this.refresh();
                return this.accessToken;
            } catch (_) {
                this.accessToken = null;
                this.refreshToken = null;
            }
        }
        await this.login();
        return this.accessToken;
    }

    exportTokens() {
        return { accessToken: this.accessToken, refreshToken: this.refreshToken, expiresAt: this.expiresAt };
    }
}

module.exports = MelCloudAuth;
