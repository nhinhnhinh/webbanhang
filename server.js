require("dotenv").config();

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const catalog = require("./products.js");

const ROOT = __dirname;
const PRODUCT_IMAGE_ROOT = path.join(ROOT, "img");
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const ORDER_STATUSES = ["new", "confirmed", "preparing", "shipped", "completed", "cancelled"];
const PRODUCT_CATEGORIES = new Set(["Áo dài", "Phối áo dài"]);
const PRODUCT_SIZES = new Set(["XS", "S", "M", "L", "XL", "XXL"]);
const PRODUCT_IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const STATUS_TRANSITIONS = {
  new: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["shipped", "cancelled"],
  shipped: ["completed"],
  completed: [],
  cancelled: []
};

function requiredSecret(name, minimumLength) {
  const value = process.env[name];
  if (!value || Buffer.byteLength(value) < minimumLength) {
    throw new Error(`${name} must be configured with at least ${minimumLength} bytes.`);
  }
  return value;
}

function readEncryptionKey() {
  const value = process.env.DATA_ENCRYPTION_KEY || "";
  if (!/^[\da-f]{64}$/i.test(value)) {
    throw new Error("DATA_ENCRYPTION_KEY must be a 64-character hexadecimal key.");
  }
  return Buffer.from(value, "hex");
}

const sessionSecret = requiredSecret("SESSION_SECRET", 32);
const encryptionKey = readEncryptionKey();
const configuredDatabasePath = process.env.DATABASE_PATH || path.join(ROOT, "data", "shop.sqlite");
const databasePath = configuredDatabasePath === ":memory:"
  ? configuredDatabasePath
  : path.resolve(ROOT, configuredDatabasePath);
if (databasePath !== ":memory:") {
  fs.mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
}

