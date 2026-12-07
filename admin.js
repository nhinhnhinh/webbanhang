const STATUS_LABELS = {
  new: "Đơn mới",
  confirmed: "Đã xác nhận",
  preparing: "Đang chuẩn bị",
  shipped: "Đang giao",
  completed: "Hoàn tất",
  cancelled: "Đã hủy"
};
const NEXT_STATUSES = {
  new: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["shipped", "cancelled"],
  shipped: ["completed"],
  completed: [],
  cancelled: []
};
const LOW_STOCK_THRESHOLD = 3;
const ORDER_POLL_INTERVAL_MS = 30000;

const loginPanel = document.getElementById("login-panel");
const dashboard = document.getElementById("dashboard");
const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const dashboardError = document.getElementById("dashboard-error");
const orderList = document.getElementById("order-list");
const ordersEmpty = document.getElementById("orders-empty");
const productList = document.getElementById("product-admin-list");
const productCreateForm = document.getElementById("product-create-form");
const productCreateMessage = document.getElementById("product-create-message");
const userList = document.getElementById("user-list");
const newOrderNotice = document.getElementById("new-order-notice");
const newOrderNoticeText = document.getElementById("new-order-notice-text");
const inventoryAlerts = document.getElementById("inventory-alerts");
let currentUser = null;
let orderSearchTimer = null;
let knownOrderNumbers = null;
let orderPollingTimer = null;
let pollingOrders = false;
let pendingNewOrderCount = 0;

function stopOrderPolling() {
  if (orderPollingTimer) window.clearInterval(orderPollingTimer);
  orderPollingTimer = null;
  pendingNewOrderCount = 0;
  newOrderNotice.hidden = true;
}

function showNewOrderNotice(count) {
  pendingNewOrderCount += count;
  newOrderNoticeText.textContent = pendingNewOrderCount === 1
    ? "Cửa hàng vừa nhận 1 đơn hàng mới."
    : `Cửa hàng vừa nhận ${pendingNewOrderCount} đơn hàng mới.`;
  newOrderNotice.hidden = false;
}

async function checkForNewOrders() {
  if (!currentUser || document.hidden || pollingOrders) return;
  pollingOrders = true;
  try {
    const result = await apiRequest("/api/admin/orders/notifications");
    const currentOrderNumbers = new Set(result.orderNumbers);
    if (knownOrderNumbers === null) {
      knownOrderNumbers = currentOrderNumbers;
      return;
    }

    const newOrders = [...currentOrderNumbers].filter(orderNumber => !knownOrderNumbers.has(orderNumber));
    knownOrderNumbers = currentOrderNumbers;
    if (newOrders.length) {
      showNewOrderNotice(newOrders.length);
      await loadOrders();
    }
  } finally {
    pollingOrders = false;
  }
}

function startOrderPolling() {
  stopOrderPolling();
  checkForNewOrders().catch(error => showError(dashboardError, error.message));
  orderPollingTimer = window.setInterval(() => {
    checkForNewOrders().catch(error => showError(dashboardError, error.message));
  }, ORDER_POLL_INTERVAL_MS);
}

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatPrice(value) {
  return `${new Intl.NumberFormat("vi-VN").format(value)} ₫`;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? escapeHtml(value)
    : new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function formatStock(stock) {
  return Object.entries(stock || {}).map(([size, quantity]) => `${size}: ${quantity}`).join(", ");
}

function parseStockInput(value, sizes) {
  if (!value.trim()) return {};
  const stock = {};
  for (const entry of value.split(",")) {
    const parts = entry.split(":").map(part => part.trim());
    if (parts.length !== 2 || !sizes.includes(parts[0]) || !/^\d+$/.test(parts[1]) ||
        Object.prototype.hasOwnProperty.call(stock, parts[0])) return null;
    const quantity = Number(parts[1]);
    if (!Number.isSafeInteger(quantity) || quantity > 100000) return null;
    stock[parts[0]] = quantity;
  }
  return stock;
}

async function apiRequest(url, options) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options && options.headers),
      ...(options && options.body ? { "Content-Type": "application/json" } : {})
    }
  });
  if (response.status === 204) return null;
  let result;
  try {
    result = await response.json();
  } catch (error) {
    throw new Error("Máy chủ trả về phản hồi không đọc được. Vui lòng thử lại.");
  }
  if (!response.ok) {
    if (response.status === 401 && currentUser) showLogin();
    throw new Error(result.error || "Yêu cầu không thành công.");
  }
  return result;
}

