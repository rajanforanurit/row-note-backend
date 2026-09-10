const express = require("express");
const SQLConnect = require("../database/connection");
const verifyHmac = require("../middleware/verifyHmac");
const { isEmpty } = require("../utils/utils");
const router = express.Router();

router.post("/", verifyHmac, (req, res) => {
    const { action, CommentCode, FilterJSON, Comments, ReportName = "", Username = "", KPI = "{}" } = req.body;

    if (isEmpty(FilterJSON)) {
        return res.status(400).json({ code: 400, msg: "Bad request: FilterJSON is required" });
    }

    if (action === "save") {
        if (isEmpty(Comments)) {
            return res.status(400).json({ code: 400, msg: "Bad request: Comments is required for save" });
        }

        SQLConnect.deactivateByFilter({ FilterJSON })
            .catch((err) => {
                console.warn("deactivateByFilter warning (no prior active comment or update failed):", err.message);
            })
            .then(() => SQLConnect.insertRowNote({ CommentCode, FilterJSON, Comments, ReportName, Username, KPI }))
            .then(() => res.json({ code: 200, msg: "Comment saved successfully" }))
            .catch((err) => {
                console.error("insertRowNote error:", err);
                res.status(500).json({ code: 500, msg: "Failed to save comment" });
            });
    } else if (action === "delete") {
        SQLConnect.deactivateByFilter({ FilterJSON })
            .then(() => res.json({ code: 200, msg: "Comment deleted successfully" }))
            .catch((err) => {
                console.error("deactivateByFilter error:", err);
                res.status(500).json({ code: 500, msg: "Failed to delete comment" });
            });
    } else {
        return res.status(400).json({ code: 400, msg: "Bad request: action must be 'save' or 'delete'" });
    }
});

module.exports = router;
