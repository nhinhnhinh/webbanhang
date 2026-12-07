import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
require("dotenv").config();
const Database = require("better-sqlite3");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = path.join(root, "cloudflare-migration");
const staticDirectory = path.join(root, "public");
const databasePath = process.env.DATABASE_PATH
  ? path.resolve(root, process.env.DATABASE_PATH)
  : path.join(root, "data", "shop.sqlite");
const publicFiles = ["index.html", "styles.css", "app.js", "admin.html", "admin.css", "admin.js", "veina-logo.png"];
const tables = [
  ["users", "id, email, password_hash, role, active, created_at"],
  ["sessions", "token_hash, user_id, expires_at, created_at"],
  ["products", "id, name, category, price, images_json, color, sizes_json, active, updated_at"],
  ["orders", "id, order_number, customer_name_encrypted, customer_phone_encrypted, customer_address_encrypted, subtotal, status, created_at, updated_at"],
  ["order_items", "id, order_id, product_id, product_name, size, color, unit_price, quantity"],
  ["order_events", "id, order_id, actor_user_id, from_status, to_status, note, created_at"]
];

function sqlValue(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  if (typeof value === "bigint") return value.toString();
  return `'${String(value).replace(/'/g, "''")}'`;
}

function insertStatement(table, columns, rows) {
  const columnNames = columns.split(", ");
  const values = rows.map(row =>
    `(${columnNames.map(column => sqlValue(row[column])).join(", ")})`
  ).join(",\n");
  return `INSERT OR REPLACE INTO ${table} (${columns}) VALUES\n${values};\n`;
}

function readTable(database, table, columns) {
  return database.prepare(`SELECT ${columns} FROM ${table}`).all();
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
}

if (!fs.existsSync(databasePath)) {
  throw new Error(`Local database does not exist: ${databasePath}`);
}
if (!/^[\da-f]{64}$/i.test(process.env.DATA_ENCRYPTION_KEY || "")) {
  throw new Error("Set a valid DATA_ENCRYPTION_KEY in the local environment before preparing migration.");
}
if (!process.env.SESSION_SECRET || Buffer.byteLength(process.env.SESSION_SECRET) < 32) {
  throw new Error("Set a valid SESSION_SECRET in the local environment before preparing migration.");
}
if (fs.existsSync(outputDirectory) && fs.readdirSync(outputDirectory).length > 0) {
  throw new Error("cloudflare-migration already contains files; archive or move it before preparing another export.");
}

fs.mkdirSync(outputDirectory, { recursive: true });
fs.mkdirSync(staticDirectory, { recursive: true });
for (const filename of publicFiles) {
  fs.copyFileSync(path.join(root, filename), path.join(staticDirectory, filename));
}

const source = new Database(databasePath, { readonly: true, fileMustExist: true });
const backupPath = path.join(outputDirectory, "local-backup.sqlite");
try {
  await source.backup(backupPath);
} finally {
  source.close();
}

const database = new Database(backupPath, { readonly: true, fileMustExist: true });
try {
  const migration = [];
  for (const [table, columns] of tables) {
    const rows = readTable(database, table, columns);
    if (rows.length) migration.push(insertStatement(table, columns, rows));
  }
  const products = readTable(database, "products", "id, stock_json");
  const inventory = [];
  for (const product of products) {
    const updatedAt = database.prepare("SELECT updated_at FROM products WHERE id = ?").get(product.id).updated_at;
    let stock;
    try {
      stock = JSON.parse(product.stock_json || "{}");
    } catch {
      throw new Error(`Invalid stock data for product ${product.id}.`);
    }
    for (const [size, quantity] of Object.entries(stock)) {
      if (!Number.isSafeInteger(quantity) || quantity < 0) {
        throw new Error(`Invalid stock quantity for product ${product.id}, size ${size}.`);
      }
      inventory.push({
        product_id: product.id,
        size,
        quantity,
        updated_at: updatedAt
      });
    }
  }
  if (inventory.length) migration.push(insertStatement(
    "inventory",
    "product_id, size, quantity, updated_at",
    inventory
  ));
  fs.writeFileSync(path.join(outputDirectory, "data.sql"), migration.join("\n"), { flag: "wx" });
} finally {
  database.close();
}

writeJson(path.join(outputDirectory, "secrets.json"), {
  DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY,
  SESSION_SECRET: process.env.SESSION_SECRET,
  NODE_ENV: "production"
});

console.log(`Prepared static assets and local migration files in ${path.relative(root, outputDirectory)}.`);
console.log("Sensitive export files are excluded from Git. Do not share or commit that directory.");
