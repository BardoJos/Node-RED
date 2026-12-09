
'use strict';

const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { TextDecoder } = require('util');

const DEFAULT_TEST_IDS = [83, 169, 233];

// ============================================================
// HELPERS
// ============================================================

function safeComponent(value, limit = 100) {
    let result = String(value || '').trim();

    result = result.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    result = result.replace(/[ .]+$/g, '');
    result = result.replace(/\s+/g, ' ');

    return result.substring(0, limit) || 'without_name';
}

function encodeBase64Mime(buffer) {
    const base64 = buffer.toString('base64');

    // MIME line width: maximum 76 characters.
    const lines = base64.match(/.{1,76}/g) || [];

    return Buffer.from(lines.join('\r\n'), 'ascii');
}

function encodeQuotedPrintable(buffer) {
    const input = Buffer.from(buffer);
    const output = [];
    let lineLength = 0;

    function append(value) {
        if (lineLength + value.length > 75) {
            output.push('=\r\n');
            lineLength = 0;
        }

        output.push(value);
        lineLength += value.length;
    }

    for (let i = 0; i < input.length; i++) {
        const byte = input[i];
        const atLineEnd =
            i === input.length - 1 ||
            input[i + 1] === 10 ||
            (input[i + 1] === 13 &&
             input[i + 2] === 10);

        if (
            (byte >= 33 && byte <= 60) ||
            (byte >= 62 && byte <= 126)
        ) {
            append(String.fromCharCode(byte));
        } else if (
            (byte === 32 || byte === 9) &&
            !atLineEnd
        ) {
            append(String.fromCharCode(byte));
        } else if (byte === 13 && input[i + 1] === 10) {
            output.push('\r\n');
            lineLength = 0;
            i++;
        } else if (byte === 10) {
            output.push('\r\n');
            lineLength = 0;
        } else {
            append('=' + byte.toString(16).toUpperCase().padStart(2, '0'));
        }
    }

    return Buffer.from(output.join(''), 'ascii');
}

function encodeMimeBody(bodyValue, transferEncoding) {
    const body = decodeBlob(bodyValue);

    switch (Number(transferEncoding)) {
        case 3:
            // The database contains all decoded binary content.
            return encodeBase64Mime(body);

        case 4:
            // The database contains all decoded text bytes.
            return encodeQuotedPrintable(body);

        case 0:
        case 1:
        case 6:
        default:
            return body;
    }
}

function decodeBlob(value) {
    if (value === null || value === undefined) {
        return Buffer.alloc(0);
    }

    if (Buffer.isBuffer(value)) {
        return value;
    }

    if (value instanceof Uint8Array) {
        return Buffer.from(value);
    }

    return Buffer.from(String(value), 'utf8');
}

function getTransferEncoding(value) {
    const encoding = String(value ?? '').trim().toLowerCase();

    const map = {
        '0': '7bit',
        '1': '8bit',
        '2': 'binary',
        '3': 'base64',
        '4': 'quoted-printable',
        '6': 'multipart'
    };

    return map[encoding] || encoding;
}

function isValidBase64(buffer) {
    const text = buffer.toString('ascii')
        .replace(/\s/g, '');

    if (!text || text.length % 4 !== 0) {
        return false;
    }

    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) {
        return false;
    }

    return true;
}

function encodeQuotedPrintable(buffer) {
    let output = '';

    for (let i = 0; i < buffer.length; i++) {
        const byte = buffer[i];

        // Keep CRLF as line end.
        if (byte === 13 && buffer[i + 1] === 10) {
            output += '\r\n';
            i++;
            continue;
        }

        // Keep safe printable ASCII characters.
        if (
            (byte >= 33 && byte <= 60) ||
            (byte >= 62 && byte <= 126) ||
            byte === 9 ||
            byte === 32
        ) {
            output += String.fromCharCode(byte);
        } else {
            output += '=' + byte.toString(16)
                .toUpperCase()
                .padStart(2, '0');
        }
    }

    return Buffer.from(output, 'ascii');
}

function preparePartBody(bodyValue, transferEncoding) {
    const body = decodeBlob(bodyValue);
    const encoding = getTransferEncoding(transferEncoding);

    switch (encoding) {
        case 'base64': {
            const base64 = body
                .toString('ascii')
                .replace(/\s/g, '');

            if (!isValidBase64(Buffer.from(base64, 'ascii'))) {
                throw new Error(
                    'Invalid Base64 content in MIME part'
                );
            }

            // Return the Base64 text unchanged.
            // The MIME reader will decode it upon import.
            return Buffer.from(base64, 'ascii');
        }

        case 'quoted-printable':
        case '7bit':
        case '8bit':
        case 'binary':
        case 'multipart':
        default:
            return body;
    }
}