function showLogin() {
  stopOrderPolling();
  knownOrderNumbers = null;
  currentUser = null;
  loginPanel.hidden = false;
  dashboard.hidden = true;
  document.getElementById("admin-user").hidden = true;
}

function showDashboard(user) {
  currentUser = user;
  knownOrderNumbers = null;
  document.getElementById("status-filter").value = "all";
  document.getElementById("order-search").value = "";
  loginPanel.hidden = true;
  dashboard.hidden = false;
  document.getElementById("admin-user").hidden = false;
  document.getElementById("current-user").textContent = `${user.email} · ${user.role === "admin" ? "Admin" : "Nhân viên"}`;
  document.querySelectorAll("[data-admin-only]").forEach(element => {
    element.hidden = user.role !== "admin";
  });
  document.querySelectorAll(".admin-tab").forEach(tab => {
    tab.hidden = tab.dataset.tab !== "orders" && user.role !== "admin";
  });
}

function showError(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function statusOptions(currentStatus) {
  const next = NEXT_STATUSES[currentStatus] || [];
  if (!next.length) return `<p class="order-time">Không còn trạng thái tiếp theo.</p>`;
  return `
    <label>Chuyển trạng thái
      <select name="status" required>
        <option value="">Chọn trạng thái</option>
        ${next.map(status => `<option value="${status}">${STATUS_LABELS[status]}</option>`).join("")}
      </select>
    </label>
    <label>Ghi chú cập nhật (không bắt buộc)
      <input name="note" maxlength="500" placeholder="Ví dụ: Đã gọi xác nhận đơn">
    </label>
    <button class="button button-primary" type="submit">Cập nhật đơn hàng</button>
  `;
}

function renderOrders(orders) {
  orderList.innerHTML = orders.map(order => `
    <details class="order-card">
      <summary>
        <span class="order-code">${escapeHtml(order.orderNumber)}</span>
        <span class="order-customer">${escapeHtml(order.customer.name)}</span>
        <span class="order-time">${formatDate(order.createdAt)}</span>
        <span class="order-total">${formatPrice(order.subtotal)}</span>
        <span class="status-pill" data-status="${escapeHtml(order.status)}">${STATUS_LABELS[order.status] || escapeHtml(order.status)}</span>
      </summary>
      <div class="order-details">
        <div class="customer-details">
          <p><strong>Người nhận</strong>${escapeHtml(order.customer.name)}</p>
          <p><strong>Điện thoại</strong><a href="tel:${escapeHtml(order.customer.phone)}">${escapeHtml(order.customer.phone)}</a></p>
          <p><strong>Địa chỉ</strong>${escapeHtml(order.customer.address)}</p>
          <h3>Sản phẩm trong đơn</h3>
          <ul class="order-items">
            ${order.items.map(item => `
              <li><span>${escapeHtml(item.name)}${item.color ? ` · ${escapeHtml(item.color)}` : ""} · size ${escapeHtml(item.size)} × ${item.quantity}</span>
                <strong>${formatPrice(item.price * item.quantity)}</strong></li>
            `).join("")}
          </ul>
          <h3>Lịch sử đơn hàng</h3>
          <ol class="order-history">
            ${order.history.map(event => `
              <li><strong>${STATUS_LABELS[event.toStatus] || escapeHtml(event.toStatus)}</strong>
                · ${formatDate(event.createdAt)}
                ${event.actor ? ` · ${escapeHtml(event.actor)}` : ""}
                ${event.note ? `<br>${escapeHtml(event.note)}` : ""}
              </li>
            `).join("")}
          </ol>
        </div>
        <form class="order-actions" data-order-number="${escapeHtml(order.orderNumber)}">
          ${statusOptions(order.status)}
        </form>
      </div>
    </details>
  `).join("");
  ordersEmpty.hidden = orders.length > 0;
}

async function loadOrders() {
  showError(dashboardError, "");
  const query = new URLSearchParams({
    status: document.getElementById("status-filter").value,
    q: document.getElementById("order-search").value.trim(),
    limit: "500"
  });
  const result = await apiRequest(`/api/admin/orders?${query}`);
  if (knownOrderNumbers === null && query.get("status") === "all" && !query.get("q")) {
    knownOrderNumbers = new Set(result.orders.map(order => order.orderNumber));
  }
  document.querySelectorAll("[data-count-status]").forEach(counter => {
    counter.textContent = String(result.counts[counter.dataset.countStatus] || 0);
  });
  renderOrders(result.orders);
}

function renderProducts(products) {
  const allowedSizes = new Set(["XS", "S", "M", "L", "XL", "XXL"]);
  productList.innerHTML = products.map(product => `
    <article class="product-admin-card">
      <img src="${escapeHtml(product.images[0] || "")}" alt="${escapeHtml(product.name)}" loading="lazy">
      <form data-product-id="${escapeHtml(product.id)}">
        <p class="stock-status${Object.keys(product.stock || {}).length ? "" : " is-untracked"}">
          ${Object.keys(product.stock || {}).length
            ? `Đang theo dõi: ${escapeHtml(formatStock(product.stock))}`
            : "Chưa theo dõi tồn kho — đơn vẫn được nhận, cửa hàng cần xác nhận thủ công."}
        </p>
        <label class="name-field">Tên sản phẩm
          <input name="name" value="${escapeHtml(product.name)}" maxlength="160" required>
        </label>
        <label>Danh mục
          <select name="category">
            <option value="Áo dài"${product.category === "Áo dài" ? " selected" : ""}>Áo dài</option>
            <option value="Phối áo dài"${product.category === "Phối áo dài" ? " selected" : ""}>Phối áo dài</option>
          </select>
        </label>
        <label>Giá (₫)
          <input name="price" type="number" min="1000" max="100000000" step="1000" value="${product.price}" required>
        </label>
        <label>Màu sắc
          <input name="color" value="${escapeHtml(product.color || "")}" maxlength="50">
        </label>
        <label class="image-field">Ảnh · mỗi dòng một HTTPS URL hoặc /img/...
          <textarea name="images" rows="2" maxlength="16384" required>${escapeHtml(product.images.join("\n"))}</textarea>
        </label>
        <label class="size-field">Size, phân cách bằng dấu phẩy
          <input name="sizes" value="${escapeHtml(product.sizes.join(", "))}" required>
        </label>
        <label class="stock-field">Tồn kho theo size · size bỏ trống sẽ chưa được theo dõi
          <input name="stock" value="${escapeHtml(formatStock(product.stock))}" maxlength="100" placeholder="S: 5, M: 0">
        </label>
        <label class="active-field"><input name="active" type="checkbox"${product.active ? " checked" : ""}> Đang hiển thị</label>
        <button class="button button-primary" type="submit">Lưu thay đổi</button>
        <p class="product-meta-line">${escapeHtml(product.id)} · Cập nhật ${formatDate(product.updatedAt)}</p>
      </form>
    </article>
  `).join("");

  productList.querySelectorAll('input[name="sizes"]').forEach(input => {
    input.addEventListener("change", () => {
      const sizes = input.value.split(",").map(size => size.trim().toUpperCase()).filter(Boolean);
      const valid = sizes.length > 0 && sizes.length <= 6 && sizes.every(size => allowedSizes.has(size)) &&
        new Set(sizes).size === sizes.length;
      input.setCustomValidity(valid ? "" : "Nhập tối đa 6 size không trùng: XS, S, M, L, XL, XXL.");
    });
  });
}

function renderInventoryAlerts(products) {
  const lowStock = [];
  let untrackedSizes = 0;
  for (const product of products.filter(item => item.active)) {
    const stock = product.stock || {};
    for (const size of product.sizes) {
      if (!Object.prototype.hasOwnProperty.call(stock, size)) {
        untrackedSizes += 1;
      } else if (stock[size] <= LOW_STOCK_THRESHOLD) {
        lowStock.push({ name: product.name, size, quantity: stock[size] });
      }
    }
  }

  document.getElementById("inventory-check-count").textContent = String(lowStock.length + untrackedSizes);
  inventoryAlerts.classList.toggle("is-clear", lowStock.length === 0 && untrackedSizes === 0);
  inventoryAlerts.innerHTML = `
    <h3>${lowStock.length || untrackedSizes ? "Cảnh báo tồn kho" : "Tồn kho ổn định"}</h3>
    <p>${lowStock.length} size sắp hết hoặc đã hết (còn không quá ${LOW_STOCK_THRESHOLD}); ${untrackedSizes} size chưa được theo dõi.</p>
    ${lowStock.length ? `
      <ul>
        ${lowStock.slice(0, 20).map(item => `
          <li><strong>${escapeHtml(item.name)}</strong> · size ${escapeHtml(item.size)}:
            ${item.quantity === 0 ? "Hết hàng" : `còn ${item.quantity}`}</li>
        `).join("")}
        ${lowStock.length > 20 ? `<li>Còn ${lowStock.length - 20} size cần kiểm tra khác.</li>` : ""}
      </ul>
    ` : ""}
    ${untrackedSizes ? "<p>Các size chưa nhập tồn vẫn nhận đơn; hãy xác nhận hàng thủ công.</p>" : ""}
  `;
  inventoryAlerts.hidden = false;
}

async function loadProducts() {
  const result = await apiRequest("/api/admin/products");
  renderProducts(result.products);
  renderInventoryAlerts(result.products);
}

function renderUsers(users) {
  userList.innerHTML = users.length ? users.map(user => `
    <div class="user-row">
      <div class="user-info">
        <strong>${escapeHtml(user.email)}</strong>
        <span>${user.role === "admin" ? "Admin" : "Nhân viên"} · ${user.active ? "Đang hoạt động" : "Đã khóa"} · Tạo ${formatDate(user.createdAt)}</span>
      </div>
      <button class="button button-outline" type="button" data-user-id="${user.id}" data-active="${!user.active}"
        ${user.id === currentUser.id || (!user.active && user.role === "admin") ? "disabled" : ""}>
        ${user.active ? "Khóa tài khoản" : "Mở khóa"}
      </button>
    </div>
  `).join("") : `<p class="order-time">Chưa có tài khoản.</p>`;
}

async function loadUsers() {
  const result = await apiRequest("/api/admin/users");
  renderUsers(result.users);
}

async function loadDashboard() {
  try {
    await loadOrders();
    if (currentUser.role === "admin") await Promise.all([loadProducts(), loadUsers()]);
  } catch (error) {
    showError(dashboardError, error.message);
  }
}

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  showError(loginError, "");
  const submitButton = loginForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const form = new FormData(loginForm);
    const result = await apiRequest("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ email: form.get("email"), password: form.get("password") })
    });
    showDashboard(result.user);
    await loadDashboard();
    startOrderPolling();
  } catch (error) {
    showError(loginError, error.message);
  } finally {
    submitButton.disabled = false;
  }
});

