
'use strict';

const fs = require("fs");
const path = require("path");

// ============================================================
// HELPERS
// ============================================================


        // File helpers
        function escapeHtml(value) {

            return String(value || "").replace(
                /[&<>"']/g,
                char => ({
                    "&": "&amp;",
                    "<": "&lt;",
                    ">": "&gt;",
                    '"': "&quot;",
                    "'": "&#39;"
                })[char]
            );
        }

// ============================================================
// FILE HANDLES
// ============================================================

        function safeFilename(name) {
            let result = path.basename(
                String(name || "annex")
            );

            result = result
                .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
                .replace(/[. ]+$/g, "");

            return result || "annex";
        }

        function uniqueFilename(directory, filename) {

            const ext = path.extname(filename);

            const base = path.basename(
                filename,
                ext
            );

            let result = filename;
            let counter = 1;

            while (
                fs.existsSync(
                    path.join(directory, result)
                )
            ) {
                result = `${base}_${counter++}${ext}`;
            }

            return result;
        }

// ============================================================
// MODULE EXPORTS
// ============================================================

module.exports = {
    escapeHtml,
    safeFilename,
    uniqueFilename
};
