import bcrypt from "bcryptjs";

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

function jsonResponse(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers });
}

function apiError(status, message) {
  return jsonResponse({ error: message }, status);
}

function nowIso() {
  return new Date().toISOString();
}

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

function toHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value) {
  if (!/^[\da-f]{64}$/i.test(value || "")) {
    throw new Error("DATA_ENCRYPTION_KEY must be a 64-character hexadecimal key.");
  }
  return Uint8Array.from(value.match(/.{2}/g), byte => Number.parseInt(byte, 16));
}

async function encryptValue(value, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", fromHex(env.DATA_ENCRYPTION_KEY), "AES-GCM", false, ["encrypt"]);
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value)));
  const ciphertext = encrypted.slice(0, -16);
  const tag = encrypted.slice(-16);
  return [iv, tag, ciphertext].map(toBase64).join(".");
}

async function decryptValue(value, env) {
  const [encodedIv, encodedTag, encodedCiphertext] = value.split(".");
  const iv = fromBase64(encodedIv);
  const tag = fromBase64(encodedTag);
  const ciphertext = fromBase64(encodedCiphertext);
  const combined = new Uint8Array(ciphertext.length + tag.length);
  combined.set(ciphertext);
  combined.set(tag, ciphertext.length);
  const key = await crypto.subtle.importKey("raw", fromHex(env.DATA_ENCRYPTION_KEY), "AES-GCM", false, ["decrypt"]);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, combined);
  return new TextDecoder().decode(decrypted);
}

async function hashSession(token, env) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token));
  return toHex(new Uint8Array(digest));
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function readCookie(request, name) {
  const cookie = (request.headers.get("Cookie") || "").split(";").map(value => value.trim())
    .find(value => value.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : null;
}

function sessionCookie(token, env) {
  return `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

function clearSessionCookie(env) {
  return `sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set(
    "Content-Security-Policy",
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; frame-src https://maps.google.com https://www.google.com; form-action 'self'; img-src 'self' data: https:; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'"
  );
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function validateOrigin(request, env) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return null;
  const origin = request.headers.get("Origin");
  const requestUrl = new URL(request.url);
  const expectedOrigin = env.NODE_ENV === "production" ? env.APP_ORIGIN : requestUrl.origin;
  if (!origin || origin !== expectedOrigin) {
    return apiError(403, "Yêu cầu không cùng nguồn với cửa hàng.");
  }
  return null;
}

async function readJson(request) {
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > 32 * 1024) return { error: apiError(413, "Nội dung yêu cầu vượt quá giới hạn cho phép.") };
  try {
    return { body: await request.json() };
  } catch {
    return { error: apiError(400, "Nội dung yêu cầu không phải JSON hợp lệ.") };
  }
}

function bodyObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

async function consumeRateLimit(request, env, action, limit, windowMs) {
  const key = `${action}:${request.headers.get("CF-Connecting-IP") || "unknown"}`;
  const now = Date.now();
  const row = await env.DB.prepare(`
    INSERT INTO rate_limits (key, window_started_at, request_count)
    VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
      request_count = CASE
        WHEN ? - window_started_at >= ? THEN 1
        ELSE request_count + 1
      END,
      window_started_at = CASE
        WHEN ? - window_started_at >= ? THEN ?
        ELSE window_started_at
      END
    RETURNING request_count, window_started_at
  `).bind(key, now, now, windowMs, now, windowMs, now).first();
  if (row.request_count <= limit) return null;
  const retrySeconds = Math.ceil((windowMs - (now - row.window_started_at)) / 1000);
  return jsonResponse({ error: "Quá nhiều yêu cầu. Vui lòng thử lại sau." }, 429, { "Retry-After": String(retrySeconds) });
}

async function getUser(request, env) {
  const token = readCookie(request, "sid");
  if (!token || !/^[\w-]{40,50}$/.test(token)) return null;
  return env.DB.prepare(`
    SELECT users.id, users.email, users.role
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.active = 1
  `).bind(await hashSession(token, env), Date.now()).first();
}

function requireRole(user, ...roles) {
  return user && roles.includes(user.role) ? null : apiError(user ? 403 : 401,
    user ? "Bạn không có quyền thực hiện thao tác này." : "Vui lòng đăng nhập để tiếp tục.");
}

