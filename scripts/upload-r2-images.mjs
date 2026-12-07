import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imageDirectory = path.join(root, "img");
const bucket = "veina-product-images";
const allowedExtensions = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const contentTypes = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp"
};
const concurrency = 4;

function collectImages(directory, files = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === "node_modules" || entry.isSymbolicLink()) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      collectImages(fullPath, files);
    } else if (entry.isFile() && allowedExtensions.has(path.extname(entry.name).toLowerCase())) {
      files.push(fullPath);
    }
  }
  return files;
}

function upload(filePath) {
  const relativePath = path.relative(imageDirectory, filePath).split(path.sep).join("/");
  const extension = path.extname(relativePath).toLowerCase();
  const key = relativePath;
  const args = [
    "wrangler",
    "r2",
    "object",
    "put",
    `${bucket}/${key}`,
    "--file",
    filePath,
    "--content-type",
    contentTypes[extension]
  ];
  const executable = process.platform === "win32" ? "npx.cmd" : "npx";
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd: root, stdio: "ignore", windowsHide: true });
    child.once("error", reject);
    child.once("exit", code => {
      if (code === 0) resolve();
      else reject(new Error(`R2 upload failed for ${relativePath} (exit code ${code}).`));
    });
  });
}

if (!fs.existsSync(imageDirectory)) throw new Error("The local img directory does not exist.");
const images = collectImages(imageDirectory);
let nextIndex = 0;
let completed = 0;
let firstError = null;
async function worker() {
  while (nextIndex < images.length && !firstError) {
    const file = images[nextIndex++];
    try {
      await upload(file);
      completed += 1;
      if (completed % 50 === 0 || completed === images.length) {
        console.log(`Uploaded ${completed}/${images.length} images.`);
      }
    } catch (error) {
      firstError = error;
    }
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, images.length) }, worker));
if (firstError) throw firstError;
console.log(`Uploaded ${completed} images to R2 bucket ${bucket}.`);
