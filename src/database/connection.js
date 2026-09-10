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
    return SQL.connect(sqlConfig).then((pool) =>
      pool.request()
        .input('CommentCode', SQL.UniqueIdentifier, CommentCode)
        .input('FilterJSON', SQL.NVarChar, FilterJSON)
        .input('Comments', SQL.NVarChar, Comments)
        .input('ReportName', SQL.NVarChar, ReportName)
        .input('UserName', SQL.NVarChar, Username)
        .input('KPI', SQL.NVarChar, KPI)
        .query(query)
    );
  },
  deactivateByFilter: ({ FilterJSON }) => {
    const query = process.env.ROW_NOTE_DEACTIVATE;
    const sqlConfig = getRowNoteConfig();
    return SQL.connect(sqlConfig).then((pool) =>
      pool.request()
        .input('FilterJSON', SQL.NVarChar, FilterJSON)
        .query(query)
    );
  },
};

module.exports = SQLConnect;
