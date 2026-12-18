const SQL = require("mssql");
const { env } = require("../config/env");
const { nowMs, sleep } = require("../utils/utils");

// SQL Server / Azure SQL error numbers that are safe to retry once.
const TRANSIENT_SQL_ERRORS = new Set([1205, 4060, 10928, 10929, 40197, 40501, 40613, 49918, 49919, 49920]);
const TRANSIENT_NET_CODES = new Set(["ECONNRESET", "ESOCKET", "ETIMEOUT", "ECONNCLOSED", "ENOTOPEN"]);
const DUPLICATE_KEY_ERRORS = new Set([2601, 2627]);

const getRowNoteConfig = () => ({
    server: env.db.server,
    database: env.db.database,
    user: env.db.user,
    password: env.db.password,
    port: env.db.port,
    connectionTimeout: env.db.connectionTimeoutMs,
    requestTimeout: env.db.requestTimeoutMs,
    pool: {
        max: env.db.poolMax,
        min: env.db.poolMin,
        idleTimeoutMillis: env.db.poolIdleTimeoutMs,
    },
    options: {
        encrypt: env.db.encrypt,
        trustServerCertificate: env.db.trustServerCertificate,
        enableArithAbort: true,
    },
});

// ---------------------------------------------------------------------------
// One long-lived pool for the whole process (created once, reused by every
// request). If the pool breaks, the next call creates a fresh one.
// ---------------------------------------------------------------------------
let poolPromise = null;

const getPool = () => {
    if (!poolPromise) {
        const pool = new SQL.ConnectionPool(getRowNoteConfig());
        pool.on("error", (err) => {
            console.error("[db] pool error, will reconnect on next request:", err.message);
            poolPromise = null;
        });
        poolPromise = pool.connect().catch((err) => {
            poolPromise = null;
            throw err;
        });
    }
    return poolPromise;
};

const isTransient = (err) =>
    !!err && (TRANSIENT_SQL_ERRORS.has(err.number) || TRANSIENT_NET_CODES.has(err.code));

const isDuplicateKey = (err) => {
    if (!err) return false;
    if (DUPLICATE_KEY_ERRORS.has(err.number)) return true;
    // mssql wraps errors from inside a batch in err.originalError / precedingErrors
    const inner = err.originalError?.info?.number ?? err.originalError?.number;
    return DUPLICATE_KEY_ERRORS.has(inner);
};

const withRetry = async (fn, label) => {
    try {
        return await fn();
    } catch (err) {
        if (!isTransient(err)) throw err;
        console.warn(`[db] transient error on ${label} (${err.number || err.code}), retrying once`);
        if (TRANSIENT_NET_CODES.has(err.code)) {
            // broken connection: drop the pool so the retry opens a fresh one
            const broken = poolPromise;
            poolPromise = null;
            broken?.then((p) => p.close()).catch(() => {});
        }
        await sleep(250);
        return fn();
    }
};

const terminate = (statement) => {
    const s = String(statement || "").trim();
    return s.endsWith(";") ? s : `${s};`;
};

const appLockBlock = () =>
    env.db.useAppLock
        ? `
DECLARE @rn_lock INT;
EXEC @rn_lock = sp_getapplock @Resource = @RowLockKey, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = @RowLockTimeoutMs;
IF @rn_lock < 0 BEGIN; THROW 51000, 'row-note: could not acquire row lock', 1; END;`
        : "";

/**
 * Save = deactivate the previous active comment for the row + insert the new
 * one, in ONE round trip and ONE transaction (all-or-nothing). The configured
 * ROW_NOTE_DEACTIVATE / ROW_NOTE_INSERT statements are used unchanged.
 */
const buildSaveBatch = () => `
SET XACT_ABORT ON;
BEGIN TRANSACTION;${appLockBlock()}
${terminate(env.queries.deactivate)}
${terminate(env.queries.insert)}
COMMIT TRANSACTION;`;

const buildDeleteBatch = () => `
SET XACT_ABORT ON;
BEGIN TRANSACTION;${appLockBlock()}
${terminate(env.queries.deactivate)}
COMMIT TRANSACTION;`;

const SQLConnect = {
    getPool,

    /**
     * @returns {Promise<{ durationMs: number }>}
     * Throws on failure. Duplicate key on CommentCode is surfaced as err.isDuplicate = true.
     */
    saveRowNote: async ({ CommentCode, FilterJSON, Comments, ReportName, Username, KPI, RowLockKey }) => {
        const started = nowMs();
        const batch = buildSaveBatch();
        try {
            await withRetry(async () => {
                const pool = await getPool();
                return pool
                    .request()
                    .input("CommentCode", SQL.UniqueIdentifier, CommentCode)
                    .input("FilterJSON", SQL.NVarChar, FilterJSON)
                    .input("Comments", SQL.NVarChar, Comments)
                    .input("ReportName", SQL.NVarChar, ReportName)
                    .input("UserName", SQL.NVarChar, Username)
                    .input("KPI", SQL.NVarChar, KPI)
                    .input("RowLockKey", SQL.NVarChar(255), RowLockKey)
                    .input("RowLockTimeoutMs", SQL.Int, env.db.appLockTimeoutMs)
                    .query(batch);
            }, "save");
        } catch (err) {
            if (isDuplicateKey(err)) err.isDuplicate = true;
            throw err;
        }
        return { durationMs: nowMs() - started };
    },

    deactivateByFilter: async ({ FilterJSON, RowLockKey }) => {
        const started = nowMs();
        const batch = buildDeleteBatch();
        await withRetry(async () => {
            const pool = await getPool();
            return pool
                .request()
                .input("FilterJSON", SQL.NVarChar, FilterJSON)
                .input("RowLockKey", SQL.NVarChar(255), RowLockKey)
                .input("RowLockTimeoutMs", SQL.Int, env.db.appLockTimeoutMs)
                .query(batch);
        }, "delete");
        return { durationMs: nowMs() - started };
    },

    ping: async () => {
        const started = nowMs();
        const pool = await getPool();
        await pool.request().query("SELECT 1 AS ok;");
        return { durationMs: nowMs() - started };
    },

    close: async () => {
        if (!poolPromise) return;
        try {
            const pool = await poolPromise;
            await pool.close();
        } catch {
            /* ignore */
        } finally {
            poolPromise = null;
        }
    },

    // exported for tests
    _internals: { buildSaveBatch, buildDeleteBatch, isTransient, isDuplicateKey },
};

module.exports = SQLConnect;