// ============================================================
// SQLITE READ ONLY
// ============================================================

function connectRO(filename) {
    if (!fs.existsSync(filename)) {
        throw new Error(`Database not found: ${filename}`);
    }

    return new Database(filename, {
        readonly: true,
        fileMustExist: true,
        timeout: 30000
    });
}

function quickCheck(db, label) {
    const result = db.pragma('quick_check');

    if (!result.length || result[0].quick_check !== 'ok') {
        throw new Error(
            `SQLite-controle ${label} failed`
        );
    }
}

// ============================================================
// MIME HEADER HELPERS
// ============================================================

function splitHeaderBody(header) {
    const separators = [
        Buffer.from('\r\n\r\n'),
        Buffer.from('\n\n')
    ];

    for (const sep of separators) {
        const pos = header.indexOf(sep);

        if (pos >= 0) {
            return [
                header.subarray(0, pos + sep.length),
                header.subarray(pos + sep.length)
            ];
        }
    }

    return [
        Buffer.concat([
            Buffer.from(
                header.toString('latin1').replace(/[\r\n]+$/, ''),
                'latin1'
            ),
            Buffer.from('\r\n\r\n')
        ]),
        Buffer.alloc(0)
    ];
}

function getHeaderValue(header, headerName) {
    const text = header.toString('latin1');

    const escaped = headerName.replace(
        /[.*+?^${}()|[\]\\]/g,
        '\\$&'
    );

    const regex = new RegExp(
        '^' + escaped +
        '\\s*:\\s*([^\\r\\n]*(?:\\r?\\n[ \\t]+[^\\r\\n]*)*)',
        'im'
    );

    const match = text.match(regex);

    return match
        ? match[1].replace(/\r?\n[ \t]+/g, ' ')
        : null;
}


function getBoundary(header) {
    const contentType = getHeaderValue(
        header,
        'Content-Type'
    );

    if (!contentType) {
        throw new Error(
            'Multipart-boundary missing: Content-Type missing. ' +
            'Header: ' +
            header.toString('latin1').substring(0, 500)
        );
    }

    const match = contentType.match(
        /boundary\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/i
    );

    if (!match) {
        throw new Error(
            'Multipart-boundary missing. ' +
            'Content-Type: ' + contentType
        );
    }

    const boundary = match[1] !== undefined
        ? match[1].replace(/\\(.)/g, '$1')
        : match[2];

    if (!boundary) {
        throw new Error('Multipart-boundary is empty');
    }

    return Buffer.from(boundary, 'ascii');
}

function isMultipart(row) {
    const contentType = String(
        row.contentType || ''
    ).trim().toLowerCase();

    // Only true multipart MIME parts.
    if (contentType.startsWith('multipart/')) {
        return true;
    }

    return false;
}

// ============================================================
// MIME RECONSTRUCTION
// ============================================================