const db = new Database(databasePath);
db.pragma("foreign_keys = ON");
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'staff')),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    price INTEGER NOT NULL CHECK (price > 0),
    images_json TEXT NOT NULL,
    color TEXT,
    sizes_json TEXT NOT NULL,
    stock_json TEXT NOT NULL DEFAULT '{}',
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    order_number TEXT NOT NULL UNIQUE,
    customer_name_encrypted TEXT NOT NULL,
    customer_phone_encrypted TEXT NOT NULL,
    customer_address_encrypted TEXT NOT NULL,
    subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
    status TEXT NOT NULL CHECK (status IN ('new', 'confirmed', 'preparing', 'shipped', 'completed', 'cancelled')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL,
    product_name TEXT NOT NULL,
    size TEXT NOT NULL,
    color TEXT,
    unit_price INTEGER NOT NULL CHECK (unit_price > 0),
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99)
  );
  CREATE TABLE IF NOT EXISTS order_events (
    id INTEGER PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    from_status TEXT,
    to_status TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
  CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events(order_id, created_at);
`);

if (!db.pragma("table_info(products)").some(column => column.name === "stock_json")) {
  db.exec("ALTER TABLE products ADD COLUMN stock_json TEXT NOT NULL DEFAULT '{}'");
}

function nowIso() {
  return new Date().toISOString();
}

function encryptValue(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString("base64")).join(".");
}

function decryptValue(value) {
  const [iv, tag, encrypted] = value.split(".").map(part => Buffer.from(part, "base64"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

function getPublicProducts() {
  return db.prepare(`
    SELECT id, name, category, price, images_json, color, sizes_json, stock_json
    FROM products WHERE active = 1 ORDER BY rowid
  `).all().map(row => ({
    id: row.id,
    name: row.name,
    category: row.category,
    price: row.price,
    images: JSON.parse(row.images_json),
    color: row.color,
    sizes: JSON.parse(row.sizes_json),
    stock: JSON.parse(row.stock_json)
  }));
}

const seedProduct = db.prepare(`
  INSERT OR IGNORE INTO products (id, name, category, price, images_json, color, sizes_json, active, updated_at)
  VALUES (@id, @name, @category, @price, @images_json, @color, @sizes_json, 1, @updated_at)
`);
const seedProducts = db.transaction(() => {
  for (const product of catalog) {
    seedProduct.run({
      id: product.id,
      name: product.name,
      category: product.category,
      price: product.price,
      images_json: JSON.stringify(product.images),
      color: product.color || null,
      sizes_json: JSON.stringify(product.sizes),
      updated_at: nowIso()
    });
  }
});
seedProducts();

const bootstrapEmail = (process.env.BOOTSTRAP_ADMIN_EMAIL || "").trim().toLowerCase();
const bootstrapPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || "";
const adminCount = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND active = 1").get().count;
if (adminCount === 0) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bootstrapEmail) || bootstrapPassword.length < 12) {
    throw new Error("Set a valid BOOTSTRAP_ADMIN_EMAIL and a BOOTSTRAP_ADMIN_PASSWORD of at least 12 characters.");
  }
  db.prepare(`
    INSERT INTO users (email, password_hash, role, active, created_at)
    VALUES (?, ?, 'admin', 1, ?)
  `).run(bootstrapEmail, bcrypt.hashSync(bootstrapPassword, 12), nowIso());
}

const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy": "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; frame-src https://maps.google.com https://www.google.com; form-action 'self'; img-src 'self' data: https:; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY"
  });
  next();
});
app.use(express.json({ limit: "32kb" }));
app.use((error, req, res, next) => {
  if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
    return res.status(400).json({ error: "Nội dung yêu cầu không phải JSON hợp lệ." });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ error: "Nội dung yêu cầu vượt quá giới hạn cho phép." });
  }
  next(error);
});

function sendFile(file) {
  return (req, res, next) => res.sendFile(path.join(ROOT, file), error => {
    if (error) next(error);
  });
}

app.get("/", sendFile("index.html"));
app.get("/styles.css", sendFile("styles.css"));
app.get("/app.js", sendFile("app.js"));
app.get("/veina-logo.png", sendFile("veina-logo.png"));
app.get("/admin", sendFile("admin.html"));
app.get("/admin.css", sendFile("admin.css"));
app.get("/admin.js", sendFile("admin.js"));
app.get("/img/*", (req, res, next) => {
  const image = resolveLocalProductImage(req.originalUrl.split("?")[0]);
  if (!image) return res.sendStatus(404);
  res.sendFile(image.filePath, { headers: { "Cache-Control": "public, max-age=86400" } }, error => {
    if (error) next(error);
  });
});
app.get("/products.js", (req, res) => {
  const safeJson = JSON.stringify(getPublicProducts()).replace(/</g, "\\u003c");
  res.type("application/javascript").send(`window.PRODUCTS = ${safeJson};`);
});
app.get("/api/healthz", (req, res) => res.json({ ok: true }));

function rateLimit({ windowMs, limit }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.ip;
    const now = Date.now();
    const current = hits.get(key);
    if (!current || now - current.startedAt >= windowMs) {
      hits.set(key, { startedAt: now, count: 1 });
      return next();
    }
    if (current.count >= limit) {
      res.set("Retry-After", String(Math.ceil((windowMs - (now - current.startedAt)) / 1000)));
      return res.status(429).json({ error: "Quá nhiều yêu cầu. Vui lòng thử lại sau." });
    }
    current.count += 1;
    next();
  };
}

function requireSameOrigin(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  const expectedOrigin = process.env.APP_ORIGIN || `${req.protocol}://${req.get("host")}`;
  if (!origin || origin !== expectedOrigin) {
    return res.status(403).json({ error: "Yêu cầu không cùng nguồn với cửa hàng." });
  }
  next();
}

function hashSession(token) {
  return crypto.createHmac("sha256", sessionSecret).update(token).digest("hex");
}

function readSessionToken(req) {
  const cookie = (req.headers.cookie || "").split(";").map(value => value.trim())
    .find(value => value.startsWith("sid="));
  return cookie ? cookie.slice(4) : null;
}

function setSessionCookie(res, token) {
  res.cookie("sid", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS
  });
}

