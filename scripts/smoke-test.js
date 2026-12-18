/**
 * End-to-end check against a running backend (local or Azure).
 *
 *   BASE_URL=https://<your-app>.azurewebsites.net HMAC_SECRET=... npm run smoke
 *   npm run smoke -- --read-only      (health check only, writes nothing)
 *
 * The write test uses a dedicated FilterJSON that matches no real report row
 * ({"__rownote_smoke_test__": ...}), saves, re-saves, batch-syncs and finally
 * deletes it, so nothing appears in the report. Your deactivate query will
 * leave inactive history rows for it in tbl_comments, same as a normal delete.
 */
require("dotenv").config();
const crypto = require("crypto");

const BASE_URL = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3001}`).replace(/\/$/, "");
const SECRET = process.env.HMAC_SECRET;
const READ_ONLY = process.argv.includes("--read-only");
const RUNS = Number(process.env.SMOKE_RUNS || 5);

const sign = (body) => {
    const ts = String(Date.now());
    const sig = crypto.createHmac("sha256", SECRET).update(`${ts}:POST:${JSON.stringify(body)}`).digest("hex");
    return `HMAC ${ts}:${sig}`;
};

const timed = async (fn) => {
    const t = Date.now();
    const out = await fn();
    return { ...out, ms: Date.now() - t };
};

const post = (path, body) =>
    timed(async () => {
        const res = await fetch(`${BASE_URL}${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: sign(body) },
            body: JSON.stringify(body),
        });
        return { status: res.status, timing: res.headers.get("server-timing"), json: await res.json().catch(() => null) };
    });

let failures = 0;
const check = (label, ok, detail = "") => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
    if (!ok) failures++;
};

const pct = (arr, p) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

(async () => {
    console.log(`Target: ${BASE_URL}\n`);

    const health = await timed(async () => {
        const res = await fetch(`${BASE_URL}/health`);
        return { status: res.status, json: await res.json().catch(() => null) };
    });
    check("GET /health", health.status === 200 && health.json?.db?.ok, `${health.ms} ms round trip, DB ping ${health.json?.db?.latencyMs ?? "?"} ms`);

    if (READ_ONLY) return finish();
    if (!SECRET) {
        console.error("HMAC_SECRET is not set; cannot run write tests.");
        process.exit(1);
    }

    const FilterJSON = JSON.stringify({ __rownote_smoke_test__: "row-note backend smoke test", at: new Date().toISOString().slice(0, 10) });
    const base = { FilterJSON, ReportName: "SMOKE TEST", Username: "smoke-test", KPI: "{}" };

    const unsigned = await fetch(`${BASE_URL}/api/row-note`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", ...base, Comments: "x" }),
    });
    check("unsigned request is rejected", unsigned.status === 401);

    const totals = [];
    const dbs = [];
    let lastCode;
    for (let i = 1; i <= RUNS; i++) {
        lastCode = crypto.randomUUID();
        const r = await post("/api/row-note", { action: "save", CommentCode: lastCode, ...base, Comments: `smoke save ${i}`, timestamp: new Date().toISOString() });
        const ok = r.status === 200 && r.json?.data?.status === "saved";
        check(`save #${i}`, ok, `${r.ms} ms (${r.timing || "no timing"})`);
        if (ok) {
            totals.push(r.ms);
            dbs.push(r.json.data.dbMs);
        }
    }

    const replay = await post("/api/row-note", { action: "save", CommentCode: lastCode, ...base, Comments: `smoke save ${RUNS}` });
    check("retry with same CommentCode is not written twice", replay.status === 200 && (replay.json?.data?.replayed || replay.json?.data?.duplicate), `${replay.ms} ms`);

    const concurrent = await Promise.all(
        [1, 2, 3].map((n) => post("/api/row-note", { action: "save", CommentCode: crypto.randomUUID(), ...base, Comments: `concurrent ${n}` }))
    );
    check("3 simultaneous saves on the same row all succeed", concurrent.every((r) => r.status === 200), concurrent.map((r) => `${r.ms}ms`).join(", "));

    const t0 = Date.now();
    const batch = await post("/api/row-note/batch", {
        items: [
            { action: "save", CommentCode: crypto.randomUUID(), ...base, Comments: "batch older", timestamp: new Date(t0).toISOString() },
            { action: "save", CommentCode: crypto.randomUUID(), ...base, Comments: "batch newer", timestamp: new Date(t0 + 1).toISOString() },
        ],
    });
    const statuses = batch.json?.data?.results?.map((x) => x.status) || [];
    check("batch sync keeps only the latest per row", batch.status === 200 && statuses[0] === "superseded" && statuses[1] === "saved", `${batch.ms} ms [${statuses.join(", ")}]`);

    const del = await post("/api/row-note", { action: "delete", CommentCode: crypto.randomUUID(), ...base });
    check("delete (clean up smoke-test row)", del.status === 200 && del.json?.data?.status === "deleted", `${del.ms} ms`);

    if (totals.length) {
        console.log(`\nSave latency over ${totals.length} runs (client round trip): median ${pct(totals, 50)} ms, p95 ${pct(totals, 95)} ms`);
        console.log(`Of which SQL Server time: median ${pct(dbs, 50)} ms, p95 ${pct(dbs, 95)} ms`);
    }
    finish();
})().catch((err) => {
    console.error("Smoke test crashed:", err.message);
    process.exit(1);
});

function finish() {
    console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
    process.exit(failures === 0 ? 0 : 1);
}