function orderNumber() {
  const suffix = toHex(crypto.getRandomValues(new Uint8Array(4))).toUpperCase();
  return `VE-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${suffix}`;
}

function createProductId(name) {
  const slug = name.toLocaleLowerCase("vi")
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48) || "san-pham";
  return `${slug}-${toHex(crypto.getRandomValues(new Uint8Array(5)))}`;
}

function normalizeProductImages(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return null;
  const images = [];
  for (const entry of value) {
    if (typeof entry !== "string" || entry.length > 2048) return null;
    const image = entry.trim();
    if (!image) return null;
    if (image.startsWith("/img/")) {
      const key = image.slice(5).split("/").map(segment => {
        try {
          return decodeURIComponent(segment);
        } catch {
          return "";
        }
      });
      if (key.some(segment => !segment || segment === "." || segment === ".." ||
          /[\\/\0]/.test(segment) || segment.toLowerCase() === "node_modules")) return null;
      const extension = key[key.length - 1].match(/\.[^.]+$/)?.[0].toLowerCase();
      if (!PRODUCT_IMAGE_EXTENSIONS.has(extension)) return null;
      images.push(`/img/${key.map(segment => encodeURIComponent(segment)).join("/")}`);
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

function normalizeStock(value, sizes) {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const stock = {};
  for (const [size, quantity] of Object.entries(value)) {
    if (!sizes.includes(size) || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 100000) return null;
    stock[size] = quantity;
  }
  return stock;
}

function normalizeProductPayload(body, existing) {
  const name = cleanText(body.name, 160);
  const category = cleanText(body.category, 30);
  const price = body.price;
  const color = cleanText(body.color, 50) || null;
  const inputSizes = Array.isArray(body.sizes)
    ? body.sizes.map(size => typeof size === "string" ? size.trim().toUpperCase() : "")
    : [];
  const sizes = [...new Set(inputSizes)];
  const images = body.images === undefined && existing ? existing.images : normalizeProductImages(body.images);
  const stock = body.stock === undefined && existing
    ? Object.fromEntries(Object.entries(existing.stock).filter(([size]) => sizes.includes(size)))
    : normalizeStock(body.stock, sizes);
  if (name.length < 2 || !PRODUCT_CATEGORIES.has(category) ||
      !Number.isSafeInteger(price) || price < 1000 || price > 100000000 ||
      sizes.length < 1 || sizes.length > 6 || sizes.length !== inputSizes.length ||
      sizes.some(size => !PRODUCT_SIZES.has(size)) || !images || !stock ||
      typeof body.active !== "boolean") return null;
  return { name, category, price, color, sizes, images, stock, active: body.active };
}

function imageKeyFromUrl(value) {
  if (typeof value !== "string" || !value.startsWith("/img/")) return null;
  try {
    const segments = value.slice(5).split("/").map(decodeURIComponent);
    if (segments.some(segment => !segment || segment === "." || segment === ".." ||
        /[\\/\0]/.test(segment) || segment.toLowerCase() === "node_modules")) return null;
    const extension = segments[segments.length - 1].match(/\.[^.]+$/)?.[0].toLowerCase();
    if (!PRODUCT_IMAGE_EXTENSIONS.has(extension)) return null;
    return segments.join("/");
  } catch {
    return null;
  }
}

async function validateR2Images(images, env) {
  for (const image of images) {
    const key = imageKeyFromUrl(image);
    if (key && !(await env.PRODUCT_IMAGES.head(key))) return false;
  }
  return true;
}

async function productsFromRows(rows, env, includeInactive = false) {
  const products = rows.map(row => ({
    id: row.id,
    name: row.name,
    category: row.category,
    price: row.price,
    color: row.color,
    sizes: JSON.parse(row.sizes_json),
    images: JSON.parse(row.images_json),
    active: Boolean(row.active),
    updatedAt: row.updated_at,
    stock: {}
  }));
  if (!products.length) return products;
  const inventory = await env.DB.prepare(`
    SELECT product_id, size, quantity FROM inventory
    WHERE product_id IN (${products.map(() => "?").join(",")})
  `).bind(...products.map(product => product.id)).all();
  const byId = new Map(products.map(product => [product.id, product]));
  for (const row of inventory.results) byId.get(row.product_id).stock[row.size] = row.quantity;
  return includeInactive ? products : products.filter(product => product.active);
}

async function getPublicProducts(env) {
  const rows = await env.DB.prepare("SELECT * FROM products WHERE active = 1 ORDER BY rowid").all();
  return productsFromRows(rows.results, env);
}

async function saveOrder(request, env) {
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const body = bodyObject(parsed.body);
  const name = cleanText(body.name, 100);
  const phone = cleanText(body.phone, 20);
  const address = cleanText(body.address, 300);
  const items = body.items;
  if (name.length < 2 || !/^[0-9+() .-]{8,20}$/.test(phone) || address.length < 5) {
    return apiError(400, "Vui lòng kiểm tra họ tên, số điện thoại và địa chỉ.");
  }
  if (!Array.isArray(items) || items.length < 1 || items.length > 30) return apiError(400, "Giỏ hàng không hợp lệ.");
  const requested = new Map();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        typeof item.productId !== "string" || typeof item.size !== "string" ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) {
      return apiError(400, "Có sản phẩm hoặc số lượng không còn hợp lệ. Vui lòng tải lại giỏ hàng.");
    }
    const key = JSON.stringify([item.productId, item.size]);
    const quantity = (requested.get(key) || 0) + item.quantity;
    if (quantity > 99) return apiError(400, "Số lượng một sản phẩm vượt giới hạn.");
    requested.set(key, quantity);
  }

  const productIds = [...new Set([...requested.keys()].map(key => JSON.parse(key)[0]))];
  const productRows = await env.DB.prepare(`
    SELECT * FROM products WHERE active = 1 AND id IN (${productIds.map(() => "?").join(",")})
  `).bind(...productIds).all();
  const productById = new Map(productRows.results.map(product => [product.id, product]));
  const inventoryRows = await env.DB.prepare(`
    SELECT product_id, size, quantity FROM inventory
    WHERE product_id IN (${productIds.map(() => "?").join(",")})
  `).bind(...productIds).all();
  const stockByProduct = new Map();
  for (const row of inventoryRows.results) {
    if (!stockByProduct.has(row.product_id)) stockByProduct.set(row.product_id, new Map());
    stockByProduct.get(row.product_id).set(row.size, row.quantity);
  }

  const lines = [];
  const statements = [];
  let subtotal = 0;
  const createdAt = nowIso();
  for (const [key, quantity] of requested) {
    const [productId, size] = JSON.parse(key);
    const product = productById.get(productId);
    if (!product || !JSON.parse(product.sizes_json).includes(size)) {
      return apiError(400, "Có sản phẩm hoặc kích cỡ không còn hợp lệ. Vui lòng tải lại giỏ hàng.");
    }
    const stock = stockByProduct.get(product.id);
    if (stock && stock.has(size)) {
      const available = stock.get(size);
      if (quantity > available) {
        return apiError(409, available === 0
          ? `${product.name} size ${size} đã hết hàng.`
          : `${product.name} size ${size} hiện chỉ còn ${available} sản phẩm.`);
      }
      statements.push(env.DB.prepare(`
        UPDATE inventory SET quantity = quantity - ?, updated_at = ?
        WHERE product_id = ? AND size = ?
      `).bind(quantity, createdAt, product.id, size));
    }
    const lineTotal = product.price * quantity;
    if (!Number.isSafeInteger(lineTotal) || subtotal + lineTotal > 500000000) {
      return apiError(400, "Tổng giá trị đơn hàng vượt giới hạn.");
    }
    subtotal += lineTotal;
    lines.push({ product, size, quantity });
  }

  const orderId = crypto.randomUUID();
  const orderNo = orderNumber();
  statements.push(env.DB.prepare(`
    INSERT INTO orders (id, order_number, customer_name_encrypted, customer_phone_encrypted,
      customer_address_encrypted, subtotal, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?)
  `).bind(orderId, orderNo, await encryptValue(name, env), await encryptValue(phone, env),
    await encryptValue(address, env), subtotal, createdAt, createdAt));
  for (const line of lines) {
    statements.push(env.DB.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, size, color, unit_price, quantity)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(orderId, line.product.id, line.product.name, line.size, line.product.color, line.product.price, line.quantity));
  }
  statements.push(env.DB.prepare(`
    INSERT INTO order_events (order_id, actor_user_id, from_status, to_status, note, created_at)
    VALUES (?, NULL, NULL, 'new', 'Đơn hàng được tạo từ cửa hàng.', ?)
  `).bind(orderId, createdAt));
  try {
    await env.DB.batch(statements);
  } catch (error) {
    if (/CHECK constraint failed: quantity >= 0/i.test(error.message)) {
      return apiError(409, "Tồn kho vừa thay đổi. Vui lòng tải lại giỏ hàng và thử lại.");
    }
    throw error;
  }
  return jsonResponse({ orderNumber: orderNo, status: "new", subtotal }, 201);
}