function requireAuth(req, res, next) {
  const token = readSessionToken(req);
  if (!token || !/^[\w-]{40,50}$/.test(token)) {
    return res.status(401).json({ error: "Vui lòng đăng nhập để tiếp tục." });
  }
  const session = db.prepare(`
    SELECT users.id, users.email, users.role, users.active
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(hashSession(token), Date.now());
  if (!session || !session.active) {
    res.clearCookie("sid", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
    return res.status(401).json({ error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." });
  }
  req.user = { id: session.id, email: session.email, role: session.role };
  req.sessionTokenHash = hashSession(token);
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: "Bạn không có quyền thực hiện thao tác này." });
    next();
  };
}

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function apiError(res, status, message) {
  return res.status(status).json({ error: message });
}

function resolveLocalProductImage(value) {
  if (typeof value !== "string" || !value.startsWith("/img/")) return null;
  let segments;
  try {
    segments = value.slice("/img/".length).split("/").map(segment => decodeURIComponent(segment));
  } catch {
    return null;
  }
  if (segments.some(segment =>
    !segment || segment === "." || segment === ".." || /[\\/\0]/.test(segment) || segment.toLowerCase() === "node_modules"
  )) return null;

  const filePath = path.resolve(PRODUCT_IMAGE_ROOT, ...segments);
  const relativePath = path.relative(PRODUCT_IMAGE_ROOT, filePath);
  if (!relativePath || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath) ||
      !PRODUCT_IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) return null;
  try {
    const rootPath = fs.realpathSync(PRODUCT_IMAGE_ROOT);
    const realPath = fs.realpathSync(filePath);
    const realRelativePath = path.relative(rootPath, realPath);
    if (!realRelativePath || realRelativePath.startsWith(`..${path.sep}`) || path.isAbsolute(realRelativePath) ||
        !fs.statSync(realPath).isFile()) return null;
  } catch {
    return null;
  }
  return {
    filePath,
    url: `/img/${segments.map(segment => encodeURIComponent(segment)).join("/")}`
  };
}

function normalizeProductImages(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return null;
  const images = [];
  for (const entry of value) {
    if (typeof entry !== "string" || entry.length > 2048) return null;
    const image = entry.trim();
    if (!image) return null;
    if (image.startsWith("/img/")) {
      const localImage = resolveLocalProductImage(image);
      if (!localImage) return null;
      images.push(localImage.url);
      continue;
    }
    let url;
    try {
      url = new URL(image);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" || url.username || url.password) return null;
    images.push(url.href);
  }
  return new Set(images).size === images.length ? images : null;
}

function normalizeProductStock(value, sizes) {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const stock = {};
  for (const [size, quantity] of Object.entries(value)) {
    if (!sizes.includes(size) || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 100000) return null;
    stock[size] = quantity;
  }
  return stock;
}

function normalizeProductPayload(body, existingImages, existingStock) {
  const name = cleanText(body.name, 160);
  const category = cleanText(body.category, 30);
  const price = body.price;
  const color = cleanText(body.color, 50) || null;
  const inputSizes = Array.isArray(body.sizes)
    ? body.sizes.map(size => typeof size === "string" ? size.trim().toUpperCase() : "")
    : [];
  const sizes = [...new Set(inputSizes)];
  const images = body.images === undefined && existingImages
    ? existingImages
    : normalizeProductImages(body.images);
  const stock = body.stock === undefined && existingStock
    ? Object.fromEntries(Object.entries(existingStock).filter(([size]) => sizes.includes(size)))
    : normalizeProductStock(body.stock, sizes);
  const active = body.active;
  if (name.length < 2 || !PRODUCT_CATEGORIES.has(category) ||
      !Number.isSafeInteger(price) || price < 1000 || price > 100000000 ||
      sizes.length < 1 || sizes.length > 6 || sizes.length !== inputSizes.length ||
      sizes.some(size => !PRODUCT_SIZES.has(size)) || !images || !stock ||
      typeof active !== "boolean") return null;
  return { name, category, price, color, sizes, images, stock, active };
}

function createProductId(name) {
  const slug = name.toLocaleLowerCase("vi")
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48) || "san-pham";
  let id;
  do {
    id = `${slug}-${crypto.randomBytes(5).toString("hex")}`;
  } while (db.prepare("SELECT 1 FROM products WHERE id = ?").get(id));
  return id;
}

app.post("/api/orders", requireSameOrigin, rateLimit({ windowMs: 10 * 60 * 1000, limit: 10 }), (req, res) => {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const name = cleanText(body.name, 100);
  const phone = cleanText(body.phone, 20);
  const address = cleanText(body.address, 300);
  const items = body.items;
  if (name.length < 2 || !/^[0-9+() .-]{8,20}$/.test(phone) || address.length < 5) {
    return apiError(res, 400, "Vui lòng kiểm tra họ tên, số điện thoại và địa chỉ.");
  }
  if (!Array.isArray(items) || items.length < 1 || items.length > 30) {
    return apiError(res, 400, "Giỏ hàng không hợp lệ.");
  }

  const requestedItems = new Map();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        typeof item.productId !== "string" || typeof item.size !== "string" ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) {
      return apiError(res, 400, "Có sản phẩm hoặc số lượng không còn hợp lệ. Vui lòng tải lại giỏ hàng.");
    }
    const key = JSON.stringify([item.productId, item.size]);
    const quantity = (requestedItems.get(key) || 0) + item.quantity;
    if (quantity > 99) {
      return apiError(res, 400, "Số lượng một sản phẩm vượt giới hạn.");
    }
    requestedItems.set(key, quantity);
  }

  const orderId = crypto.randomUUID();
  const orderNumber = `VE-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const createdAt = nowIso();
  const saveOrder = db.transaction(() => {
    const productById = new Map(db.prepare("SELECT * FROM products WHERE active = 1").all()
      .map(product => [product.id, product]));
    const updatedStock = new Map();
    const lines = [];
    let subtotal = 0;
    for (const [key, quantity] of requestedItems) {
      const [productId, size] = JSON.parse(key);
      const product = productById.get(productId);
      const sizes = product ? JSON.parse(product.sizes_json) : [];
      if (!product || !sizes.includes(size)) {
        return { error: "Có sản phẩm hoặc kích cỡ không còn hợp lệ. Vui lòng tải lại giỏ hàng.", status: 400 };
      }

      const stock = updatedStock.has(product.id)
        ? updatedStock.get(product.id)
        : JSON.parse(product.stock_json);
      if (Object.prototype.hasOwnProperty.call(stock, size)) {
        if (quantity > stock[size]) {
          return {
            error: stock[size] === 0
              ? `${product.name} size ${size} đã hết hàng.`
              : `${product.name} size ${size} hiện chỉ còn ${stock[size]} sản phẩm.`,
            status: 409
          };
        }
        stock[size] -= quantity;
        updatedStock.set(product.id, stock);
      }

      const lineTotal = product.price * quantity;
      if (!Number.isSafeInteger(lineTotal) || subtotal + lineTotal > 500000000) {
        return { error: "Tổng giá trị đơn hàng vượt giới hạn.", status: 400 };
      }
      subtotal += lineTotal;
      lines.push({
        productId: product.id,
        name: product.name,
        size,
        color: product.color,
        price: product.price,
        quantity
      });
    }

    for (const [productId, stock] of updatedStock) {
      db.prepare("UPDATE products SET stock_json = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(stock), createdAt, productId);
    }
    db.prepare(`
      INSERT INTO orders (id, order_number, customer_name_encrypted, customer_phone_encrypted,
        customer_address_encrypted, subtotal, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?)
    `).run(orderId, orderNumber, encryptValue(name), encryptValue(phone), encryptValue(address), subtotal, createdAt, createdAt);
    const insertItem = db.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, size, color, unit_price, quantity)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const line of lines) {
      insertItem.run(orderId, line.productId, line.name, line.size, line.color, line.price, line.quantity);
    }
    db.prepare(`
      INSERT INTO order_events (order_id, actor_user_id, from_status, to_status, note, created_at)
      VALUES (?, NULL, NULL, 'new', 'Đơn hàng được tạo từ cửa hàng.', ?)
    `).run(orderId, createdAt);
    return { orderNumber, subtotal };
  });
  const result = saveOrder();
  if (result.error) return apiError(res, result.status, result.error);
  res.status(201).json({ ...result, status: "new" });
});