function reconstructMessage(rows) {
    const byName = new Map();

    for (const row of rows) {
        byName.set(String(row.partName), row);
    }

    if (!byName.has('TEXT')) {
        throw new Error(
            "Root MIME-record 'TEXT' missing"
        );
    }

    const root = byName.get('TEXT');

    const rootHeader = decodeBlob(
        root.partHeader
    );

    const [rootHead] = splitHeaderBody(
        rootHeader
    );

    const children = new Map();

    for (const name of byName.keys()) {
        if (name === 'TEXT') {
            continue;
        }

        const parent = name.includes('.')
            ? name.substring(0, name.lastIndexOf('.'))
            : 'TEXT';

        if (!children.has(parent)) {
            children.set(parent, []);
        }

        children.get(parent).push(name);
    }

    function comparePartNames(a, b) {
        const aa = a.split('.');
        const bb = b.split('.');

        const length = Math.max(
            aa.length,
            bb.length
        );

        for (let i = 0; i < length; i++) {
            if (aa[i] === undefined) return -1;
            if (bb[i] === undefined) return 1;

            const numeric =
                /^\d+$/.test(aa[i]) &&
                /^\d+$/.test(bb[i]);

            const result = numeric
                ? Number(aa[i]) - Number(bb[i])
                : aa[i].localeCompare(bb[i]);

            if (result !== 0) {
                return result;
            }
        }

        return 0;
    }

    for (const names of children.values()) {
        names.sort(comparePartNames);
    }

    function renderPart(name) {
        const row = byName.get(name);

        const header = decodeBlob(
            row.partHeader
        );

        const body = encodeMimeBody(
            row.partBody,
            row.contentTransferEncoding
        );

        const [head, inlineBody] =
            splitHeaderBody(header);

        if (isMultipart(row)) {
            const boundary = getBoundary(head);

            const nested = children.get(name) || [];

            if (!nested.length) {
                return Buffer.concat([
                    head,
                    Buffer.from('--'),
                    boundary,
                    Buffer.from('--\r\n')
                ]);
            }

            const chunks = [head];

            for (const child of nested) {
                chunks.push(
                    Buffer.from('--'),
                    boundary,
                    Buffer.from('\r\n'),
                    renderPart(child)
                );

                const last = chunks[chunks.length - 1];

                if (!last.subarray(-2).equals(
                    Buffer.from('\r\n')
                )) {
                    chunks.push(
                        Buffer.from('\r\n')
                    );
                }
            }

            chunks.push(
                Buffer.from('--'),
                boundary,
                Buffer.from('--\r\n')
            );

            return Buffer.concat(chunks);
        }

        // Do not modify the original encoded body.
        return Buffer.concat([
            head,
            inlineBody,
            body
        ]);
    }

    if (isMultipart(root)) {
        const boundary = getBoundary(rootHead);

        const chunks = [rootHead];

        for (const child of children.get('TEXT') || []) {
            chunks.push(
                Buffer.from('--'),
                boundary,
                Buffer.from('\r\n'),
                renderPart(child)
            );

            const last = chunks[chunks.length - 1];

            if (!last.subarray(-2).equals(
                Buffer.from('\r\n')
            )) {
                chunks.push(
                    Buffer.from('\r\n')
                );
            }
        }

        chunks.push(
            Buffer.from('--'),
            boundary,
            Buffer.from('--\r\n')
        );

        return Buffer.concat(chunks);
    }

    let raw = Buffer.concat([
        rootHead,
        preparePartBody(
            root.partBody,
            root.contentTransferEncoding
        )
    ]);

    for (const child of children.get('TEXT') || []) {
        raw = Buffer.concat([
            raw,
            renderPart(child)
        ]);
    }

    return raw;
}

// ============================================================
// MESSAGE VALIDATION
// ============================================================

function parseMessage(raw) {
    const separator = raw.indexOf(
        Buffer.from('\r\n\r\n')
    );

    const alternate = raw.indexOf(
        Buffer.from('\n\n')
    );

    let headerEnd = separator;

    if (
        headerEnd < 0 ||
        (alternate >= 0 && alternate < headerEnd)
    ) {
        headerEnd = alternate;
    }

    const header = raw.subarray(
        0,
        headerEnd >= 0 ? headerEnd : raw.length
    ).toString('latin1');

    const from = /^From\s*:/im.test(header);

    const messageId = /^Message-ID\s*:/im.test(header);

    if (!from && !messageId) {
        throw new Error(
            'Message is missing both From and Message ID headers'
        );
    }

    return {
        header,
        from,
        messageId
    };
}

function validateMessage(raw) {
    return parseMessage(raw);
}

// ============================================================
// STATE MANAGEMENT
// ============================================================

function loadState(stateFile) {
    if (!fs.existsSync(stateFile)) {
        return {
            version: 1,
            exported: {}
        };
    }

    let data;

    try {
        data = JSON.parse(
            fs.readFileSync(stateFile, 'utf8')
        );
    } catch (err) {
        throw new Error(
            `Status file cannot be read safely: ${err.message}`
        );
    }

    if (
        !data.exported ||
        typeof data.exported !== 'object' ||
        Array.isArray(data.exported)
    ) {
        throw new Error(
            'Invalid exported administration'
        );
    }

    return data;
}

function saveState(state, workDir) {
    const stateFile = path.join(
        workDir,
        'emclient_state.json'
    );

    const tempFile = path.join(
        workDir,
        'emclient_state.tmp'
    );

    fs.mkdirSync(workDir, {
        recursive: true
    });

    fs.writeFileSync(
        tempFile,
        JSON.stringify(state, null, 2),
        'utf8'
    );

    fs.renameSync(
        tempFile,
        stateFile
    );
}

// ============================================================
// FOLDER MAPPING
// ============================================================