async function getOrderDetails(row, env) {
  const [items, history, name, phone, address] = await Promise.all([
    env.DB.prepare(`
      SELECT product_id AS productId, product_name AS name, size, color, unit_price AS price, quantity
      FROM order_items WHERE order_id = ? ORDER BY id
    `).bind(row.id).all(),
    env.DB.prepare(`
      SELECT order_events.from_status AS fromStatus, order_events.to_status AS toStatus,
        order_events.note, order_events.created_at AS createdAt, users.email AS actor
      FROM order_events LEFT JOIN users ON users.id = order_events.actor_user_id
      WHERE order_events.order_id = ? ORDER BY order_events.id
    `).bind(row.id).all(),
    decryptValue(row.customer_name_encrypted, env),
    decryptValue(row.customer_phone_encrypted, env),
    decryptValue(row.customer_address_encrypted, env)
  ]);
  return {
    id: row.id,
    orderNumber: row.order_number,
    customer: { name, phone, address },
    items: items.results,
    subtotal: row.subtotal,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    history: history.results
  };
}

async function listOrders(url, env) {
  const status = cleanText(url.searchParams.get("status"), 20);
  const query = cleanText(url.searchParams.get("q"), 100).toLocaleLowerCase("vi");
  if (status && status !== "all" && !ORDER_STATUSES.includes(status)) return apiError(400, "Bộ lọc trạng thái không hợp lệ.");
  const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit"), 10) || 100, 1), 500);
  const rows = status && status !== "all"
    ? await env.DB.prepare("SELECT * FROM orders WHERE status = ? ORDER BY created_at DESC LIMIT ?").bind(status, limit).all()
    : await env.DB.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT ?").bind(limit).all();
  const counts = await env.DB.prepare("SELECT status, COUNT(*) AS count FROM orders GROUP BY status").all();
  const orders = await Promise.all(rows.results.map(row => getOrderDetails(row, env)));
  const filtered = orders.filter(order => !query ||
    `${order.orderNumber} ${order.customer.name} ${order.customer.phone}`.toLocaleLowerCase("vi").includes(query));
  return jsonResponse({ orders: filtered, counts: Object.fromEntries(counts.results.map(row => [row.status, row.count])) });
}