document.getElementById("logout-button").addEventListener("click", async () => {
  try {
    await apiRequest("/api/admin/logout", { method: "POST" });
    showLogin();
  } catch (error) {
    showError(dashboardError, error.message);
  }
});

document.getElementById("dismiss-new-order-notice").addEventListener("click", () => {
  pendingNewOrderCount = 0;
  newOrderNotice.hidden = true;
});

document.getElementById("view-new-orders").addEventListener("click", () => {
  document.querySelector('[data-tab="orders"]').click();
  document.getElementById("status-filter").value = "new";
  document.getElementById("order-search").value = "";
  pendingNewOrderCount = 0;
  newOrderNotice.hidden = true;
  loadOrders()
    .then(() => orderList.scrollIntoView({ behavior: "smooth", block: "start" }))
    .catch(error => showError(dashboardError, error.message));
});

document.getElementById("refresh-button").addEventListener("click", loadDashboard);
document.getElementById("status-filter").addEventListener("change", () => {
  loadOrders().catch(error => showError(dashboardError, error.message));
});
document.getElementById("order-search").addEventListener("input", () => {
  window.clearTimeout(orderSearchTimer);
  orderSearchTimer = window.setTimeout(() => {
    loadOrders().catch(error => showError(dashboardError, error.message));
  }, 250);
});