function folderMap(folderDb) {
    const result = {};

    const rows = folderDb.prepare(
        'SELECT id, path FROM Folders'
    ).all();

    for (const row of rows) {
        const parts = String(row.path || '')
            .split('/')
            .filter(part =>
                part !== '' &&
                part !== '.' &&
                part !== '..'
            )
            .map(part =>
                safeComponent(part, 100)
            );

        result[row.id] = parts.length
            ? path.join(...parts)
            : '_Root';
    }

    return result;
}

// ============================================================
// MESSAGE IDENTIFICATION
// ============================================================

function itemKey(row) {
    const fields = [
        String(row.id),
        String(row.uniqueId || ''),
        String(row.messageId || '')
    ];

    return crypto
        .createHash('sha256')
        .update(
            fields.join('|'),
            'utf8'
        )
        .digest('hex');
}

// ============================================================
// MESSAGE TIMESTAMP
// ============================================================

function messageDate(row, parsed) {
    // Use the send date from the original email header (Date:).
    if (parsed.date && !Number.isNaN(parsed.date.getTime())) {
        return parsed.date;
    }

    // Fall back to the date from the eM Client index.
    const n = Number(row.date);

    if (row.date != null && Number.isFinite(n)) {
        const ms = n > 10000000000 ? n : n * 1000;
        const d = new Date(ms);

        if (!Number.isNaN(d.getTime())) {
            return d;
        }
    }

    // Last resort if both dates are missing.
    return new Date();
}

function messageTimestamp(row, parsed) {

    // 1. First the original send date from the MIME header.
    const dateHeader = getHeaderValue(
        Buffer.from(parsed.header, 'latin1'),
        'Date'
    );

    if (dateHeader) {
        const date = new Date(dateHeader);

        if (!Number.isNaN(date.getTime())) {
            return date;
        }
    }

    // 2. Fall back to the date from the eM Client database.
    const value = row.date;

    if (value !== null && value !== undefined) {
        const number = Number(value);

        if (Number.isFinite(number)) {
            const seconds = number > 10000000000
                ? number / 1000
                : number;

            const date = new Date(seconds * 1000);

            if (!Number.isNaN(date.getTime())) {
                return date;
            }
        }
    }

    // 3. Last resort.
    return new Date();
}

// ============================================================
// OUTPUT PATH
// ============================================================


function decodeMimeHeader(value) {
    if (!value) return '';

    return String(value).replace(
        /=\?([^?]+)\?([bq])\?([^?]*)\?=/gi,
        (match, charset, encoding, encodedText) => {
            try {
                let bytes;

                if (encoding.toLowerCase() === 'b') {
                    bytes = Buffer.from(encodedText, 'base64');
                } else {
                    const decoded = encodedText
                        .replace(/_/g, ' ')
                        .replace(/=([0-9a-f]{2})/gi, (_, hex) =>
                            String.fromCharCode(parseInt(hex, 16))
                        );

                    bytes = Buffer.from(decoded, 'latin1');
                }

                return new TextDecoder(charset).decode(bytes);
            } catch (err) {
                return match;
            }
        }
    ).replace(/(\?=)\s+(=\?)/g, '$1$2');
}

function safeFilename(value) {
    return String(value || 'No subject')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/[. ]+$/g, '')
        .trim()
        .slice(0, 150) || 'No subject';
}

function outputPath(
    row,
    parsed,
    folders,
    destination
) {
    const folder = folders[row.folder] ||
        '_Unknown_folder';

    const date = messageTimestamp(
        row,
        parsed
    );

    const pad = (value, length = 2) =>
        String(value).padStart(length, '0');

    const timestamp =
        `${date.getFullYear()}-` +
        `${pad(date.getMonth() + 1)}-` +
        `${pad(date.getDate())} ` +
        `${pad(date.getHours())}-` +
        `${pad(date.getMinutes())}-` +
        `${pad(date.getSeconds())}`;
    const subjectHeader = getHeaderValue(
        Buffer.from(parsed.header, 'latin1'),
        'Subject'
    );

    const subject = decodeMimeHeader(subjectHeader);
    const filename =
        `${timestamp} ` +
        `${String(row.id).padStart(8, '0')} ` + safeFilename(subject) + 
        `.eml`;

    const root = path.resolve(destination);

    const target = path.resolve(
        root,
        folder,
        filename
    );

    // Protect against directory traversal.
    if (!target.startsWith(root + path.sep)) {
        throw new Error(
            'Invalid archive path'
        );
    }

    return target;
}

// ============================================================
// DATABASE FETCH
// ============================================================

