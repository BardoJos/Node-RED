#!/usr/bin/env node
"use strict";

/*
 * eM Client 11 Local Folders archiver for Node-RED / Node.js.
 * Source SQLite databases are opened read-only.
 *
 * Dependencies (run in the Node-RED user directory):
 *   npm install better-sqlite3 mailparser
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const Database = require("better-sqlite3");
const { simpleParser } = require("mailparser");

// ---- CONFIGURATION ---------------------------------------------------------
const SOURCE = String.raw`D:\Project\eM Client\Local Folders`;
const DESTINATION = String.raw`\\nasf7f273\Project\eM Client Archief`;
const WORK_DIR = String.raw`C:\EmailArchive`;
const STATE_FILE = path.join(WORK_DIR, "emclient_state.json");
const LOG_FILE = path.join(WORK_DIR, "emclient_archiver.log");
const TEST_MESSAGE_IDS = [83, 169, 233];
// ---------------------------------------------------------------------------

function logLine(message) {
    const line = `${new Date().toISOString()} ${message}`;
    console.log(line);
    fs.mkdirSync(WORK_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, line + "\r\n", "utf8");
}

function safeComponent(value, limit = 100) {
    let s = String(value ?? "").trim();
    s = s.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
         .replace(/[ .]+$/g, "")
         .replace(/\s+/g, " ");
    return (s.slice(0, limit) || "zonder_naam");
}

function asBuffer(value) {
    if (value == null) return Buffer.alloc(0);
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof Uint8Array) return Buffer.from(value);
    return Buffer.from(String(value), "utf8");
}

function splitHeaderBody(header) {
    const crlf = header.indexOf(Buffer.from("\r\n\r\n"));
    const lf = header.indexOf(Buffer.from("\n\n"));
    let pos = -1, sepLen = 0;
    if (crlf >= 0 && (lf < 0 || crlf <= lf)) { pos = crlf; sepLen = 4; }
    else if (lf >= 0) { pos = lf; sepLen = 2; }
    if (pos >= 0) {
        return {
            head: header.subarray(0, pos + sepLen),
            inlineBody: header.subarray(pos + sepLen)
        };
    }
    return {
        head: Buffer.concat([header.subarray(0).toString("binary").replace(/[\r\n]+$/g, "")
            ? Buffer.from(header.subarray(0).toString("binary").replace(/[\r\n]+$/g, ""), "binary")
            : Buffer.alloc(0), Buffer.from("\r\n\r\n")]),
        inlineBody: Buffer.alloc(0)
    };
}

function getBoundary(header) {
    const text = header.toString("latin1");
    const m = text.match(/^\s*Content-Type\s*:[^\r\n]*(?:\r?\n[ \t]+[^\r\n]*)*/im);
    const contentType = m ? m[0] : text;
    const b = contentType.match(/boundary\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s\r\n]+))/i);
    const boundary = b && (b[1] || b[2] || b[3]);
    if (!boundary) throw new Error("Multipart-onderdeel heeft geen boundary in Content-Type");
    return Buffer.from(boundary, "ascii");
}

function sortPartNames(a, b) {
    const aa = a.split(".").map(x => /^\d+$/.test(x) ? Number(x) : x);
    const bb = b.split(".").map(x => /^\d+$/.test(x) ? Number(x) : x);
    for (let i = 0; i < Math.min(aa.length, bb.length); i++) {
        if (aa[i] === bb[i]) continue;
        if (typeof aa[i] === "number" && typeof bb[i] === "number") return aa[i] - bb[i];
        return String(aa[i]).localeCompare(String(bb[i]));
    }
    return aa.length - bb.length;
}

