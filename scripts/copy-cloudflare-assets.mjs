import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = path.join(root, "public");
const files = ["index.html", "styles.css", "app.js", "admin.html", "admin.css", "admin.js", "veina-logo.png"];

fs.mkdirSync(outputDirectory, { recursive: true });
for (const filename of files) {
  fs.copyFileSync(path.join(root, filename), path.join(outputDirectory, filename));
}
console.log(`Prepared ${files.length} public assets.`);