function fetchRows(
    indexDb,
    mimeDb,
    onlyIds
) {
    const rows = indexDb.prepare(`
        SELECT
            id,
            uniqueId,
            messageId,
            folder,
            date,
            subject,
            receivedDate
        FROM MailItems
        ORDER BY id
    `).all();

    const mimeQuery = mimeDb.prepare(`
        SELECT
            partName,
            contentType,
            contentTransferEncoding,
            partHeader,
            partBody
        FROM LocalMailContents
        WHERE id = ?
        ORDER BY partName
    `);

    return rows
        .filter(row =>
            !onlyIds ||
            onlyIds.has(Number(row.id))
        )
        .map(row => ({
            row,
            parts: mimeQuery.all(row.id)
        }));
}

// ============================================================
// VALIDATE AND WRITE
// ============================================================

function validateAndWrite(
    row,
    parts,
    folders,
    destination,
    testOnly = false
) {
    const raw = reconstructMessage(parts);
            
    const parsed = validateMessage(raw);

    const target = outputPath(
        row,
        parsed,
        folders,
        destination
    );

    // TEST: only check, nothing to write.
    if (testOnly) {
        return {
            ok: true,
            message:
                `TEST OK | id=${row.id} | ${target} | MIME-delen=${parts.length}`
        };
    }

    fs.mkdirSync(
        path.dirname(target),
        {
            recursive: true
        }
    );

    // Existing file never overwritten.
    if (fs.existsSync(target)) {
        return {
            ok: false,
            message: `BESTAAT AL | ${target}`
        };
    }

    const temp = target + '.tmp';

    try {
        // Create temporary file exclusively.
        fs.writeFileSync(
            temp,
            raw,
            {
                flag: 'wx'
            }
        );

        // Read back check.
        const checkRaw = fs.readFileSync(temp);

        validateMessage(checkRaw);

        // Hardlink publishes without overwriting the existing target file.
        fs.linkSync(temp, target);

        fs.unlinkSync(temp);

        return {
            ok: true,
            message:
                `EXPORTED | id=${row.id} | ${target}`
        };

    } catch (err) {
        if (fs.existsSync(temp)) {
            fs.unlinkSync(temp);
        }

        throw err;
    }
}

// ============================================================
// LOGGING
// ============================================================

function createLogger(
    logFile,
    callback
) {
    fs.mkdirSync(
        path.dirname(logFile),
        {
            recursive: true
        }
    );

    return function log(
        message,
        level = 'info'
    ) {
        const line =
            `${new Date().toISOString()} ` +
            `${level.toUpperCase()} ${message}`;

        fs.appendFileSync(
            logFile,
            line + '\n',
            'utf8'
        );

        if (callback) {
            callback(message, level);
        }
    };
}

// ============================================================
// MAIN RUN
// ============================================================


