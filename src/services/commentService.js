const crypto = require("crypto");
const SQLConnect = require("../database/connection");
const { env } = require("../config/env");
const { isEmpty, isGuid, isJsonString, rowKey, KeyedMutex, IdempotencyCache, mapWithConcurrency } = require("../utils/utils");

const rowMutex = new KeyedMutex();
const idempotency = new IdempotencyCache(env.idempotencyTtlMs);

class ValidationError extends Error {
    constructor(msg) {
        super(msg);
        this.status = 400;
    }
}

/**
 * Validates and normalises one comment request. Same field names and defaults
 * as the original route, so the current visual (1.0.0.8) keeps working.
 */
const normalizeItem = (body) => {
    if (!body || typeof body !== "object") throw new ValidationError("Bad request: body must be an object");

    const { action, FilterJSON, Comments } = body;
    let { CommentCode } = body;

    if (action !== "save" && action !== "delete") {
        throw new ValidationError("Bad request: action must be 'save' or 'delete'");
    }
    if (isEmpty(FilterJSON)) throw new ValidationError("Bad request: FilterJSON is required");
    if (!isJsonString(FilterJSON)) throw new ValidationError("Bad request: FilterJSON must be a JSON string");

    if (isEmpty(CommentCode)) {
        CommentCode = crypto.randomUUID();
    } else if (!isGuid(CommentCode)) {
        throw new ValidationError("Bad request: CommentCode must be a GUID");
    }

    let comments = "";
    if (action === "save") {
        if (isEmpty(Comments)) throw new ValidationError("Bad request: Comments is required for save");
        comments = String(Comments).trim();
        if (comments.length > env.maxCommentLength) {
            throw new ValidationError(`Bad request: Comments exceeds ${env.maxCommentLength} characters`);
        }
    }

    const ts = Date.parse(body.timestamp);

    return {
        action,
        CommentCode: CommentCode.toLowerCase(),
        FilterJSON,
        Comments: comments,
        ReportName: body.ReportName == null ? "" : String(body.ReportName),
        Username: body.Username == null ? "" : String(body.Username),
        KPI: isEmpty(body.KPI) ? "{}" : String(body.KPI),
        clientTimestamp: Number.isFinite(ts) ? ts : null,
        rowKey: rowKey(FilterJSON),
    };
};

const classifyError = (err) => {
    if (err instanceof ValidationError) return { status: 400, msg: err.message, retryable: false };
    const text = String(err?.message || "");
    if (text.includes("could not acquire row lock")) {
        return { status: 409, msg: "Another save for this row is in progress, retry", retryable: true };
    }
    if (err?.code === "ETIMEOUT" || err?.code === "ESOCKET" || err?.code === "ECONNCLOSED") {
        return { status: 503, msg: "Database temporarily unavailable, retry", retryable: true };
    }
    return { status: 500, msg: "Failed to process comment", retryable: true };
};

/**
 * Executes one normalised item against SQL Server.
 * Safe to call concurrently: same-row requests are serialised on this instance
 * (KeyedMutex) and across instances (sp_getapplock inside the transaction).
 * Retries with the same CommentCode are answered from the idempotency cache.
 */
const executeItem = (item) =>
    idempotency.once(`${item.action}:${item.CommentCode}`, () =>
        rowMutex.run(item.rowKey, async () => {
            const lockKey = `rownote:${item.rowKey}`;
            if (item.action === "save") {
                let duplicate = false;
                let dbMs;
                try {
                    ({ durationMs: dbMs } = await SQLConnect.saveRowNote({ ...item, RowLockKey: lockKey }));
                } catch (err) {
                    if (!err.isDuplicate) throw err;
                    // CommentCode already stored (an earlier attempt committed): treat as success.
                    duplicate = true;
                    dbMs = 0;
                }
                return {
                    ok: true,
                    status: "saved",
                    duplicate,
                    action: "save",
                    CommentCode: item.CommentCode,
                    rowKey: item.rowKey,
                    Comments: item.Comments,
                    persistedAt: new Date().toISOString(),
                    dbMs,
                };
            }

            const { durationMs: dbMs } = await SQLConnect.deactivateByFilter({ ...item, RowLockKey: lockKey });
            return {
                ok: true,
                status: "deleted",
                action: "delete",
                CommentCode: item.CommentCode,
                rowKey: item.rowKey,
                persistedAt: new Date().toISOString(),
                dbMs,
            };
        })
    );

const processSingle = async (body) => {
    const item = normalizeItem(body);
    return executeItem(item);
};

/**
 * Batch sync for comments the visual could not send earlier (kept in
 * localStorage). Only the latest change per row is written; older changes for
 * the same row are reported as "superseded" so the visual can drop them.
 */
const processBatch = async (items) => {
    const prepared = items.map((raw, index) => {
        try {
            return { index, item: normalizeItem(raw) };
        } catch (err) {
            const c = classifyError(err);
            return {
                index,
                error: { ok: false, status: "failed", code: c.status, msg: c.msg, retryable: c.retryable, CommentCode: raw?.CommentCode ?? null },
            };
        }
    });

    const latestPerRow = new Map();
    for (const p of prepared) {
        if (!p.item) continue;
        const current = latestPerRow.get(p.item.rowKey);
        const newer =
            !current ||
            (p.item.clientTimestamp ?? p.index) >= (current.item.clientTimestamp ?? current.index);
        if (newer) latestPerRow.set(p.item.rowKey, p);
    }

    const results = new Array(items.length);
    for (const p of prepared) {
        if (p.error) {
            results[p.index] = p.error;
        } else if (latestPerRow.get(p.item.rowKey) !== p) {
            results[p.index] = {
                ok: true,
                status: "superseded",
                action: p.item.action,
                CommentCode: p.item.CommentCode,
                rowKey: p.item.rowKey,
            };
        }
    }

    const toRun = [...latestPerRow.values()];
    await mapWithConcurrency(toRun, env.batchConcurrency, async (p) => {
        try {
            results[p.index] = await executeItem(p.item);
        } catch (err) {
            const c = classifyError(err);
            console.error(`[row-note] batch item ${p.item.CommentCode} failed:`, err.message);
            results[p.index] = {
                ok: false,
                status: "failed",
                code: c.status,
                msg: c.msg,
                retryable: c.retryable,
                action: p.item.action,
                CommentCode: p.item.CommentCode,
                rowKey: p.item.rowKey,
            };
        }
    });

    return results;
};

module.exports = {
    ValidationError,
    normalizeItem,
    processSingle,
    processBatch,
    classifyError,
    _internals: { rowMutex, idempotency },
};