document.querySelector(".admin-tabs").addEventListener("click", event => {
  const tab = event.target.closest("[data-tab]");
  if (!tab || tab.hidden) return;
  document.querySelectorAll(".admin-tab").forEach(item => {
    const active = item === tab;
    item.classList.toggle("is-active", active);
    item.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll("[data-section]").forEach(section => {
    section.hidden = section.dataset.section !== tab.dataset.tab;
  });
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && currentUser) {
    checkForNewOrders().catch(error => showError(dashboardError, error.message));
  }
});

orderList.addEventListener("submit", async event => {
  const form = event.target.closest("[data-order-number]");
  if (!form) return;
  event.preventDefault();
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await apiRequest(`/api/admin/orders/${encodeURIComponent(form.dataset.orderNumber)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: data.get("status"), note: data.get("note") || "" })
    });
    await loadOrders();
  } catch (error) {
    showError(dashboardError, error.message);
    button.disabled = false;
  }
});

productList.addEventListener("submit", async event => {
  const form = event.target.closest("[data-product-id]");
  if (!form) return;
  event.preventDefault();
  const data = new FormData(form);
  const sizesInput = form.elements.namedItem("sizes");
  const sizes = sizesInput.value.split(",").map(size => size.trim().toUpperCase()).filter(Boolean);
  if (new Set(sizes).size !== sizes.length) {
    sizesInput.setCustomValidity("Không nhập size trùng nhau.");
    sizesInput.reportValidity();
    return;
  }
  sizesInput.setCustomValidity("");
  const stockInput = form.elements.namedItem("stock");
  const stock = parseStockInput(stockInput.value, sizes);
  if (!stock) {
    stockInput.setCustomValidity("Nhập tồn kho theo định dạng S: 5, M: 0; chỉ dùng size đã khai báo.");
    stockInput.reportValidity();
    return;
  }
  stockInput.setCustomValidity("");
  const images = data.get("images").split(/\r?\n/).map(image => image.trim()).filter(Boolean);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  showError(dashboardError, "");
  try {
    await apiRequest(`/api/admin/products/${encodeURIComponent(form.dataset.productId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: data.get("name"),
        category: data.get("category"),
        price: Number(data.get("price")),
        images,
        color: data.get("color"),
        sizes,
        stock,
        active: data.has("active")
      })
    });
    await loadProducts();
  } catch (error) {
    showError(dashboardError, error.message);
    button.disabled = false;
  }
});

