const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");

process.env.DATABASE_PATH = ":memory:";
process.env.APP_ORIGIN = "http://localhost:3000";
process.env.BOOTSTRAP_ADMIN_EMAIL = "owner@lua.test";
process.env.BOOTSTRAP_ADMIN_PASSWORD = "test-owner-password-strong";
process.env.SESSION_SECRET = "test-session-secret-with-more-than-32-bytes";
process.env.DATA_ENCRYPTION_KEY = "ab".repeat(32);
process.env.NODE_ENV = "test";

const { app, db } = require("./server");
const catalog = require("./products.js");

let server;
let baseUrl;
let adminCookie;

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  db.close();
});

async function request(path, { method = "GET", data, cookie, origin = process.env.APP_ORIGIN } = {}) {
  const headers = {};
  if (!["GET", "HEAD"].includes(method)) headers.Origin = origin;
  if (data !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  const body = response.status === 204 ? null : await response.json();
  return { response, body };
}

test("validates requests, persists orders with server prices, and enforces admin roles", async () => {
  const malformed = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: {
      Origin: process.env.APP_ORIGIN,
      "Content-Type": "application/json"
    },
    body: "{"
  });
  assert.equal(malformed.status, 400);

  const logo = await fetch(`${baseUrl}/veina-logo.png`);
  assert.equal(logo.status, 200);
  assert.match(logo.headers.get("content-type"), /image\/png/);

  const storefront = await fetch(`${baseUrl}/`);
  const storefrontHtml = await storefront.text();
  assert.match(storefront.headers.get("content-security-policy"), /frame-src https:\/\/maps\.google\.com https:\/\/www\.google\.com/);
  assert.match(storefrontHtml, /id="contact"/);
  assert.match(storefrontHtml, /maps\.google\.com\/maps\?/);

  const product = catalog[0];
  const created = await request("/api/orders", {
    method: "POST",
    data: {
      name: "Nguyen Thi An",
      phone: "0912345678",
      address: "12 Duong Hoa, Ha Noi",
      items: [{ productId: product.id, size: product.sizes[0], quantity: 2, price: 1 }]
    }
  });
  assert.equal(created.response.status, 201);
  assert.match(created.body.orderNumber, /^VE-/);
  assert.equal(created.body.subtotal, product.price * 2);

  const deniedOrigin = await request("/api/admin/login", {
    method: "POST",
    origin: "https://example.invalid",
    data: { email: "owner@lua.test", password: "test-owner-password-strong" }
  });
  assert.equal(deniedOrigin.response.status, 403);

  const login = await request("/api/admin/login", {
    method: "POST",
    data: { email: "owner@lua.test", password: "test-owner-password-strong" }
  });
  assert.equal(login.response.status, 200);
  adminCookie = login.response.headers.get("set-cookie").split(";")[0];

  const localImage = "/img/2222/1783396975822_54215878768939431_8096613075292405051_d29d3a880d7813c03eca9d15745fd48a.jpg";
  const newProductResult = await request("/api/admin/products", {
    method: "POST",
    cookie: adminCookie,
    data: {
      name: "ÁO DÀI THỬ NGHIỆM",
      category: "Áo dài",
      price: 1250000,
      images: [localImage],
      color: "Đỏ",
      sizes: ["S", "M", "L"],
      stock: { S: 2, M: 0 },
      active: true
    }
  });
  assert.equal(newProductResult.response.status, 201);
  const newProduct = newProductResult.body.product;
  assert.match(newProduct.id, /^ao-dai-thu-nghiem-[\da-f]{10}$/);
  assert.deepEqual(newProduct.images, [localImage]);

  const publicProductsResponse = await fetch(`${baseUrl}/products.js`);
  const publicProductsScript = await publicProductsResponse.text();
  const publicProducts = JSON.parse(publicProductsScript.replace(/^window\.PRODUCTS = /, "").replace(/;$/, ""));
  assert.ok(publicProducts.some(item => item.id === newProduct.id && item.price === 1250000));
  assert.deepEqual(publicProducts.find(item => item.id === product.id).stock, {});
  assert.deepEqual(publicProducts.find(item => item.id === newProduct.id).stock, { S: 2, M: 0 });
  const servedProductImage = await fetch(`${baseUrl}${localImage}`);
  assert.equal(servedProductImage.status, 200);
  assert.match(servedProductImage.headers.get("content-type"), /image\/jpeg/);

  const invalidStockProduct = await request("/api/admin/products", {
    method: "POST",
    cookie: adminCookie,
    data: {
      name: "Sản phẩm tồn kho sai",
      category: "Áo dài",
      price: 1250000,
      images: [localImage],
      sizes: ["S"],
      stock: { M: 1 },
      active: true
    }
  });
  assert.equal(invalidStockProduct.response.status, 400);

  const invalidImageProduct = await request("/api/admin/products", {
    method: "POST",
    cookie: adminCookie,
    data: {
      name: "Sản phẩm lỗi",
      category: "Áo dài",
      price: 1250000,
      images: ["http://example.com/image.jpg"],
      sizes: ["S"],
      active: true
    }
  });
  assert.equal(invalidImageProduct.response.status, 400);

  const atomicOutOfStockOrder = await request("/api/orders", {
    method: "POST",
    data: {
      name: "Nguyen Thi Binh",
      phone: "0987654321",
      address: "20 Pho Hue, Ha Noi",
      items: [
        { productId: newProduct.id, size: "S", quantity: 1 },
        { productId: newProduct.id, size: "M", quantity: 1 }
      ]
    }
  });
  assert.equal(atomicOutOfStockOrder.response.status, 409);
  const unchangedAfterRejectedOrder = await fetch(`${baseUrl}/products.js`);
  const unchangedScript = await unchangedAfterRejectedOrder.text();
  const unchangedProducts = JSON.parse(unchangedScript.replace(/^window\.PRODUCTS = /, "").replace(/;$/, ""));
  assert.deepEqual(unchangedProducts.find(item => item.id === newProduct.id).stock, { S: 2, M: 0 });

  const newProductOrder = await request("/api/orders", {
    method: "POST",
    data: {
      name: "Nguyen Thi Binh",
      phone: "0987654321",
      address: "20 Pho Hue, Ha Noi",
      items: [{ productId: newProduct.id, size: "S", quantity: 2 }]
    }
  });
  assert.equal(newProductOrder.response.status, 201);

  const oversell = await request("/api/orders", {
    method: "POST",
    data: {
      name: "Nguyen Thi Binh",
      phone: "0987654321",
      address: "20 Pho Hue, Ha Noi",
      items: [{ productId: newProduct.id, size: "S", quantity: 1 }]
    }
  });
  assert.equal(oversell.response.status, 409);
  assert.match(oversell.body.error, /hết hàng/i);
  const ordersAfterOversell = await request("/api/admin/orders", { cookie: adminCookie });
  assert.equal(ordersAfterOversell.body.orders.filter(order =>
    order.items.some(item => item.productId === newProduct.id)).length, 1);

  const cancelledTrackedOrder = await request(`/api/admin/orders/${newProductOrder.body.orderNumber}/status`, {
    method: "PATCH",
    cookie: adminCookie,
    data: { status: "cancelled", note: "Khách đổi ý" }
  });
  assert.equal(cancelledTrackedOrder.response.status, 200);
  const restoredProductsResponse = await fetch(`${baseUrl}/products.js`);
  const restoredProductsScript = await restoredProductsResponse.text();
  const restoredProducts = JSON.parse(restoredProductsScript.replace(/^window\.PRODUCTS = /, "").replace(/;$/, ""));
  assert.deepEqual(restoredProducts.find(item => item.id === newProduct.id).stock, { S: 2, M: 0 });

  const splitTrackedOrder = await request("/api/orders", {
    method: "POST",
    data: {
      name: "Nguyen Thi Binh",
      phone: "0987654321",
      address: "20 Pho Hue, Ha Noi",
      items: [
        { productId: newProduct.id, size: "S", quantity: 1 },
        { productId: newProduct.id, size: "S", quantity: 1 }
      ]
    }
  });
  assert.equal(splitTrackedOrder.response.status, 201);
  const splitTrackedOrderDetails = await request("/api/admin/orders", { cookie: adminCookie });
  const splitOrder = splitTrackedOrderDetails.body.orders.find(order =>
    order.orderNumber === splitTrackedOrder.body.orderNumber);
  assert.equal(splitOrder.items.length, 1);
  assert.equal(splitOrder.items[0].quantity, 2);
  const cancelSplitOrder = await request(`/api/admin/orders/${splitTrackedOrder.body.orderNumber}/status`, {
    method: "PATCH",
    cookie: adminCookie,
    data: { status: "cancelled" }
  });
  assert.equal(cancelSplitOrder.response.status, 200);

  const untrackedSizeOrder = await request("/api/orders", {
    method: "POST",
    data: {
      name: "Nguyen Thi Binh",
      phone: "0987654321",
      address: "20 Pho Hue, Ha Noi",
      items: [{ productId: newProduct.id, size: "L", quantity: 2 }]
    }
  });
  assert.equal(untrackedSizeOrder.response.status, 201);
  const untrackedProductsResponse = await fetch(`${baseUrl}/products.js`);
  const untrackedProductsScript = await untrackedProductsResponse.text();
  const untrackedProducts = JSON.parse(untrackedProductsScript.replace(/^window\.PRODUCTS = /, "").replace(/;$/, ""));
  assert.deepEqual(untrackedProducts.find(item => item.id === newProduct.id).stock, { S: 2, M: 0 });

  const malformedSession = await request("/api/admin/me", { cookie: "sid=%" });
  assert.equal(malformedSession.response.status, 401);

  const orders = await request("/api/admin/orders", { cookie: adminCookie });
  assert.equal(orders.response.status, 200);
  const originalOrder = orders.body.orders.find(order => order.orderNumber === created.body.orderNumber);
  assert.equal(originalOrder.customer.name, "Nguyen Thi An");
  assert.equal(originalOrder.items[0].price, product.price);
  const syncedOrder = orders.body.orders.find(order => order.orderNumber === newProductOrder.body.orderNumber);
  assert.equal(syncedOrder.items[0].name, newProduct.name);
  assert.equal(syncedOrder.items[0].price, newProduct.price);

  const adminProducts = await request("/api/admin/products", { cookie: adminCookie });
  assert.ok(adminProducts.body.products.some(item => item.id === newProduct.id));

  const newOrderNotifications = await request("/api/admin/orders/notifications", { cookie: adminCookie });
  assert.equal(newOrderNotifications.response.status, 200);
  assert.ok(newOrderNotifications.body.orderNumbers.includes(untrackedSizeOrder.body.orderNumber));
  assert.ok(newOrderNotifications.body.orderNumbers.includes(newProductOrder.body.orderNumber));

  const missingStatus = await request(`/api/admin/orders/${created.body.orderNumber}/status`, {
    method: "PATCH",
    cookie: adminCookie
  });
  assert.equal(missingStatus.response.status, 400);

  const confirmed = await request(`/api/admin/orders/${created.body.orderNumber}/status`, {
    method: "PATCH",
    cookie: adminCookie,
    data: { status: "confirmed", note: "Khách đã xác nhận" }
  });
  assert.equal(confirmed.response.status, 200);

  const invalidTransition = await request(`/api/admin/orders/${created.body.orderNumber}/status`, {
    method: "PATCH",
    cookie: adminCookie,
    data: { status: "completed" }
  });
  assert.equal(invalidTransition.response.status, 409);

  const staffCreated = await request("/api/admin/users", {
    method: "POST",
    cookie: adminCookie,
    data: { email: "staff@lua.test", password: "test-staff-password-strong", role: "staff" }
  });
  assert.equal(staffCreated.response.status, 201);

  const staffLogin = await request("/api/admin/login", {
    method: "POST",
    data: { email: "staff@lua.test", password: "test-staff-password-strong" }
  });
  assert.equal(staffLogin.response.status, 200);
  const staffCookie = staffLogin.response.headers.get("set-cookie").split(";")[0];
  const staffProducts = await request("/api/admin/products", { cookie: staffCookie });
  assert.equal(staffProducts.response.status, 403);
  const staffProductCreate = await request("/api/admin/products", {
    method: "POST",
    cookie: staffCookie,
    data: { name: "Sản phẩm bị từ chối", category: "Áo dài", price: 1000000, images: [localImage], sizes: ["S"], active: true }
  });
  assert.equal(staffProductCreate.response.status, 403);
  const staffOrders = await request("/api/admin/orders", { cookie: staffCookie });
  assert.equal(staffOrders.response.status, 200);
  const staffOrderNotifications = await request("/api/admin/orders/notifications", { cookie: staffCookie });
  assert.equal(staffOrderNotifications.response.status, 200);
});
