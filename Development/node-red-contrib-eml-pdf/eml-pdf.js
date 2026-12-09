
"use strict";

const utils = require('./lib/eml2pdfutils');

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { simpleParser } = require("mailparser");
const { chromium } = require("playwright");
const { PDFDocument } = require("pdf-lib");

module.exports = function (RED) {

    function EmlPdfNode(config) {
        RED.nodes.createNode(this, config);

        const node = this;

        // Configuration
        const sourceDir = path.resolve(
            config.sourceDir || "C:\\EML\\Inbox"
        );

        const outputDir = path.resolve(
            config.outputDir || "C:\\PDF\\Inbox"
        );

        const interval = Math.max(
            0,
            Number(config.interval) || 0
        );

        const stableMs = Math.max(
            0,
            Number(config.stableMs) || 3000
        );

        const maxBatch = Math.max(
            0,
            Number(config.maxBatch) || 0
        );

        const pageFormat = config.pageFormat || "A4";

        const startOnDeploy = config.startOnDeploy !== false;

        // Internal state
        let queue = [];
        let queued = new Set();

        let runner = null;
        let timer = null;
        let browser = null;

        let currentFile = null;

        let paused = false;
        let stopRequested = false;
        let closed = false;

        let stats = {
            total: 0,
            processed: 0,
            errors: 0,
            skipped: 0,
            started: null,
            finished: null
        };

        // Dashboard output
        function dashboard(status, extra = {}) {

            const payload = {
                status,

                total: stats.total,
                processed: stats.processed,
                errors: stats.errors,
                skipped: stats.skipped,

                remaining: queue.length,

                currentFile: currentFile || null,

                progress: stats.total
                    ? Math.round(
                        stats.processed / stats.total * 100
                    )
                    : 0,

                paused,
                busy: !!runner,

                timerInterval: interval,

                started: stats.started,
                finished: stats.finished,

                ...extra
            };

            node.status({
                fill:
                    status === "error" ? "red" :
                    status === "processing" ? "blue" :
                    status === "paused" ? "yellow" :
                    status === "completed" ? "green" :
                    "grey",

                shape: status === "processing"
                    ? "dot"
                    : "ring",

                text:
                    `${status} | ${stats.processed}/${stats.total}`
            });

            node.send([
                {
                    topic: "dashboard",
                    payload
                },
                null,
                null
            ]);
        }

        // Data output
        function dataOutput(payload) {

            node.send([
                null,
                {
                    topic: "data",
                    payload
                },
                null
            ]);
        }

        // Error output
        function errorOutput(
            error,
            filename,
            severity = "error"
        ) {

            if (severity === "error") {
                stats.errors++;
            }

            const payload = {
                status: severity,

                file: filename || null,

                message: error instanceof Error
                    ? error.message
                    : String(error),

                timestamp: new Date().toISOString()
            };

            node.send([
                null,
                null,
                {
                    topic: "errors",
                    payload
                }
            ]);
        }

        // Recursive scanner
        async function scanDirectory(
            directory,
            results = []
        ) {

            let items;

            try {

                items = await fs.promises.readdir(
                    directory,
                    {
                        withFileTypes: true
                    }
                );

            } catch (error) {

                errorOutput(error, directory);

                return results;
            }

            for (const item of items) {

                if (closed) break;

                const fullPath = path.join(
                    directory,
                    item.name
                );

                if (item.isDirectory()) {

                    await scanDirectory(
                        fullPath,
                        results
                    );

                } else if (
                    item.isFile() &&
                    item.name.toLowerCase().endsWith(".eml")
                ) {

                    try {

                        const stat = await fs.promises.stat(
                            fullPath
                        );

                        // Bestand moet stabiel zijn
                        if (
                            Date.now() - stat.mtimeMs < stableMs
                        ) {
                            continue;
                        }

                        const relative = path.relative(
                            sourceDir,
                            fullPath
                        );

                        const pdfPath = path.join(
                            outputDir,
                            relative.replace(
                                /\.eml$/i,
                                ".pdf"
                            )
                        );

                        const key = path.resolve(
                            fullPath
                        ).toLowerCase();

                        // Alleen nieuwe bestanden
                        if (
                            !fs.existsSync(pdfPath) &&
                            !queued.has(key)
                        ) {

                            results.push({
                                emlPath: fullPath,
                                pdfPath,
                                key
                            });

                            queued.add(key);
                        }

                    } catch (error) {

                        errorOutput(
                            error,
                            fullPath
                        );
                    }
                }
            }

            return results;
        }

        // Scan bronmap
        async function discover() {

            if (
                closed ||
                paused ||
                stopRequested
            ) {
                return;
            }

            if (!fs.existsSync(sourceDir)) {

                errorOutput(
                    new Error(
                        "Bronmap bestaat niet: " + sourceDir
                    ),
                    sourceDir
                );

                return;
            }

            const found = await scanDirectory(
                sourceDir
            );

            // Batchlimiet
            if (maxBatch > 0) {

                const allowed = Math.max(
                    0,
                    maxBatch - queue.length
                );

                const excess = found.splice(
                    allowed
                );

                excess.forEach(item => {
                    queued.delete(item.key);
                });
            }

            queue.push(...found);

            if (found.length) {

                stats.total += found.length;

                dashboard("processing", {
                    message:
                        found.length +
                        " nieuwe EML-bestanden gevonden"
                });

                runQueue();

            } else if (!runner) {

                dashboard("idle", {
                    message:
                        "Geen nieuwe EML-bestanden gevonden"
                });
            }
        }

        // Convert email
        async function convertEmail(item) {

            const raw = await fs.promises.readFile(
                item.emlPath
            );

            const mail = await simpleParser(raw);

            let body = mail.html
                ? String(mail.html)
                : `<pre style="white-space:pre-wrap">${utils.escapeHtml(mail.text || "")}</pre>`;

            const attachmentNames = [];
            const pdfAttachments = [];
            const imageAttachments = [];
            const otherAttachments = [];

            // Process attachments
            for (
                let i = 0;
                i < (mail.attachments || []).length;
                i++
            ) {

                const att = mail.attachments[i];

                if (!att.content) continue;

                const mime = String(
                    att.contentType ||
                    "application/octet-stream"
                ).toLowerCase();

                const filename = utils.safeFilename(
                    att.filename || `bijlage_${i + 1}`
                );

                const content = Buffer.from(
                    att.content
                );

                const cid = att.contentId
                    ? String(att.contentId).replace(
                        /^<|>$/g,
                        ""
                    )
                    : null;

                const inline =
                    !!cid &&
                    mime.startsWith("image/") &&
                    new RegExp(
                        "cid:" +
                        cid.replace(
                            /[.*+?^${}()|[\]\\]/g,
                            "\\$&"
                        ),
                        "i"
                    ).test(body);

                // Inline image
                if (inline) {

                    const uri =
                        `data:${mime};base64,${content.toString("base64")}`;

                    const escapedCid = cid.replace(
                        /[.*+?^${}()|[\]\\]/g,
                        "\\$&"
                    );

                    body = body.replace(
                        new RegExp(
                            "cid:" + escapedCid,
                            "gi"
                        ),
                        uri
                    );
                }

                // PDF attachment
                if (
                    mime === "application/pdf" ||
                    filename.toLowerCase().endsWith(".pdf")
                ) {

                    attachmentNames.push(filename);

                    pdfAttachments.push({
                        filename,
                        content
                    });

                }

                // Image attachments
                else if (mime.startsWith("image/")) {

                    attachmentNames.push(filename);

                    if (!inline) {

                        imageAttachments.push({
                            filename,
                            mime,
                            content
                        });
                    }

                }

                // Other attachments
                else {

                    attachmentNames.push(
                        filename + " (bijlagenmap)"
                    );

                    otherAttachments.push({
                        filename,
                        content
                    });
                }
            }

            // Save other attachments
            if (otherAttachments.length) {

                const attachmentDir =
                    item.pdfPath.replace(
                        /\.pdf$/i,
                        "_bijlagen"
                    );

                await fs.promises.mkdir(
                    attachmentDir,
                    {
                        recursive: true
                    }
                );

                for (const att of otherAttachments) {

                    const filename = utils.uniqueFilename(
                        attachmentDir,
                        att.filename
                    );

                    await fs.promises.writeFile(
                        path.join(
                            attachmentDir,
                            filename
                        ),
                        att.content
                    );
                }
            }

            // Email metadata
            const from = mail.from?.text || "";
            const to = mail.to?.text || "";
            const cc = mail.cc?.text || "";

            const subject =
                mail.subject || "(Geen onderwerp)";

            const date = mail.date
                ? new Date(mail.date).toLocaleString("nl-NL")
                : "";

            // Image attachment pages
            const attachmentHtml =
                imageAttachments.map(att => {

                    const uri =
                        `data:${att.mime};base64,${att.content.toString("base64")}`;

                    return `
                        <div class="attachment-page">
                            <h3>Bijlage: ${utils.escapeHtml(att.filename)}</h3>
                            <img src="${uri}">
                        </div>
                    `;

                }).join("");

            // Build complete HTML
            const html = `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="utf-8">

                    <style>

                        @page {
                            size: ${pageFormat};
                            margin: 15mm;
                        }

                        body {
                            font-family: Arial, sans-serif;
                            font-size: 12px;
                            color: #222;
                            overflow-wrap: anywhere;
                        }

                        .header {
                            background: #f4f4f4;
                            padding: 12px;
                            border-left: 4px solid #0066cc;
                            margin-bottom: 20px;
                        }

                        .header p {
                            margin: 4px 0;
                        }

                        .content {
                            line-height: 1.45;
                            overflow-wrap: anywhere;
                        }

                        .content img {
                            max-width: 100%;
                            height: auto;
                        }

                        .attachment-page {
                            page-break-before: always;
                            break-before: page;
                        }

                        .attachment-page img {
                            max-width: 100%;
                            max-height: 250mm;
                            height: auto;
                            display: block;
                            margin: auto;
                        }

                        table {
                            max-width: 100%;
                            border-collapse: collapse;
                        }

                        pre {
                            white-space: pre-wrap;
                            overflow-wrap: anywhere;
                        }

                    </style>
                </head>

                <body>

                    <div class="header">

                        <p>
                            <b>Van:</b>
                            ${utils.escapeHtml(from)}
                        </p>

                        <p>
                            <b>Aan:</b>
                            ${utils.escapeHtml(to)}
                        </p>

                        ${cc
                            ? `<p><b>CC:</b> ${utils.escapeHtml(cc)}</p>`
                            : ""
                        }

                        <p>
                            <b>Datum:</b>
                            ${utils.escapeHtml(date)}
                        </p>

                        <p>
                            <b>Onderwerp:</b>
                            ${utils.escapeHtml(subject)}
                        </p>

                        ${attachmentNames.length
                            ? `<p><b>Bijlagen:</b> ${attachmentNames.map(utils.escapeHtml).join(", ")}</p>`
                            : ""
                        }

                    </div>

                    <div class="content">
                        ${body}
                    </div>

                    ${attachmentHtml}

                </body>
                </html>
            `;

            // Create local PDF using Chromium
            const page = await browser.newPage({
                javaScriptEnabled: false
            });

            let pdfBytes;

            try {

                // Block external network resources
                await page.route("**/*", route => {

                    const url = route.request().url();

                    if (
                        url.startsWith("data:") ||
                        url.startsWith("about:")
                    ) {
                        return route.continue();
                    }

                    return route.abort();
                });

                // Load HTML
                await page.setContent(html, {
                    waitUntil: "load",
                    timeout: 60000
                });

                // Wait for images
                await page.waitForFunction(
                    () => Array.from(
                        document.images
                    ).every(img => img.complete),
                    null,
                    {
                        timeout: 15000
                    }
                ).catch(() => {});

                // Generate PDF
                pdfBytes = await page.pdf({

                    format: pageFormat,

                    printBackground: true,

                    preferCSSPageSize: true

                });

            } finally {

                await page.close();
            }

            // Load generated PDF
            const finalPdf = await PDFDocument.load(
                pdfBytes
            );

            // Merge PDF attachments
            for (const att of pdfAttachments) {

                try {

                    const attachmentPdf =
                        await PDFDocument.load(
                            att.content,
                            {
                                ignoreEncryption: true
                            }
                        );

                    const pages = await finalPdf.copyPages(
                        attachmentPdf,
                        attachmentPdf.getPageIndices()
                    );

                    pages.forEach(page => {
                        finalPdf.addPage(page);
                    });

                } catch (error) {

                    errorOutput(
                        new Error(
                            "PDF-bijlage overgeslagen: " +
                            att.filename +
                            ": " +
                            error.message
                        ),
                        item.emlPath,
                        "warning"
                    );
                }
            }

            // Final PDF buffer
            const finalBytes = Buffer.from(
                await finalPdf.save()
            );

            // Create destination directory
            await fs.promises.mkdir(
                path.dirname(item.pdfPath),
                {
                    recursive: true
                }
            );

            // Write temporary PDF first
            const tempPath =
                item.pdfPath +
                ".tmp-" +
                crypto.randomUUID();

            try {

                await fs.promises.writeFile(
                    tempPath,
                    finalBytes
                );

                // Rename temporary PDF to final PDF
                await fs.promises.rename(
                    tempPath,
                    item.pdfPath
                );

            } catch (error) {

                await fs.promises.unlink(
                    tempPath
                ).catch(() => {});

                throw error;
            }

            // Return conversion result
            return {

                eml: item.emlPath,

                pdf: item.pdfPath,

                size: finalBytes.length,

                attachments: attachmentNames,

                attachmentCount:
                    attachmentNames.length,

                pages: finalPdf.getPageCount(),

                subject,

                from,

                to,

                date
            };
        }

        // Queue engine
        async function runQueue() {

            if (
                runner ||
                closed ||
                paused ||
                stopRequested
            ) {
                return;
            }

            runner = (async () => {

                try {

                    if (!queue.length) return;

                    browser = await chromium.launch({
                        headless: true
                    });

                    while (
                        queue.length &&
                        !closed
                    ) {

                        if (
                            paused ||
                            stopRequested
                        ) {
                            break;
                        }

                        const item = queue.shift();

                        currentFile = item.emlPath;

                        dashboard("processing", {
                            message:
                                "E-mail wordt verwerkt"
                        });

                        try {

                            const result =
                                await convertEmail(item);

                            stats.processed++;

                            dataOutput({
                                status: "success",
                                ...result,
                                timestamp:
                                    new Date().toISOString()
                            });

                        } catch (error) {

                            errorOutput(
                                error,
                                item.emlPath
                            );

                        } finally {

                            queued.delete(item.key);

                            currentFile = null;
                        }

                        dashboard("processing");
                    }

                } catch (error) {

                    errorOutput(
                        error,
                        currentFile
                    );

                } finally {

                    if (browser) {

                        await browser.close().catch(error => {
                            errorOutput(error, currentFile);
                        });

                        browser = null;
                    }

                    runner = null;

                    if (closed) return;

                    if (stopRequested) {

                        queue.forEach(item => {
                            queued.delete(item.key);
                        });

                        queue = [];

                        stopRequested = false;

                        stats.finished =
                            new Date().toISOString();

                        dashboard("stopped");

                    } else if (paused) {

                        dashboard("paused");

                    } else if (queue.length) {

                        runQueue();

                    } else {

                        stats.finished =
                            new Date().toISOString();

                        dashboard("completed");
                    }
                }

            })();

            await runner;
        }

        // Start processing
        async function start() {

            if (closed) return;

            paused = false;
            stopRequested = false;

            if (!stats.started || stats.finished) {

                stats = {
                    total: 0,
                    processed: 0,
                    errors: 0,
                    skipped: 0,
                    started: new Date().toISOString(),
                    finished: null
                };
            }

            await discover();
        }

        // Stop processing
        function stop() {

            stopRequested = true;
            paused = false;

            if (!runner) {

                queue.forEach(item => {
                    queued.delete(item.key);
                });

                queue = [];

                stopRequested = false;

                stats.finished =
                    new Date().toISOString();

                dashboard("stopped");

            } else {

                dashboard("stopping");
            }
        }

        // Pause processing
        function pause() {

            paused = true;

            dashboard("paused");
        }

        // Resume processing
        function resume() {

            if (!paused) return;

            paused = false;

            dashboard("processing");

            runQueue();
        }

        // Show status
        function showStatus() {

            dashboard(
                paused
                    ? "paused"
                    : runner
                        ? "processing"
                        : "idle"
            );
        }

        // Input commands
        node.on("input", async function (msg) {

            const command = String(
                msg.payload || ""
            ).toLowerCase();

            try {

                switch (command) {

                    case "start":
                        await start();
                        break;

                    case "scan":

                        if (
                            !paused &&
                            !stopRequested
                        ) {
                            await discover();
                        }

                        break;

                    case "stop":
                        stop();
                        break;

                    case "pause":
                        pause();
                        break;

                    case "resume":
                        resume();
                        break;

                    case "status":
                        showStatus();
                        break;

                    default:

                        errorOutput(
                            new Error(
                                "Onbekend commando: " +
                                command
                            ),
                            null,
                            "warning"
                        );
                }

            } catch (error) {

                errorOutput(error);
            }
        });

        // Internal timer
        if (interval > 0) {

            timer = setInterval(() => {

                if (
                    !paused &&
                    !stopRequested &&
                    !closed
                ) {

                    discover().catch(error => {
                        errorOutput(error);
                    });
                }

            }, interval * 1000);
        }

        // Start automatically after deploy
        if (startOnDeploy) {

            setTimeout(() => {

                if (!closed) {

                    start().catch(error => {
                        errorOutput(error);
                    });
                }

            }, 2000);

        } else {

            dashboard("idle");
        }

        // Cleanup
        node.on("close", function (removed, done) {

            if (typeof removed === "function") {
                done = removed;
            }

            closed = true;

            stopRequested = true;
            paused = false;

            if (timer) {

                clearInterval(timer);

                timer = null;
            }

            queue = [];
            queued.clear();

            const finish = async () => {

                if (runner) {
                    await runner.catch(() => {});
                }

                if (browser) {

                    await browser.close().catch(() => {});

                    browser = null;
                }

                if (typeof done === "function") {
                    done();
                }
            };

            finish();
        });
    }

    RED.nodes.registerType(
        "eml-pdf",
        EmlPdfNode
    );
};