function reconstructMessage(rows) {
    const byName = new Map(rows.map(r => [String(r.partName), r]));
    if (!byName.has("TEXT")) throw new Error("Root MIME-record 'TEXT' ontbreekt");

    const children = new Map();
    for (const name of byName.keys()) {
        if (name === "TEXT") continue;
        const parent = name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : "TEXT";
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(name);
    }
    for (const names of children.values()) names.sort(sortPartNames);

    function renderPart(name) {
        const row = byName.get(name);
        const header = asBuffer(row.partHeader);
        const body = asBuffer(row.partBody);
        const { head, inlineBody } = splitHeaderBody(header);
        const type = String(row.contentType || "").toLowerCase();
        const multipart = type.startsWith("multipart/") || Number(row.contentTransferEncoding || 0) === 6;

        if (multipart) {
            const boundary = getBoundary(head);
            const nested = children.get(name) || [];
            if (!nested.length) return Buffer.concat([head, Buffer.from("--"), boundary, Buffer.from("--\r\n")]);
            const chunks = [head];
            for (const child of nested) {
                chunks.push(Buffer.from("--"), boundary, Buffer.from("\r\n"), renderPart(child));
                const last = chunks[chunks.length - 1];
                if (!last.subarray(-2).equals(Buffer.from("\r\n"))) chunks.push(Buffer.from("\r\n"));
            }
            chunks.push(Buffer.from("--"), boundary, Buffer.from("--\r\n"));
            return Buffer.concat(chunks);
        }
        return Buffer.concat([head, inlineBody, body]);
    }

    const root = byName.get("TEXT");
    const rootHeader = asBuffer(root.partHeader);
    const rootHead = splitHeaderBody(rootHeader).head;
    const rootType = String(root.contentType || "").toLowerCase();
    if (rootType.startsWith("multipart/") || Number(root.contentTransferEncoding || 0) === 6) {
        const boundary = getBoundary(rootHead);
        const chunks = [rootHead];
        for (const child of (children.get("TEXT") || [])) {
            chunks.push(Buffer.from("--"), boundary, Buffer.from("\r\n"), renderPart(child));
            const last = chunks[chunks.length - 1];
            if (!last.subarray(-2).equals(Buffer.from("\r\n"))) chunks.push(Buffer.from("\r\n"));
        }
        chunks.push(Buffer.from("--"), boundary, Buffer.from("--\r\n"));
        return Buffer.concat(chunks);
    }
    const chunks = [rootHead, asBuffer(root.partBody)];
    for (const child of (children.get("TEXT") || [])) chunks.push(renderPart(child));
    return Buffer.concat(chunks);
}

function loadState() {
    if (!fs.existsSync(STATE_FILE)) return { version: 1, exported: {} };
    let data;
    try {
        data = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
        if (!data || typeof data.exported !== "object" || Array.isArray(data.exported)) {
            throw new Error("ongeldige exported-administratie");
        }
        return data;
    } catch (e) {
        throw new Error(`Statusbestand kan niet veilig worden gelezen: ${e.message}`);
    }
}

function saveState(state) {
    fs.mkdirSync(WORK_DIR, { recursive: true });
    const tmp = STATE_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, STATE_FILE);
}

function folderMap(folderDb) {
    const result = new Map();
    for (const row of folderDb.prepare("SELECT id, path FROM Folders").all()) {
        const parts = String(row.path || "").split("/").filter(p => p && p !== ".");
        result.set(Number(row.id), parts.length ? path.join(...parts.map(p => safeComponent(p, 100))) : "_Root");
    }
    return result;
}

function itemKey(row) {
    const fields = [String(row.id), String(row.uniqueId || ""), String(row.messageId || "")];
    return crypto.createHash("sha256").update(fields.join("|"), "utf8").digest("hex");
}

function messageDate(row, parsed) {
    const n = Number(row.date);
    if (row.date != null && Number.isFinite(n)) {
        const ms = n > 10000000000 ? n : n * 1000;
        const d = new Date(ms);
        if (!Number.isNaN(d.getTime())) return d;
    }
    if (parsed.date && !Number.isNaN(parsed.date.getTime())) return parsed.date;
    return new Date();
}

function outputPath(row, parsed, folders) {
    const folder = folders.get(Number(row.folder || 0)) || "_Onbekende_map";
    const d = messageDate(row, parsed);
    const stamp = [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, "0"),
        String(d.getDate()).padStart(2, "0")
    ].join("-") + "_" + [
        String(d.getHours()).padStart(2, "0"),
        String(d.getMinutes()).padStart(2, "0"),
        String(d.getSeconds()).padStart(2, "0")
    ].join("-");
    const subject = safeComponent(parsed.subject || row.subject || "", 90);
    const filename = `${stamp}_${String(row.id).padStart(8, "0")}_${subject}.eml`;
    return path.join(DESTINATION, folder, filename);
}