async function updateOrderStatus(request, orderNumberValue, user, env) {
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const body = bodyObject(parsed.body);
  const nextStatus = cleanText(body.status, 20);
  const note = cleanText(body.note, 500);
  const order = await env.DB.prepare("SELECT id, status FROM orders WHERE order_number = ?").bind(orderNumberValue).first();
  if (!order) return apiError(404, "Không tìm thấy đơn hàng.");
  if (!ORDER_STATUSES.includes(nextStatus)) return apiError(400, "Trạng thái đơn hàng không hợp lệ.");
  if (!STATUS_TRANSITIONS[order.status].includes(nextStatus)) return apiError(409, "Không thể chuyển đơn hàng sang trạng thái đã chọn.");

  const updatedAt = nowIso();
  const statements = [];
  if (nextStatus === "cancelled") {
    const items = await env.DB.prepare("SELECT product_id, size, quantity FROM order_items WHERE order_id = ?").bind(order.id).all();
    for (const item of items.results) {
      statements.push(env.DB.prepare(`
        INSERT INTO inventory (product_id, size, quantity, updated_at)
        SELECT ?, ?, ?, ? WHERE EXISTS (
          SELECT 1 FROM inventory WHERE product_id = ? AND size = ?
        )
        ON CONFLICT(product_id, size) DO UPDATE SET
          quantity = inventory.quantity + excluded.quantity,
          updated_at = excluded.updated_at
      `).bind(item.product_id, item.size, item.quantity, updatedAt, item.product_id, item.size));
    }
  }
  statements.push(env.DB.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ? AND status = ?")
    .bind(nextStatus, updatedAt, order.id, order.status));
  statements.push(env.DB.prepare(`
    INSERT INTO order_events (order_id, actor_user_id, from_status, to_status, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(order.id, user.id, order.status, nextStatus, note, updatedAt));
  await env.DB.batch(statements);
  return jsonResponse({ ok: true, status: nextStatus, updatedAt });
}

async function adminProducts(env) {
  const rows = await env.DB.prepare("SELECT * FROM products ORDER BY rowid").all();
  return productsFromRows(rows.results, env, true);
}

async function createProduct(request, env) {
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const product = normalizeProductPayload(bodyObject(parsed.body));
  if (!product) return apiError(400, "Kiểm tra tên, danh mục, giá, ảnh HTTPS hoặc /img/, size, tồn kho và trạng thái sản phẩm.");
  if (!(await validateR2Images(product.images, env))) return apiError(400, "Không tìm thấy một hoặc nhiều ảnh trong R2.");
  const id = createProductId(product.name);
  const updatedAt = nowIso();
  const statements = [env.DB.prepare(`
    INSERT INTO products (id, name, category, price, images_json, color, sizes_json, active, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(id, product.name, product.category, product.price, JSON.stringify(product.images),
    product.color, JSON.stringify(product.sizes), Number(product.active), updatedAt)];
  for (const [size, quantity] of Object.entries(product.stock)) {
    statements.push(env.DB.prepare("INSERT INTO inventory (product_id, size, quantity, updated_at) VALUES (?, ?, ?, ?)")
      .bind(id, size, quantity, updatedAt));
  }
  await env.DB.batch(statements);
  return jsonResponse({ product: { id, ...product, updatedAt } }, 201);
}

async function editProduct(request, id, env) {
  const row = await env.DB.prepare("SELECT * FROM products WHERE id = ?").bind(id).first();
  if (!row) return apiError(404, "Không tìm thấy sản phẩm.");
  const inventory = await env.DB.prepare("SELECT size, quantity FROM inventory WHERE product_id = ?").bind(id).all();
  const existing = {
    images: JSON.parse(row.images_json),
    stock: Object.fromEntries(inventory.results.map(item => [item.size, item.quantity]))
  };
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const product = normalizeProductPayload(bodyObject(parsed.body), existing);
  if (!product) return apiError(400, "Thông tin sản phẩm không hợp lệ.");
  if (!(await validateR2Images(product.images, env))) return apiError(400, "Không tìm thấy một hoặc nhiều ảnh trong R2.");
  const updatedAt = nowIso();
  const statements = [
    env.DB.prepare(`
      UPDATE products SET name = ?, category = ?, price = ?, images_json = ?, color = ?, sizes_json = ?, active = ?, updated_at = ?
      WHERE id = ?
    `).bind(product.name, product.category, product.price, JSON.stringify(product.images), product.color,
      JSON.stringify(product.sizes), Number(product.active), updatedAt, id),
    env.DB.prepare("DELETE FROM inventory WHERE product_id = ?").bind(id)
  ];
  for (const [size, quantity] of Object.entries(product.stock)) {
    statements.push(env.DB.prepare("INSERT INTO inventory (product_id, size, quantity, updated_at) VALUES (?, ?, ?, ?)")
      .bind(id, size, quantity, updatedAt));
  }
  await env.DB.batch(statements);
  return jsonResponse({ ok: true });
}

async function listUsers(env) {
  const result = await env.DB.prepare(`
    SELECT id, email, role, active, created_at AS createdAt FROM users ORDER BY id
  `).all();
  return jsonResponse({ users: result.results.map(user => ({ ...user, active: Boolean(user.active) })) });
}

async function createUser(request, env) {
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const body = bodyObject(parsed.body);
  const email = cleanText(body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  const role = body.role;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 ||
      password.length > 100 || !["admin", "staff"].includes(role)) {
    return apiError(400, "Nhập email hợp lệ, mật khẩu từ 12 ký tự và vai trò phù hợp.");
  }
  try {
    const createdAt = nowIso();
    const result = await env.DB.prepare(`
      INSERT INTO users (email, password_hash, role, active, created_at) VALUES (?, ?, ?, 1, ?)
    `).bind(email, await bcrypt.hash(password, 12), role, createdAt).run();
    return jsonResponse({ user: { id: result.meta.last_row_id, email, role, active: true } }, 201);
  } catch (error) {
    if (/UNIQUE constraint failed: users\.email/i.test(error.message)) return apiError(409, "Email này đã có tài khoản.");
    throw error;
  }
}

async function updateUserActive(request, idValue, currentUser, env) {
  const id = Number.parseInt(idValue, 10);
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const active = bodyObject(parsed.body).active;
  if (!Number.isSafeInteger(id) || typeof active !== "boolean") return apiError(400, "Thông tin tài khoản không hợp lệ.");
  const user = await env.DB.prepare("SELECT id, role, active FROM users WHERE id = ?").bind(id).first();
  if (!user) return apiError(404, "Không tìm thấy tài khoản.");
  if (!active && id === currentUser.id) return apiError(400, "Không thể tự khóa tài khoản đang đăng nhập.");
  if (!active && user.role === "admin") {
    const admins = await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND active = 1").first();
    if (admins.count <= 1) return apiError(409, "Cần giữ lại ít nhất một tài khoản admin đang hoạt động.");
  }
  const statements = [env.DB.prepare("UPDATE users SET active = ? WHERE id = ?").bind(Number(active), id)];
  if (!active) statements.push(env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id));
  await env.DB.batch(statements);
  return jsonResponse({ ok: true });
}

async function bootstrap(request, env) {
  if (!env.BOOTSTRAP_TOKEN || request.headers.get("Authorization") !== `Bearer ${env.BOOTSTRAP_TOKEN}`) {
    return apiError(404, "Không tìm thấy API.");
  }
  const adminCount = await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND active = 1").first();
  if (adminCount.count > 0) return apiError(409, "Admin đã được cấu hình.");
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const body = bodyObject(parsed.body);
  const email = cleanText(body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 100) {
    return apiError(400, "Nhập email hợp lệ và mật khẩu từ 12 đến 100 ký tự.");
  }
  const createdAt = nowIso();
  try {
    await env.DB.prepare(`
      INSERT INTO users (email, password_hash, role, active, created_at) VALUES (?, ?, 'admin', 1, ?)
    `).bind(email, await bcrypt.hash(password, 12), createdAt).run();
  } catch (error) {
    if (/UNIQUE constraint failed: users\.email/i.test(error.message)) return apiError(409, "Email này đã có tài khoản.");
    throw error;
  }
  return jsonResponse({ ok: true }, 201);
}

async function serveR2Image(pathname, env) {
  const key = imageKeyFromUrl(pathname);
  if (!key) return new Response("Not found", { status: 404 });
  const object = await env.PRODUCT_IMAGES.get(key);
  if (!object) return new Response("Not found", { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Cache-Control", "public, max-age=86400");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(object.body, { headers });
}

async function routeRequest(request, env, context) {
  const url = new URL(request.url);
  if (url.pathname === "/" || url.pathname === "") {
    return env.ASSETS.fetch(new Request(new URL("/index.html", url), request));
  }
  if (url.pathname === "/admin" || url.pathname === "/admin/") {
    return env.ASSETS.fetch(new Request(new URL("/admin.html", url), request));
  }

  if (url.pathname.startsWith("/img/")) {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    return serveR2Image(url.pathname, env);
  }
  if (request.method === "GET" && url.pathname === "/api/healthz") return jsonResponse({ ok: true });

  if (url.pathname === "/products.js" && request.method === "GET") {
    const products = await getPublicProducts(env);
    const safeJson = JSON.stringify(products).replace(/</g, "\\u003c");
    return new Response(`window.PRODUCTS = ${safeJson};`, {
      headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" }
    });
  }

  if (url.pathname === "/api/orders" && request.method === "POST") {
    const originError = validateOrigin(request, env);
    if (originError) return originError;
    const limitError = await consumeRateLimit(request, env, "orders", 10, 10 * 60 * 1000);
    if (limitError) return limitError;
    return saveOrder(request, env);
  }

  if (url.pathname === "/api/admin/bootstrap" && request.method === "POST") {
    return bootstrap(request, env);
  }
  if (url.pathname === "/api/admin/login" && request.method === "POST") {
    const originError = validateOrigin(request, env);
    if (originError) return originError;
    const limitError = await consumeRateLimit(request, env, "login", 8, 15 * 60 * 1000);
    if (limitError) return limitError;
    const parsed = await readJson(request);
    if (parsed.error) return parsed.error;
    const body = bodyObject(parsed.body);
    const email = cleanText(body.email, 254).toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";
    const user = await env.DB.prepare("SELECT id, email, password_hash, role, active FROM users WHERE email = ?").bind(email).first();
    const valid = user && user.active && await bcrypt.compare(password, user.password_hash);
    if (!valid) return apiError(401, "Email hoặc mật khẩu không đúng.");
    const token = randomToken();
    const createdAt = nowIso();
    const statements = [
      env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(Date.now()),
      env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
        .bind(await hashSession(token, env), user.id, Date.now() + SESSION_TTL_MS, createdAt)
    ];
    await env.DB.batch(statements);
    return jsonResponse({ user: { id: user.id, email: user.email, role: user.role } }, 200, {
      "Set-Cookie": sessionCookie(token, env)
    });
  }

  if (url.pathname.startsWith("/api/admin/")) {
    const originError = validateOrigin(request, env);
    if (originError) return originError;
    const user = await getUser(request, env);
    if (!user) return apiError(401, "Vui lòng đăng nhập để tiếp tục.");
    if (url.pathname === "/api/admin/me" && request.method === "GET") {
      return jsonResponse({ user });
    }
    if (url.pathname === "/api/admin/logout" && request.method === "POST") {
      const token = readCookie(request, "sid");
      if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hashSession(token, env)).run();
      return new Response(null, { status: 204, headers: { "Set-Cookie": clearSessionCookie(env) } });
    }
    if (url.pathname === "/api/admin/orders" && request.method === "GET") {
      return listOrders(url, env);
    }
    if (url.pathname === "/api/admin/orders/notifications" && request.method === "GET") {
      const rows = await env.DB.prepare("SELECT order_number AS orderNumber FROM orders ORDER BY created_at DESC LIMIT 500").all();
      return jsonResponse({ orderNumbers: rows.results.map(row => row.orderNumber) });
    }
    const statusMatch = url.pathname.match(/^\/api\/admin\/orders\/([^/]+)\/status$/);
    if (statusMatch && request.method === "PATCH") {
      return updateOrderStatus(request, decodeURIComponent(statusMatch[1]), user, env);
    }
    if (url.pathname === "/api/admin/products" && request.method === "GET") {
      const roleError = requireRole(user, "admin");
      if (roleError) return roleError;
      return jsonResponse({ products: await adminProducts(env) });
    }
    if (url.pathname === "/api/admin/products" && request.method === "POST") {
      const roleError = requireRole(user, "admin");
      if (roleError) return roleError;
      return createProduct(request, env);
    }
    const productMatch = url.pathname.match(/^\/api\/admin\/products\/([^/]+)$/);
    if (productMatch && request.method === "PATCH") {
      const roleError = requireRole(user, "admin");
      if (roleError) return roleError;
      return editProduct(request, decodeURIComponent(productMatch[1]), env);
    }
    if (url.pathname === "/api/admin/users" && request.method === "GET") {
      const roleError = requireRole(user, "admin");
      if (roleError) return roleError;
      return listUsers(env);
    }
    if (url.pathname === "/api/admin/users" && request.method === "POST") {
      const roleError = requireRole(user, "admin");
      if (roleError) return roleError;
      return createUser(request, env);
    }
    const userMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/active$/);
    if (userMatch && request.method === "PATCH") {
      const roleError = requireRole(user, "admin");
      if (roleError) return roleError;
      return updateUserActive(request, userMatch[1], user, env);
    }
    return apiError(404, "Không tìm thấy API.");
  }

  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env, context) {
    try {
      return withSecurityHeaders(await routeRequest(request, env, context));
    } catch (error) {
      console.error("Worker request failed:", error.message);
      return withSecurityHeaders(apiError(500, "Đã xảy ra lỗi máy chủ. Vui lòng thử lại."));
    }
  }
};
