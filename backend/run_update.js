const fs = require("fs");
const backup = fs.readFileSync("services/gemini/geminiPrompts.js.bak", "utf8");
let content = backup;