app.post("/api/admin/login", requireSameOrigin, rateLimit({ windowMs: 15 * 60 * 1000, limit: 8 }), async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const email = cleanText(body.email, 254).toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";
    const user = db.prepare("SELECT id, email, password_hash, role, active FROM users WHERE email = ?").get(email);
    const valid = user && user.active && await bcrypt.compare(password, user.password_hash);
    if (!valid) return apiError(res, 401, "Email hoặc mật khẩu không đúng.");

    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
    const token = crypto.randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
      .run(hashSession(token), user.id, Date.now() + SESSION_TTL_MS, nowIso());
    setSessionCookie(res, token);
    res.json({ user: { id: user.id, email: user.email, role: user.role } });
  } catch (error) {
    next(error);
  }
});

app.use("/api/admin", requireSameOrigin, requireAuth);

app.get("/api/admin/me", (req, res) => {
  res.json({ user: req.user });
});

app.post("/api/admin/logout", (req, res) => {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(req.sessionTokenHash);
  res.clearCookie("sid", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
  res.status(204).end();
});

function getOrderDetails(row) {
  const items = db.prepare(`
    SELECT product_id AS productId, product_name AS name, size, color, unit_price AS price, quantity
    FROM order_items WHERE order_id = ? ORDER BY id
  `).all(row.id);
  const history = db.prepare(`
    SELECT order_events.from_status AS fromStatus, order_events.to_status AS toStatus,
      order_events.note, order_events.created_at AS createdAt, users.email AS actor
    FROM order_events LEFT JOIN users ON users.id = order_events.actor_user_id
    WHERE order_events.order_id = ? ORDER BY order_events.id
  `).all(row.id);
  return {
    id: row.id,
    orderNumber: row.order_number,
    customer: {
      name: decryptValue(row.customer_name_encrypted),
      phone: decryptValue(row.customer_phone_encrypted),
      address: decryptValue(row.customer_address_encrypted)
    },
    items,
    subtotal: row.subtotal,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    history
  };
}

app.get("/api/admin/orders", (req, res) => {
  const status = cleanText(req.query.status, 20);
  const query = cleanText(req.query.q, 100).toLocaleLowerCase("vi");
  if (status && status !== "all" && !ORDER_STATUSES.includes(status)) {
    return apiError(res, 400, "Bộ lọc trạng thái không hợp lệ.");
  }
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 500);
  const rows = status && status !== "all"
    ? db.prepare("SELECT * FROM orders WHERE status = ? ORDER BY created_at DESC LIMIT ?").all(status, limit)
    : db.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT ?").all(limit);
  const orders = rows.map(getOrderDetails).filter(order => !query ||
    `${order.orderNumber} ${order.customer.name} ${order.customer.phone}`.toLocaleLowerCase("vi").includes(query));
  const counts = db.prepare("SELECT status, COUNT(*) AS count FROM orders GROUP BY status").all();
  res.json({ orders, counts: Object.fromEntries(counts.map(row => [row.status, row.count])) });
});

