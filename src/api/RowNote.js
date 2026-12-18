const express = require("express");
const verifyHmac = require("../middleware/verifyHmac");
const { env } = require("../config/env");
const { nowMs } = require("../utils/utils");
const { processSingle, processBatch, classifyError } = require("../services/commentService");

const router = express.Router();

const setTiming = (res, started, dbMs) => {
    const total = nowMs() - started;
    const parts = [];
    if (Number.isFinite(dbMs)) parts.push(`db;dur=${dbMs}`);
    parts.push(`total;dur=${total}`);
    res.set("Server-Timing", parts.join(", "));
    return total;
};

/**
 * POST /api/row-note
 * Unchanged contract: { action: "save" | "delete", CommentCode, FilterJSON, Comments, ReportName, Username, KPI }
 * Response keeps { code, msg } and adds `data` with the persisted confirmation.
 */
router.post("/", verifyHmac, async (req, res) => {
    const started = nowMs();
    try {
        const result = await processSingle(req.body);
        const totalMs = setTiming(res, started, result.dbMs);
        console.log(
            `[row-note] ${result.action} ok code=${result.CommentCode} row=${result.rowKey.slice(0, 12)} db=${result.dbMs}ms total=${totalMs}ms${result.replayed ? " (replayed)" : ""}${result.duplicate ? " (duplicate)" : ""}`
        );
        return res.json({
            code: 200,
            msg: result.action === "save" ? "Comment saved successfully" : "Comment deleted successfully",
            data: result,
        });
    } catch (err) {
        const c = classifyError(err);
        const totalMs = setTiming(res, started);
        if (c.status >= 500 || c.status === 409) {
            console.error(`[row-note] ${req.body?.action} failed after ${totalMs}ms:`, err.message);
        }
        return res.status(c.status).json({ code: c.status, msg: c.msg, retryable: c.retryable });
    }
});

/**
 * POST /api/row-note/batch
 * Body: { items: [ <same shape as POST /api/row-note>, ... ] }
 * Used by the visual to flush unsynced comments from localStorage in one call.
 * Always 200 when the batch itself is valid; per-item outcome is in data.results.
 */
router.post("/batch", verifyHmac, async (req, res) => {
    const started = nowMs();
    const items = req.body?.items;
    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ code: 400, msg: "Bad request: items must be a non-empty array" });
    }
    if (items.length > env.maxBatchItems) {
        return res.status(400).json({ code: 400, msg: `Bad request: at most ${env.maxBatchItems} items per batch` });
    }

    try {
        const results = await processBatch(items);
        const failed = results.filter((r) => !r.ok).length;
        const totalMs = setTiming(res, started);
        console.log(`[row-note] batch items=${items.length} failed=${failed} total=${totalMs}ms`);
        return res.json({
            code: 200,
            msg: failed === 0 ? "All comments synced" : `${failed} of ${items.length} comments failed`,
            data: { allSucceeded: failed === 0, results },
        });
    } catch (err) {
        console.error("[row-note] batch error:", err);
        setTiming(res, started);
        return res.status(500).json({ code: 500, msg: "Failed to process batch", retryable: true });
    }
});

module.exports = router;
