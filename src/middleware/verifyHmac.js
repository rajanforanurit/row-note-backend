const crypto = require("crypto");

const HMAC_TIME_WINDOW_MS = 5 * 60 * 1000;

const verifyHmac = (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith("HMAC ")) {
            return res.status(401).json({ code: 401, msg: "Missing or invalid Authorization header" });
        }

        const parts = authHeader.slice(5).split(":");
        if (parts.length < 2) {
            return res.status(401).json({ code: 401, msg: "Malformed Authorization header" });
        }

        const ts = parts[0];
        const signature = parts.slice(1).join(":");
        const requestTime = Number(ts);

        if (isNaN(requestTime) || Math.abs(Date.now() - requestTime) > HMAC_TIME_WINDOW_MS) {
            return res.status(401).json({ code: 401, msg: "Request expired or invalid timestamp" });
        }

        const secret = process.env.HMAC_SECRET;
        if (!secret) {
            return res.status(500).json({ code: 500, msg: "Server HMAC secret not configured" });
        }

        const bodyStr = JSON.stringify(req.body);
        const message = `${ts}:${req.method}:${bodyStr}`;
        const expected = crypto.createHmac("sha256", secret).update(message).digest("hex");

        if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
            return res.status(401).json({ code: 401, msg: "Invalid signature" });
        }

        next();
    } catch {
        return res.status(401).json({ code: 401, msg: "Authorization failed" });
    }
};

module.exports = verifyHmac;