app.get("/api/admin/orders/notifications", (req, res) => {
  const orderNumbers = db.prepare(`
    SELECT order_number AS orderNumber
    FROM orders
    ORDER BY created_at DESC LIMIT 500
  `).all().map(order => order.orderNumber);
  res.json({ orderNumbers });
});

app.patch("/api/admin/orders/:orderNumber/status", (req, res) => {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const nextStatus = cleanText(body.status, 20);
  const note = cleanText(body.note, 500);
  const order = db.prepare("SELECT id, status FROM orders WHERE order_number = ?").get(req.params.orderNumber);
  if (!order) return apiError(res, 404, "Không tìm thấy đơn hàng.");
  if (!ORDER_STATUSES.includes(nextStatus)) return apiError(res, 400, "Trạng thái đơn hàng không hợp lệ.");
  if (!STATUS_TRANSITIONS[order.status].includes(nextStatus)) {
    return apiError(res, 409, "Không thể chuyển đơn hàng sang trạng thái đã chọn.");
  }

  const updatedAt = nowIso();
  const updateOrder = db.transaction(() => {
    if (nextStatus === "cancelled") {
      const items = db.prepare("SELECT product_id, size, quantity FROM order_items WHERE order_id = ?").all(order.id);
      for (const item of items) {
        const product = db.prepare("SELECT stock_json FROM products WHERE id = ?").get(item.product_id);
        if (!product) continue;
        const stock = JSON.parse(product.stock_json);
        if (!Object.prototype.hasOwnProperty.call(stock, item.size)) continue;
        stock[item.size] += item.quantity;
        db.prepare("UPDATE products SET stock_json = ?, updated_at = ? WHERE id = ?")
          .run(JSON.stringify(stock), updatedAt, item.product_id);
      }
    }
    db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(nextStatus, updatedAt, order.id);
    db.prepare(`
      INSERT INTO order_events (order_id, actor_user_id, from_status, to_status, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(order.id, req.user.id, order.status, nextStatus, note, updatedAt);
  });
  updateOrder();
  res.json({ ok: true, status: nextStatus, updatedAt });
});

app.get("/api/admin/products", requireRole("admin"), (req, res) => {
  const products = db.prepare("SELECT * FROM products ORDER BY rowid").all().map(row => ({
    id: row.id,
    name: row.name,
    category: row.category,
    price: row.price,
    color: row.color,
    sizes: JSON.parse(row.sizes_json),
    stock: JSON.parse(row.stock_json),
    images: JSON.parse(row.images_json),
    active: Boolean(row.active),
    updatedAt: row.updated_at
  }));
  res.json({ products });
});

app.post("/api/admin/products", requireRole("admin"), (req, res) => {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const product = normalizeProductPayload(body);
  if (!product) {
    return apiError(res, 400, "Kiểm tra tên, danh mục, giá, ảnh HTTPS hoặc /img/, size, tồn kho và trạng thái sản phẩm.");
  }
  const id = createProductId(product.name);
  const updatedAt = nowIso();
  db.prepare(`
    INSERT INTO products (id, name, category, price, images_json, color, sizes_json, stock_json, active, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, product.name, product.category, product.price, JSON.stringify(product.images),
    product.color, JSON.stringify(product.sizes), JSON.stringify(product.stock), Number(product.active), updatedAt);
  res.status(201).json({ product: { id, ...product, updatedAt } });
});

app.patch("/api/admin/products/:id", requireRole("admin"), (req, res) => {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(req.params.id);
  if (!product) return apiError(res, 404, "Không tìm thấy sản phẩm.");
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const images = JSON.parse(product.images_json);
  const update = normalizeProductPayload(body, images, JSON.parse(product.stock_json));
  if (!update) {
    return apiError(res, 400, "Thông tin sản phẩm không hợp lệ.");
  }
  db.prepare(`
    UPDATE products SET name = ?, category = ?, price = ?, images_json = ?, color = ?, sizes_json = ?, stock_json = ?, active = ?, updated_at = ?
    WHERE id = ?
  `).run(update.name, update.category, update.price, JSON.stringify(update.images), update.color,
    JSON.stringify(update.sizes), JSON.stringify(update.stock), Number(update.active), nowIso(), product.id);
  res.json({ ok: true });
});

app.get("/api/admin/users", requireRole("admin"), (req, res) => {
  const users = db.prepare("SELECT id, email, role, active, created_at AS createdAt FROM users ORDER BY id").all()
    .map(user => ({ ...user, active: Boolean(user.active) }));
  res.json({ users });
});

app.post("/api/admin/users", requireRole("admin"), async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const email = cleanText(body.email, 254).toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";
    const role = body.role;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 100 ||
        !["admin", "staff"].includes(role)) {
      return apiError(res, 400, "Nhập email hợp lệ, mật khẩu từ 12 ký tự và vai trò phù hợp.");
    }
    const result = db.prepare(`
      INSERT INTO users (email, password_hash, role, active, created_at) VALUES (?, ?, ?, 1, ?)
    `).run(email, await bcrypt.hash(password, 12), role, nowIso());
    res.status(201).json({ user: { id: result.lastInsertRowid, email, role, active: true } });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") return apiError(res, 409, "Email này đã có tài khoản.");
    next(error);
  }
});

