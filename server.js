require("dotenv").config();

const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const app = express();
const RowNote = require("./src/api/RowNote");

app.use(helmet());
app.use(bodyParser.json());
app.use(cors());
app.use(morgan("combined"));

app.use("/api/row-note", bodyParser.urlencoded({ extended: true }), RowNote);

app.get("/", (req, res) => {
  res.send(`This is row-note backend.`);
});

app.listen(process.env.PORT || 3001, '0.0.0.0', () => {
  console.log("listening on port 3001");
});