productCreateForm.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const sizesInput = form.elements.namedItem("sizes");
  const sizes = sizesInput.value.split(",").map(size => size.trim().toUpperCase()).filter(Boolean);
  if (new Set(sizes).size !== sizes.length) {
    sizesInput.setCustomValidity("Không nhập size trùng nhau.");
    sizesInput.reportValidity();
    return;
  }
  sizesInput.setCustomValidity("");
  const stockInput = form.elements.namedItem("stock");
  const stock = parseStockInput(stockInput.value, sizes);
  if (!stock) {
    stockInput.setCustomValidity("Nhập tồn kho theo định dạng S: 5, M: 0; chỉ dùng size đã khai báo.");
    stockInput.reportValidity();
    return;
  }
  stockInput.setCustomValidity("");
  const images = String(data.get("images")).split(/\r?\n/).map(image => image.trim()).filter(Boolean);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  productCreateMessage.textContent = "";
  showError(dashboardError, "");
  try {
    const result = await apiRequest("/api/admin/products", {
      method: "POST",
      body: JSON.stringify({
        name: data.get("name"),
        category: data.get("category"),
        price: Number(data.get("price")),
        images,
        color: data.get("color"),
        sizes,
        stock,
        active: data.has("active")
      })
    });
    form.reset();
    productCreateMessage.textContent = `Đã thêm ${result.product.name} vào danh mục.`;
    await loadProducts();
  } catch (error) {
    productCreateMessage.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.getElementById("user-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  const message = document.getElementById("user-form-message");
  button.disabled = true;
  message.textContent = "";
  try {
    const result = await apiRequest("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({
        email: data.get("email"),
        password: data.get("password"),
        role: data.get("role")
      })
    });
    form.reset();
    message.textContent = `Đã tạo tài khoản ${result.user.email}. Hãy bàn giao thông tin đăng nhập qua kênh an toàn.`;
    await loadUsers();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

userList.addEventListener("click", async event => {
  const button = event.target.closest("[data-user-id]");
  if (!button || button.disabled) return;
  button.disabled = true;
  try {
    await apiRequest(`/api/admin/users/${button.dataset.userId}/active`, {
      method: "PATCH",
      body: JSON.stringify({ active: button.dataset.active === "true" })
    });
    await loadUsers();
  } catch (error) {
    showError(dashboardError, error.message);
    button.disabled = false;
  }
});

apiRequest("/api/admin/me")
  .then(async result => {
    showDashboard(result.user);
    await loadDashboard();
    startOrderPolling();
  })
  .catch(error => {
    if (!/đăng nhập|phiên đăng nhập/i.test(error.message)) showError(loginError, error.message);
    showLogin();
  });
