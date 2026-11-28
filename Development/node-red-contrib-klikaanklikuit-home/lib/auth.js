
"use strict";

const https = require("https");
const http = require("http");
const { URL } = require("url");
// const klikaanklikuitHome = require("../nodes/klikaanklikuit-home");

const BASE_API_ACCOUNT =
    "https://trustsmartcloud2.com/ics2000_api/account.php";

class KlikAanKlikUitAuth {
    
    constructor(config = {}) {
            this.email = config.email;
            this.password = config.password;    
            this.mac = config.mac; 

            this.aeskey = config.aeskey || null;
            this.homeid = config.homeid || null;

            this.token = config.token || null;  

            this.onToken = typeof config.onToken === "function"
            ? config.onToken
            : async () => {};
            
            this.refreshPromise = null;
    }

    // ==========================================
    // UPDATE TOKEN
    // ==========================================

    setToken(data) {

        // Ondersteun zowel een token als een onToken-wrapper
        const token = data.token || data;

        this.aeskey = token.aeskey;
        this.homeid = token.homeid;

        this.token = {
            aeskey: this.aeskey,
            homeid: this.homeid
        };

        if (data.mac) {
            this.mac = data.mac;
        }

    }

    // ==========================================
    // LOGIN
    // ==========================================
 
    
    async login() {

        if (!this.email || !this.password || !this.mac) {
            throw new Error(
                "KlikAanKlikUit email, password or mac missing"
            );
        }

        const result = await this.request(BASE_API_ACCOUNT, {
            action: "login",
            device_unique_id: "android",
            email: this.email,
            mac: this.mac,
            password_hash: this.password,
            platform: "Android"
        });

        if (!result || !Array.isArray(result.homes) || !result.homes[0]) {
            throw new Error("No home information returned by API");
        }

        const home = result.homes[0];

        if (!home.aes_key || !home.home_id) {
            throw new Error("AES key or Home ID missing from API response");
        }

        if (!/^(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{48}|[0-9a-fA-F]{64})$/.test(home.aes_key)) {
            throw new Error("Invalid AES key returned by API");
        }

        const token = {
            aeskey: home.aes_key,
            homeid: home.home_id
        };

        // Update local authentication state
        this.setToken({
            ...token,
            mac: this.mac
        });

        // Notify account node
        await this.onToken({
            token: this.token,
            mac: this.mac,
            aeskey: this.aeskey,
            homeid: this.homeid,
            connected: true
        });

        return this.token;
    }

    request(url, parameters, timeout = 15000) {
        return new Promise((resolve, reject) => {
            const target = new URL(url);

            for (const [key, value] of Object.entries(parameters)) {
                target.searchParams.set(key, String(value));
            }

            const transport = target.protocol === "https:" ? https : http;

            const req = transport.get(target, {
                timeout,
                headers: {
                    "Accept": "application/json"
                }
            }, res => {
                let body = "";

                res.setEncoding("utf8");

                res.on("data", chunk => {
                    body += chunk;
                });

                res.on("end", () => {
                    if (res.statusCode < 200 || res.statusCode >= 300) {
                        return reject(
                            new Error(`API HTTP error: ${res.statusCode}`)
                        );
                    }

                    try {
                        resolve(JSON.parse(body));
                    } catch {
                        reject(new Error("Invalid JSON response from API"));
                    }
                });
            });

            req.on("timeout", () => {
                req.destroy(new Error("API request timeout"));
            });

            req.on("error", reject);
        });
    }

}

module.exports = KlikAanKlikUitAuth;
