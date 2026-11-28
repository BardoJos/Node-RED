
"use strict";

const crypto = require("crypto");

class Command {
    constructor() {
        this._header = new Uint8Array(43);
        this._data = new Uint8Array();

        this.setframe(1);
    }

    setframe(num) {
        if (num >= 0 && num <= 255) {
            this._header[0] = num;
        }
    }

    settype(num) {
        if (num >= 0 && num <= 255) {
            this._header[2] = num;
        }
    }

    setmac(mac) {
        // Verwijder dubbele punten, streepjes en spaties
        const hex = mac.replace(/[:-\s]/g, "");

        // Controleer of het een geldig MAC-adres is
        if (!/^[0-9a-fA-F]{12}$/.test(hex)) {
            throw new Error("Ongeldig MAC-adres: " + mac);
        }

        // Zet hex om naar bytes
        const arr = new Uint8Array(
            hex.match(/.{2}/g).map(byte => parseInt(byte, 16))
        );

        // Plaats MAC-adres in header vanaf positie 3
        this._header.set(arr, 3);
    }

    setmagic() {
        this.insertint32(653213, 9);
    }

    setentityid(entityid) {
        this.insertint32(entityid, 29);
    }

    /*async setdata(data, aes) {
        this._data = await encrypt(data, aes);

        if (!(this._data instanceof Uint8Array)) {
            this._data = new Uint8Array(this._data);
        }
    }*/

    async setdata(data) {
        this._data = data;

        if (!(this._data instanceof Uint8Array)) {
            this._data = new Uint8Array(this._data);
        }
    }

    insertint16(num, offset) {
        this._header[offset] = num & 0xff;
        this._header[offset + 1] = (num >> 8) & 0xff;
    }

    insertint32(num, offset) {
        this._header[offset] = num & 0xff;
        this._header[offset + 1] = (num >> 8) & 0xff;
        this._header[offset + 2] = (num >> 16) & 0xff;
        this._header[offset + 3] = (num >> 24) & 0xff;
    }

    getcommand() {
        this.insertint16(this._data.length, 41);

        return (
            this.bytesToHex(this._header) +
            this.bytesToHex(this._data)
        );
    }

    bytesToHex(bytes) {
        return Array.from(bytes)
            .map(byte => byte.toString(16).padStart(2, "0"))
            .join("");
    }
}

module.exports = Command;