async function runOnce(mode, limit) {
    fs.mkdirSync(WORK_DIR, { recursive: true });
    const indexDb = new Database(path.join(SOURCE, "mail_index.dat"), { readonly: true, fileMustExist: true });
    const mimeDb = new Database(path.join(SOURCE, "mail_data.dat"), { readonly: true, fileMustExist: true });
    const folderDb = new Database(path.join(SOURCE, "folders.dat"), { readonly: true, fileMustExist: true });

    try {
        for (const [db, label] of [[indexDb, "mail_index"], [mimeDb, "mail_data"], [folderDb, "folders"]]) {
            db.pragma("query_only = ON");
            const check = db.pragma("quick_check", { simple: true });
            if (check !== "ok") throw new Error(`SQLite-controle ${label} mislukt: ${check}`);
        }

        const folders = folderMap(folderDb);
        const state = loadState();
        const exported = state.exported;
        const rows = indexDb.prepare(`
            SELECT id, uniqueId, messageId, folder, date, subject, receivedDate
            FROM MailItems ORDER BY id
        `).all();
        const getParts = mimeDb.prepare(`
            SELECT partName, contentType, contentTransferEncoding, partHeader, partBody
            FROM LocalMailContents WHERE id = ? ORDER BY partName
        `);

        let processed = 0, successes = 0, failures = 0;
        for (const row of rows) {
            if (mode === "test" && !TEST_MESSAGE_IDS.includes(Number(row.id))) continue;
            const key = itemKey(row);
            if (mode === "run" && Object.prototype.hasOwnProperty.call(exported, key)) continue;

            const parts = getParts.all(row.id);
            if (!parts.length) {
                failures++;
                logLine(`FOUT | id=${row.id} | Geen MIME-data`);
                continue;
            }

            try {
                const raw = reconstructMessage(parts);
                const parsed = await simpleParser(raw, { skipHtmlToText: true, skipTextToHtml: true });
                if (!parsed.from && !parsed.messageId) {
                    throw new Error("Bericht mist zowel From als Message-ID; export geweigerd");
                }
                const target = outputPath(row, parsed, folders);

                if (mode === "test") {
                    logLine(`TEST OK | id=${row.id} | ${target} | MIME-delen=${parts.length}`);
                } else {
                    fs.mkdirSync(path.dirname(target), { recursive: true });
                    if (fs.existsSync(target)) {
                        logLine(`BESTAAT AL | id=${row.id} | ${target}`);
                    } else {
                        const temp = target + ".tmp";
                        fs.writeFileSync(temp, raw, { flag: "wx" });
                        const reread = fs.readFileSync(temp);
                        const check = await simpleParser(reread, { skipHtmlToText: true, skipTextToHtml: true });
                        if (!check.from && !check.messageId) {
                            fs.unlinkSync(temp);
                            throw new Error("Terugleescontrole mislukt");
                        }
                        fs.renameSync(temp, target);
                        logLine(`GEËXPORTEERD | id=${row.id} | ${target}`);
                    }
                    exported[key] = {
                        id: Number(row.id),
                        uniqueId: String(row.uniqueId || ""),
                        messageId: String(row.messageId || ""),
                        exported_at: new Date().toISOString()
                    };
                    saveState(state);
                }
                successes++;
            } catch (e) {
                failures++;
                logLine(`FOUT | id=${row.id} | ${e.stack || e.message}`);
            }

            processed++;
            if (limit && processed >= limit) break;
        }
        logLine(`KLAAR | verwerkt=${processed} | geslaagd=${successes} | fouten=${failures}`);
        return failures ? 2 : 0;
    } finally {
        indexDb.close();
        mimeDb.close();
        folderDb.close();
    }
}

async function main() {
    const args = process.argv.slice(2);
    const mode = args.includes("--test") ? "test" : "run";
    if (!args.includes("--test") && !args.includes("--run")) {
        throw new Error("Gebruik: node emclient_archiver.js --test of --run");
    }
    const limitIndex = args.indexOf("--limit");
    const limit = limitIndex >= 0 ? Number(args[limitIndex + 1]) : null;
    return runOnce(mode, Number.isFinite(limit) && limit > 0 ? limit : null);
}

main().then(code => { process.exitCode = code; })
    .catch(err => {
        try { logLine(`FATALE FOUT | ${err.stack || err.message}`); }
        catch (_) { console.error(err); }
        process.exitCode = 1;
    });
