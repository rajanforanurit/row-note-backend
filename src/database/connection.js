const SQL = require("mssql");

const getRowNoteConfig = () => ({
  server: process.env.ROW_NOTE_DB_SERVER,
  database: process.env.ROW_NOTE_DB_NAME,
  user: process.env.ROW_NOTE_DB_USER,
  password: process.env.ROW_NOTE_DB_PASSWORD,
  options: {
    trustServerCertificate: true,
  }
});

const SQLConnect = {
  insertRowNote: ({ CommentCode, FilterJSON, Comments, ReportName, Username, KPI }) => {
    const query = process.env.ROW_NOTE_INSERT;
    const sqlConfig = getRowNoteConfig();
    return new Promise((resolve, reject) => {
      SQL.connect(sqlConfig)
        .then((pool) => {
          return pool.request()
            .input('CommentCode', SQL.UniqueIdentifier, CommentCode)
            .input('FilterJSON', SQL.NVarChar, FilterJSON)
            .input('Comments', SQL.NVarChar, Comments)
            .input('ReportName', SQL.NVarChar, ReportName)
            .input('UserName', SQL.NVarChar, Username)
            .input('KPI', SQL.NVarChar, KPI)
            .query(query);
        })
        .then((result) => resolve(result))
        .catch((err) => reject(err));
      SQL.on("error", (err) => reject(err));
    });
  },
  deleteRowNote: ({ CommentID }) => {
    const query = process.env.ROW_NOTE_DELETE;
    const sqlConfig = getRowNoteConfig();
    return new Promise((resolve, reject) => {
      SQL.connect(sqlConfig)
        .then((pool) => {
          return pool.request()
            .input('CommentID', SQL.UniqueIdentifier, CommentID)
            .query(query);
        })
        .then((result) => resolve(result))
        .catch((err) => reject(err));
      SQL.on("error", (err) => reject(err));
    });
  },
};

module.exports = SQLConnect;
