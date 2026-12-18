// Central place for every environment variable the backend reads.
// Existing variable names (ROW_NOTE_DB_*, ROW_NOTE_INSERT, ROW_NOTE_DEACTIVATE,
// HMAC_SECRET, PORT) are unchanged so current App Service settings keep working.

const toInt = (value, fallback) => {
    const n = Number.parseInt(value, 10);
    return Number.isFinite(n) ? n : fallback;
};

const toBool = (value, fallback) => {
    if (value === undefined || value === null || value === "") return fallback;
    return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());
};

const env = {
    port: toInt(process.env.PORT, 3001),
    nodeEnv: process.env.NODE_ENV || "production",

    db: {
        server: process.env.ROW_NOTE_DB_SERVER,
        database: process.env.ROW_NOTE_DB_NAME,
        user: process.env.ROW_NOTE_DB_USER,
        password: process.env.ROW_NOTE_DB_PASSWORD,
        port: toInt(process.env.ROW_NOTE_DB_PORT, 1433),
        encrypt: toBool(process.env.ROW_NOTE_DB_ENCRYPT, true),
        trustServerCertificate: toBool(process.env.ROW_NOTE_DB_TRUST_SERVER_CERT, true),
        poolMax: toInt(process.env.DB_POOL_MAX, 10),
        poolMin: toInt(process.env.DB_POOL_MIN, 1),
        poolIdleTimeoutMs: toInt(process.env.DB_POOL_IDLE_TIMEOUT_MS, 300000),
        connectionTimeoutMs: toInt(process.env.DB_CONNECTION_TIMEOUT_MS, 15000),
        requestTimeoutMs: toInt(process.env.DB_REQUEST_TIMEOUT_MS, 15000),
        keepAliveIntervalMs: toInt(process.env.DB_KEEPALIVE_INTERVAL_MS, 240000),
        useAppLock: toBool(process.env.DB_USE_APPLOCK, true),
        appLockTimeoutMs: toInt(process.env.DB_APPLOCK_TIMEOUT_MS, 10000),
    },

    // SQL text stays in configuration exactly as before (no schema assumptions in code).
    queries: {
        insert: process.env.ROW_NOTE_INSERT,
        deactivate: process.env.ROW_NOTE_DEACTIVATE,
    },

    hmacSecret: process.env.HMAC_SECRET,
    hmacWindowMs: toInt(process.env.HMAC_TIME_WINDOW_MS, 5 * 60 * 1000),

    maxCommentLength: toInt(process.env.MAX_COMMENT_LENGTH, 4000),
    maxBatchItems: toInt(process.env.MAX_BATCH_ITEMS, 50),
    batchConcurrency: toInt(process.env.BATCH_CONCURRENCY, 4),
    idempotencyTtlMs: toInt(process.env.IDEMPOTENCY_TTL_MS, 15 * 60 * 1000),
    jsonBodyLimit: process.env.JSON_BODY_LIMIT || "1mb",
    corsOrigins: (process.env.CORS_ORIGINS || "*")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
};

const validateEnv = () => {
    const missing = [];
    if (!env.db.server) missing.push("ROW_NOTE_DB_SERVER");
    if (!env.db.database) missing.push("ROW_NOTE_DB_NAME");
    if (!env.db.user) missing.push("ROW_NOTE_DB_USER");
    if (!env.db.password) missing.push("ROW_NOTE_DB_PASSWORD");
    if (!env.queries.insert) missing.push("ROW_NOTE_INSERT");
    if (!env.queries.deactivate) missing.push("ROW_NOTE_DEACTIVATE");
    if (!env.hmacSecret) missing.push("HMAC_SECRET");
    return missing;
};

module.exports = { env, validateEnv };