app.patch("/api/admin/users/:id/active", requireRole("admin"), (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const active = body.active;
  if (!Number.isSafeInteger(id) || typeof active !== "boolean") {
    return apiError(res, 400, "Thông tin tài khoản không hợp lệ.");
  }
  const user = db.prepare("SELECT id, role, active FROM users WHERE id = ?").get(id);
  if (!user) return apiError(res, 404, "Không tìm thấy tài khoản.");
  if (!active && id === req.user.id) return apiError(res, 400, "Không thể tự khóa tài khoản đang đăng nhập.");
  if (!active && user.role === "admin" && db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND active = 1").get().count <= 1) {
    return apiError(res, 409, "Cần giữ lại ít nhất một tài khoản admin đang hoạt động.");
  }
  db.prepare("UPDATE users SET active = ? WHERE id = ?").run(Number(active), id);
  if (!active) db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
  res.json({ ok: true });
});

app.use((req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "Không tìm thấy API." });
  res.status(404).type("text").send("Not found");
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error("Request failed:", error.message);
  res.status(500).json({ error: "Đã xảy ra lỗi máy chủ. Vui lòng thử lại." });
});

if (require.main === module) {
  const port = Number.parseInt(process.env.PORT, 10) || 3000;
  app.listen(port, () => {
    console.log(`VEINA is listening on port ${port}.`);
  });
}

module.exports = { app, db };
