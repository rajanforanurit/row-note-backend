const express = require("express");
const SQLConnect = require("../database/connection");
const verifyHmac = require("../middleware/verifyHmac");
const { isEmpty } = require("../utils/utils");
const router = express.Router();

router.post("/", verifyHmac, (req, res) => {
    const { action, CommentCode, CommentID, FilterJSON, Comments, ReportName = "", Username = "", KPI = "{}" } = req.body;

    if (action === "save") {
        if (isEmpty(FilterJSON) || isEmpty(Comments)) {
            return res.status(400).json({ code: 400, msg: "Bad request: FilterJSON and Comments are required for save" });
        }

        SQLConnect.insertRowNote({ CommentCode, FilterJSON, Comments, ReportName, Username, KPI })
            .then(() => {
                if (!isEmpty(CommentID)) {
                    return SQLConnect.deleteRowNote({ CommentID })
                        .then(() => res.json({ code: 200, msg: "Comment saved and old comment deleted successfully" }))
                        .catch((err) => {
                            console.error("deleteRowNote error:", err);
                            res.status(500).json({ code: 500, msg: "Comment saved but failed to delete old comment" });
                        });
                }
                res.json({ code: 200, msg: "Comment saved successfully" });
            })
            .catch((err) => {
                console.error("insertRowNote error:", err);
                res.status(500).json({ code: 500, msg: "Failed to save comment" });
            });
    } else if (action === "delete") {
        if (isEmpty(CommentID)) {
            return res.status(400).json({ code: 400, msg: "Bad request: CommentID is required" });
        }
        SQLConnect.deleteRowNote({ CommentID })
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
