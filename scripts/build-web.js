const fs = require("node:fs");
const path = require("node:path");

const outputDir = "www";
const requiredAssets = [
  "index.html",
  "signals.html",
  "signal-engine.js",
  "oi-funding.js",
  "event-hybrid-engine.js",
  "journal-engine.js"
];

for (const file of requiredAssets) {
  if (!fs.existsSync(file)) {
    throw new Error("Required Android web asset is missing: " + file);
  }
}

fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });

for (const file of requiredAssets) {
  fs.copyFileSync(file, path.join(outputDir, file));
}

console.log("Android web assets prepared:", requiredAssets.join(", "));
console.log("App entry point: www/index.html");
