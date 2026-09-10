const express = require("express");
const SQLConnect = require("../database/connection");
const verifyHmac = require("../middleware/verifyHmac");
const { isEmpty } = require("../utils/utils");
const router = express.Router();

const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const sanitizeGuid = (value) => {
    if (isEmpty(value)) return null;
    const cleaned = String(value).trim().replace(/^\{|\}$/g, "");
    return GUID_RE.test(cleaned) ? cleaned : null;
};

router.post("/", verifyHmac, (req, res) => {
    const { action, CommentCode, CommentID, FilterJSON, Comments, ReportName = "", Username = "", KPI = "{}" } = req.body;

    if (action === "save") {
        if (isEmpty(FilterJSON) || isEmpty(Comments)) {
            return res.status(400).json({ code: 400, msg: "Bad request: FilterJSON and Comments are required for save" });
        }

        const previousCommentCode = sanitizeGuid(CommentID);
        if (!isEmpty(CommentID) && !previousCommentCode) {
            console.warn("Ignoring non-GUID CommentID on save:", CommentID);
        }

        SQLConnect.insertRowNote({ CommentCode, FilterJSON, Comments, ReportName, Username, KPI })
            .then(() => {
                if (previousCommentCode) {
                    return SQLConnect.deleteRowNote({ CommentID: previousCommentCode })
                        .then(() => res.json({ code: 200, msg: "Comment saved and old comment deactivated successfully" }))
                        .catch((err) => {
                            console.error("deleteRowNote error:", err);
                            res.status(200).json({ code: 200, msg: "Comment saved, but the previous comment could not be deactivated" });
                        });
                }
                res.json({ code: 200, msg: "Comment saved successfully" });
            })
            .catch((err) => {
                console.error("insertRowNote error:", err);
                res.status(500).json({ code: 500, msg: "Failed to save comment" });
            });
    } else if (action === "delete") {
        const targetCommentCode = sanitizeGuid(CommentID);
        if (!targetCommentCode) {
            return res.status(400).json({ code: 400, msg: "Bad request: CommentID must be a valid GUID" });
        }
        SQLConnect.deleteRowNote({ CommentID: targetCommentCode })
            .then(() => res.json({ code: 200, msg: "Comment deleted successfully" }))
            .catch((err) => {
                console.error("deleteRowNote error:", err);
                res.status(500).json({ code: 500, msg: "Failed to delete comment" });
            });
    } else {
        return res.status(400).json({ code: 400, msg: "Bad request: action must be 'save' or 'delete'" });
    }
});

module.exports = router;