async function runOnce(settings, callbacks = {}) {
    const source = settings.source;
    const destination = settings.destination;
    const workDir = settings.workDir;

    const mode = settings.mode || 'test';
    const testIds = settings.testIds || DEFAULT_TEST_IDS;
    const limit = settings.limit || undefined;

    const onDashboard = callbacks.onDashboard || (() => {});
    const onProcessed = callbacks.onProcessed || (() => {});
    const onCommand = callbacks.onCommand || (() => {});

    if (!['test', 'run'].includes(mode)) {
        throw new Error('Invalid mode: use test or run');
    }

    if (
        limit !== undefined &&
        (!Number.isInteger(limit) || limit <= 0)
    ) {
        throw new Error('Limit must be a positive integer');
    }

    const stateFile = path.join(workDir, 'emclient_state.json');
    const logFile = path.join(workDir, 'emclient_archiver.log');

    fs.mkdirSync(workDir, { recursive: true });
    fs.mkdirSync(destination, { recursive: true });

    const log = createLogger(logFile, (message, level) => {
        if (level === 'error') {
            onCommand({
                type: 'error',
                message
            });
        }
    });

    const databases = [];

    let processed = 0;
    let successes = 0;
    let failures = 0;
    let skipped = 0;

    try {
        const indexDb = connectRO(
            path.join(source, 'mail_index.dat')
        );
        databases.push(indexDb);

        const mimeDb = connectRO(
            path.join(source, 'mail_data.dat')
        );
        databases.push(mimeDb);

        const folderDb = connectRO(
            path.join(source, 'folders.dat')
        );
        databases.push(folderDb);

        quickCheck(indexDb, 'mail_index');
        quickCheck(mimeDb, 'mail_data');
        quickCheck(folderDb, 'folders');

        const folders = folderMap(folderDb);
        const state = loadState(stateFile);
        const exported = state.exported;

        const onlyIds = mode === 'test'
            ? new Set(testIds)
            : null;

        const records = fetchRows(
            indexDb,
            mimeDb,
            onlyIds
        );

        const total = limit
            ? Math.min(records.length, limit)
            : records.length;

        const dashboard = {
            status: 'running',
            mode,
            total,
            processed: 0,
            exported: 0,
            skipped: 0,
            errors: 0,
            progress: 0,
            startedAt: new Date().toISOString()
        };

        onDashboard({ ...dashboard });

        onCommand({
            type: 'started',
            message: `Archiving started in mode ${mode}`,
            mode
        });

        for (const item of records) {
            const row = item.row;
            const parts = item.parts;
            let result;

            try {
                if (!parts.length) {
                    throw new Error(
                        `No MIME data for message ID ${row.id}`
                    );
                }

                const key = itemKey(row);

                if (mode === 'run' && exported[key]) {
                    skipped++;
                    dashboard.skipped++;

                    processed++;

                    dashboard.processed = processed;
                    dashboard.progress = total
                        ? Math.round(processed / total * 100)
                        : 100;

                    onDashboard({ ...dashboard });
                    continue;
                }

                result = validateAndWrite(
                    row,
                    parts,
                    folders,
                    destination,
                    mode === 'test'
                );

                log(result.message);

                if (!result.ok) {
                    skipped++;
                    dashboard.skipped++;
                } else {
                    successes++;
                    dashboard.exported++;

                    if (mode === 'run') {
                        exported[key] = {
                            id: Number(row.id),
                            uniqueId: String(row.uniqueId || ''),
                            messageId: String(row.messageId || ''),
                            exported_at: new Date().toISOString()
                        };

                        saveState(state, workDir);
                    }

                    const parsed = validateMessage(
                        reconstructMessage(parts)
                    );

                    onProcessed({
                        id: Number(row.id),
                        messageId: row.messageId || '',
                        uniqueId: row.uniqueId || '',
                        subject: getHeaderValue(
                            Buffer.from(parsed.header, 'latin1'),
                            'Subject'
                        ) || row.subject || '',
                        from: getHeaderValue(
                            Buffer.from(parsed.header, 'latin1'),
                            'From'
                        ) || '',
                        folder: folders[row.folder] || '_Onbekende_map',
                        filename: outputPath(
                            row,
                            parsed,
                            folders,
                            destination
                        ),
                        status: mode === 'test'
                            ? 'validated'
                            : 'exported',
                        mode,
                        mimeParts: parts.length,
                        timestamp: new Date().toISOString()
                    });
                }

            } catch (err) {
                failures++;
                dashboard.errors++;

                log(
                    `ERROR | id=${row.id} | ${err.message}`,
                    'error'
                );

                onCommand({
                    type: 'error',
                    id: Number(row.id),
                    message: err.message
                });
            }

            processed++;

            dashboard.processed = processed;
            dashboard.progress = total
                ? Math.round(processed / total * 100)
                : 100;

            onDashboard({ ...dashboard });

            if (limit && processed >= limit) {
                break;
            }
        }

        dashboard.status = failures ? 'completed_with_errors' : 'completed';
        dashboard.processed = processed;
        dashboard.exported = successes;
        dashboard.skipped = skipped;
        dashboard.errors = failures;
        dashboard.progress = 100;
        dashboard.finishedAt = new Date().toISOString();

        onDashboard({ ...dashboard });

        onCommand({
            type: 'completed',
            message: 'Archiving completed',
            result: { ...dashboard }
        });

        return {
            ...dashboard,
            statusCode: failures ? 2 : 0
        };

    } catch (err) {
        onCommand({
            type: 'fatal_error',
            message: err.message
        });

        onDashboard({
            status: 'error',
            mode,
            total: 0,
            processed,
            exported: successes,
            skipped,
            errors: failures + 1,
            progress: 0,
            error: err.message
        });

        throw err;

    } finally {
        for (const db of databases) {
            try {
                db.close();
            } catch (_) {
                // Database connection already closed.
            }
        }
    }
}

// ============================================================
// MODULE EXPORTS
// ============================================================

module.exports = {
    runOnce,
    safeComponent,
    reconstructMessage,
    parseMessage,
    validateMessage,
    itemKey,
    folderMap,
    validateAndWrite
};
