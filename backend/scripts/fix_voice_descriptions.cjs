const fs = require("fs");
const path = require("path");

const filePath = path.join(__dirname, "../controllers/settingsController.js");

let content = fs.readFileSync(filePath, "utf8");

const original = content;

content = content
  .replace(/description":/g, "description:")
  .replace(/description`:/g, "description:");

if (content === original) {
  console.log("No malformed description properties found.");
} else {
  fs.writeFileSync(filePath, content, "utf8");
  console.log("Successfully corrected malformed description properties.");
}
