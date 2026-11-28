
const axios = require("axios");
const crypto = require("crypto");

const BASE_API_ENTITY =
    "https://trustsmartcloud2.com/ics2000_api/entity.php";

const BASE_API_ACCOUNT =
    "https://trustsmartcloud2.com/ics2000_api/account.php";


class KlikAanKlikUitClient {
    constructor(options = {}) {
        this.email = options.email;
        this.password = options.password;
        this.mac = options.mac;

    }

    async login() {
        if (!this.email || !this.password || !this.mac) {
            throw new Error("KlikAanKlikUit credentials missing");
        }

        const result = await request(config.api.account, {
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

        return {
            aesKey: home.aes_key,
            homeId: home.home_id
        };
        
    }

    // Dashboard
    async getDashboard() {
        return this.api(
            "GET",
            "/homes/dashboard?t=" + Date.now()
        );
    }

}

module.exports = KlikAanKlikUitClientClient;
