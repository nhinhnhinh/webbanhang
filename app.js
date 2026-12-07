const FILTERS = ["Tất cả", "Áo dài", "Phối áo dài"];
const CART_STORAGE_KEY = "lua-viet-demo-cart-v1";

const productGrid = document.getElementById("product-grid");
const filterList = document.getElementById("filter-list");
const searchInput = document.getElementById("search-input");
const sortSelect = document.getElementById("sort-select");
const resultsCount = document.getElementById("results-count");
const emptyState = document.getElementById("empty-state");
const heroSlider = document.getElementById("hero-slider");
const heroSlides = document.getElementById("hero-slides");
const heroDots = document.getElementById("hero-dots");
const brandStoryImage = document.getElementById("brand-story-image");
const heroAutoplayButton = document.getElementById("hero-autoplay");
const productDialog = document.getElementById("product-dialog");
const productDetail = document.getElementById("product-detail");
const cartDialog = document.getElementById("cart-dialog");
const checkoutDialog = document.getElementById("checkout-dialog");
const toast = document.getElementById("toast");

let activeFilter = "Tất cả";
let activeProduct = null;
let activeSize = null;
let activeImageIndex = 0;
let toastTimer;
const featuredProducts = window.PRODUCTS.slice(0, 5);
let activeHeroIndex = 0;
let heroTimer = null;
let heroPaused = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let heroHovered = false;
let heroFocused = false;

function imageUrl(product, imageIndex) {
  return product.images[imageIndex] || product.images[0];
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatPrice(price) {
  return `${new Intl.NumberFormat("vi-VN").format(price)} ₫`;
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("is-visible");
  toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 4000);
}

function handleImageErrors(container) {
  container.querySelectorAll("img").forEach(image => {
    image.addEventListener("error", () => {
      image.classList.add("is-missing");
      image.alt = "Không tải được ảnh tham khảo";
      console.error(`Không tải được ảnh: ${image.src}`);
    }, { once: true });
  });
}

function initializeBrandStory() {
  const product = window.PRODUCTS.find(item => item.id === "ao-dai-to-mien-trang") || window.PRODUCTS[0];
  brandStoryImage.src = imageUrl(product, 0);
  brandStoryImage.alt = `${product.name} · ảnh sản phẩm tham khảo`;
  handleImageErrors(brandStoryImage.parentElement);
}

function readCart() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(CART_STORAGE_KEY) || "[]");
    if (!Array.isArray(stored)) throw new TypeError("Dữ liệu giỏ hàng không hợp lệ.");
    return stored.filter(line => {
      const product = window.PRODUCTS.find(item => item.id === line.productId);
      return product &&
        product.sizes.includes(line.size) &&
        (product.color || null) === (line.color || null) &&
        Number.isInteger(line.quantity) &&
        line.quantity > 0;
    }).map(line => ({
      productId: line.productId,
      size: line.size,
      color: line.color,
      quantity: Math.min(line.quantity, 99)
    }));
  } catch (error) {
    console.error("Không thể đọc giỏ hàng đã lưu.", error);
    showToast("Không đọc được giỏ đã lưu; bạn vẫn có thể dùng giỏ trong phiên này.");
    return [];
  }
}

let cart = readCart();

function saveCart() {
  try {
    window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
  } catch (error) {
    console.error("Không thể lưu giỏ hàng.", error);
    showToast("Giỏ đang dùng tạm trong phiên này; trình duyệt không cho phép lưu.");
  }
}

function renderFilters() {
  filterList.innerHTML = FILTERS.map(filter => `
    <button class="filter-chip${filter === activeFilter ? " is-active" : ""}"
      type="button" data-filter="${escapeHtml(filter)}" aria-pressed="${filter === activeFilter}">
      ${escapeHtml(filter)}
    </button>
  `).join("");
}

function getVisibleProducts() {
  const query = searchInput.value.trim().toLocaleLowerCase("vi");
  const visible = window.PRODUCTS.filter(product => {
    const matchesCategory = activeFilter === "Tất cả" || product.category === activeFilter;
    const searchable = `${product.name} ${product.category} ${product.color || ""}`.toLocaleLowerCase("vi");
    return matchesCategory && searchable.includes(query);
  });

  if (sortSelect.value === "price-asc") visible.sort((a, b) => a.price - b.price);
  if (sortSelect.value === "price-desc") visible.sort((a, b) => b.price - a.price);
  if (sortSelect.value === "name") visible.sort((a, b) => a.name.localeCompare(b.name, "vi"));
  return visible;
}

function renderProducts() {
  const products = getVisibleProducts();
  resultsCount.textContent = `${products.length} sản phẩm`;
  emptyState.hidden = products.length > 0;
  productGrid.hidden = products.length === 0;
  productGrid.innerHTML = products.map(product => `
    <article class="product-card">
      ${product.sizes.length && product.sizes.every(size => getTrackedStock(product, size) === 0)
        ? `<span class="product-card-stock">Tạm hết hàng</span>`
        : ""}
      <button class="product-image-button" type="button" data-open-product="${escapeHtml(product.id)}"
        aria-label="Xem chi tiết ${escapeHtml(product.name)}">
        <img src="${imageUrl(product, 0)}" alt="${escapeHtml(product.name)} · ảnh tham khảo" loading="lazy">
        <span class="product-badge">Bộ sưu tập VEINA</span>
        <span class="quick-view">Xem chi tiết sản phẩm&nbsp; ↗</span>
      </button>
      <div class="product-meta">
        <div>
          <p class="product-category">${escapeHtml(product.category)}${product.color ? ` · ${escapeHtml(product.color)}` : ""}</p>
          <h3 class="product-name">${escapeHtml(product.name)}</h3>
        </div>
        <p class="product-price">${formatPrice(product.price)}<span class="price-caption">giá tham khảo</span></p>
      </div>
    </article>
  `).join("");
  handleImageErrors(productGrid);
}

function updateHeroSlides() {
  heroSlides.querySelectorAll(".hero-slide").forEach((slide, index) => {
    const active = index === activeHeroIndex;
    slide.classList.toggle("is-active", active);
    slide.setAttribute("aria-hidden", String(!active));
    slide.tabIndex = active ? 0 : -1;
  });
  heroDots.querySelectorAll("[data-hero-index]").forEach((dot, index) => {
    dot.classList.toggle("is-active", index === activeHeroIndex);
    dot.setAttribute("aria-pressed", String(index === activeHeroIndex));
  });
}

function stopHeroAutoplay() {
  window.clearInterval(heroTimer);
  heroTimer = null;
}

function startHeroAutoplay() {
  if (heroPaused || heroHovered || heroFocused || heroTimer !== null) return;
  heroTimer = window.setInterval(() => {
    activeHeroIndex = (activeHeroIndex + 1) % featuredProducts.length;
    updateHeroSlides();
  }, 5000);
}

function selectHeroSlide(index) {
  activeHeroIndex = (index + featuredProducts.length) % featuredProducts.length;
  updateHeroSlides();
  stopHeroAutoplay();
  startHeroAutoplay();
}

function renderHeroSlider() {
  heroSlides.innerHTML = featuredProducts.map((product, index) => `
    <button class="hero-slide${index === activeHeroIndex ? " is-active" : ""}" type="button"
      data-hero-product="${escapeHtml(product.id)}" aria-hidden="${index !== activeHeroIndex}"
      aria-label="Xem ${escapeHtml(product.name)}" tabindex="${index === activeHeroIndex ? "0" : "-1"}">
      <img src="${imageUrl(product, 0)}" alt="${escapeHtml(product.name)}" ${index === 0 ? 'fetchpriority="high"' : 'loading="lazy"'}>
      <span class="hero-product-caption">
        <span class="hero-product-kicker">MẪU NỔI BẬT · ${String(index + 1).padStart(2, "0")}</span>
        <strong>${escapeHtml(product.name)}</strong>
        <span>${formatPrice(product.price)} <small>↗ Xem chi tiết</small></span>
      </span>
    </button>
  `).join("");
  heroDots.innerHTML = featuredProducts.map((product, index) => `
    <button class="hero-dot${index === activeHeroIndex ? " is-active" : ""}" type="button"
      data-hero-index="${index}" aria-label="Xem mẫu ${escapeHtml(product.name)}"
      aria-pressed="${index === activeHeroIndex}"></button>
  `).join("");
  handleImageErrors(heroSlides);
  startHeroAutoplay();
}

function renderProductDetail() {
  if (!activeProduct) return;
  const product = activeProduct;
  const isAoDai = product.category === "Áo dài";
  const productName = product.name.toLocaleLowerCase("vi");
  const displayName = productName.charAt(0).toLocaleUpperCase("vi") + productName.slice(1);
  const colorDescription = product.color
    ? `Gam ${product.color.toLocaleLowerCase("vi")} tạo điểm nhấn dịu dàng cho trang phục.`
    : "Thiết kế mang sắc thái thanh lịch, dễ kết hợp.";
  const description = isAoDai
    ? `${displayName} bằng lụa mang nét mềm mại và thanh lịch. ${colorDescription} Phù hợp cho dịp lễ, sự kiện hoặc những khoảnh khắc đáng nhớ.`
    : `${displayName} là thiết kế phối cùng áo dài lụa, giúp tổng thể thêm hài hòa và chỉn chu. ${colorDescription} Lựa chọn phù hợp để hoàn thiện trang phục trong những dịp đặc biệt.`;
  const specs = [
    ["Mã sản phẩm", product.id.toUpperCase()],
    [isAoDai ? "Chất liệu" : "Dòng sản phẩm", isAoDai ? "Lụa" : "Phối cùng áo dài lụa"],
    ...(product.color ? [["Màu sắc", product.color]] : []),
    ["Gợi ý sử dụng", "Lễ · Sự kiện · Dịp đặc biệt"]
  ];
  productDetail.innerHTML = `
    <div class="detail-gallery">
      <div class="gallery-thumbnails" aria-label="Ảnh tham khảo">
        ${product.images.map((image, index) => `
          <button class="gallery-thumb${index === activeImageIndex ? " is-active" : ""}"
            type="button" data-image-index="${index}" aria-label="Xem ảnh ${index + 1}"
            aria-pressed="${index === activeImageIndex}">
            <img src="${imageUrl(product, index)}" alt="" loading="${index < 3 ? "eager" : "lazy"}">
          </button>
        `).join("")}
      </div>
      <div class="detail-main-image">
        <img src="${imageUrl(product, activeImageIndex)}" alt="${escapeHtml(product.name)} · ảnh tham khảo">
      </div>
    </div>
    <div class="detail-copy">
      <p class="detail-category">${escapeHtml(product.category)} · VEINA</p>
      <h2 id="detail-title">${escapeHtml(product.name)}</h2>
      <p class="detail-price">${formatPrice(product.price)}</p>
      <span class="demo-price-label">Giá bán tham khảo</span>
      <p class="detail-description">${escapeHtml(description)}</p>
      <dl class="detail-specs">
        ${specs.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}
      </dl>
      <div class="variant-group">
        <div class="variant-heading"><span>Chọn kích cỡ</span><span>Size mẫu</span></div>
        <div class="size-options" role="group" aria-label="Chọn kích cỡ">
          ${product.sizes.map(size => `
            <button class="size-option${size === activeSize ? " is-active" : ""}" type="button"
              data-size="${escapeHtml(size)}" aria-pressed="${size === activeSize}"
              ${getTrackedStock(product, size) === 0 ? "disabled" : ""}
              aria-label="${escapeHtml(size)}${getTrackedStock(product, size) === null ? "" : getTrackedStock(product, size) === 0 ? ", hết hàng" : `, còn ${getTrackedStock(product, size)}`}">
              <span>${escapeHtml(size)}</span>
              ${getTrackedStock(product, size) === null ? "" : `<small>${getTrackedStock(product, size) === 0 ? "Hết" : `Còn ${getTrackedStock(product, size)}`}</small>`}
            </button>
          `).join("")}
        </div>
        <p class="size-warning${activeSize ? "" : " is-visible"}" id="size-warning">Vui lòng chọn kích cỡ trước khi thêm vào giỏ.</p>
      </div>
      <details class="size-guide">
        <summary>Hướng dẫn đo & chọn size <span aria-hidden="true">+</span></summary>
        <div class="size-guide-content">
          <p>Dùng thước dây mềm, đo sát cơ thể nhưng không siết. Hãy ghi lại:</p>
          <ul>
            <li>Vòng ngực, vòng eo và vòng hông.</li>
            <li>Chiều cao; với quần hoặc chân váy, ghi thêm chiều dài mong muốn.</li>
          </ul>
          <p class="size-guide-note">Size S/M/L đang hiển thị là size tham khảo; chưa có bảng số đo chuẩn riêng cho từng mẫu. VEINA sẽ tư vấn và xác nhận kích cỡ trước khi chốt đơn.</p>
          <a class="size-guide-contact" href="tel:0969782404">Gọi tư vấn size · 0969 782 404 <span aria-hidden="true">↗</span></a>
        </div>
      </details>
      <button class="button button-dark detail-add" type="button" id="add-to-cart">
        Thêm vào giỏ hàng <span aria-hidden="true">→</span>
      </button>
      <p class="detail-footnote">Sản phẩm có tồn kho được cập nhật theo từng size. Mẫu chưa theo dõi tồn kho sẽ được cửa hàng xác nhận trước khi chốt đơn.</p>
    </div>
  `;
  handleImageErrors(productDetail);
}

function openProduct(productId) {
  activeProduct = window.PRODUCTS.find(product => product.id === productId);
  if (!activeProduct) {
    showToast("Không tìm thấy sản phẩm trong danh mục.");
    return;
  }
  activeImageIndex = 0;
  activeSize = null;
  renderProductDetail();
  productDialog.showModal();
}

function cartQuantity() {
  return cart.reduce((total, line) => total + line.quantity, 0);
}

function getTrackedStock(product, size) {
  return product.stock && Object.prototype.hasOwnProperty.call(product.stock, size)
    ? product.stock[size]
    : null;
}

function renderCart() {
  const quantity = cartQuantity();
  document.getElementById("cart-count").textContent = String(quantity);
  document.getElementById("cart-heading-count").textContent = quantity ? `(${quantity})` : "";

  const linesRoot = document.getElementById("cart-lines");
  const empty = document.getElementById("cart-empty");
  const footer = document.getElementById("cart-footer");
  empty.hidden = quantity > 0;
  footer.hidden = quantity === 0;

  linesRoot.innerHTML = cart.map((line, index) => {
    const product = window.PRODUCTS.find(item => item.id === line.productId);
    if (!product) return "";
    return `
      <article class="cart-line">
        <img src="${imageUrl(product, 0)}" alt="${escapeHtml(product.name)}" loading="lazy">
        <div class="cart-line-info">
          <h3>${escapeHtml(product.name)}</h3>
          <p>${line.color ? `Màu: ${escapeHtml(line.color)} · ` : ""}Size: ${escapeHtml(line.size)}</p>
          <p class="cart-line-price">${formatPrice(product.price)} · giá tham khảo</p>
          <div class="quantity-control" aria-label="Số lượng ${escapeHtml(product.name)}">
            <button type="button" data-cart-action="decrease" data-cart-index="${index}" aria-label="Giảm số lượng">−</button>
            <span>${line.quantity}</span>
            <button type="button" data-cart-action="increase" data-cart-index="${index}" aria-label="Tăng số lượng">+</button>
          </div>
        </div>
        <div class="cart-line-tools">
          <strong>${formatPrice(product.price * line.quantity)}</strong>
          <button class="remove-item" type="button" data-cart-action="remove" data-cart-index="${index}">Xóa</button>
        </div>
      </article>
    `;
  }).join("");

  const subtotal = cart.reduce((total, line) => {
    const product = window.PRODUCTS.find(item => item.id === line.productId);
    return total + (product ? product.price * line.quantity : 0);
  }, 0);
  document.getElementById("cart-subtotal").textContent = formatPrice(subtotal);
  handleImageErrors(linesRoot);
}

function addToCart() {
  if (!activeProduct) return;
  if (!activeSize) {
    document.getElementById("size-warning").classList.add("is-visible");
    return;
  }

  const existing = cart.find(line =>
    line.productId === activeProduct.id &&
    line.size === activeSize &&
    line.color === (activeProduct.color || null)
  );
  const available = getTrackedStock(activeProduct, activeSize);
  if (available === 0 || (available !== null && existing && existing.quantity >= available)) {
    showToast(available === 0 ? "Size này đã hết hàng." : `Size này chỉ còn ${available} sản phẩm.`);
    return;
  }
  if (existing) existing.quantity = Math.min(existing.quantity + 1, 99);
  else cart.push({
    productId: activeProduct.id,
    size: activeSize,
    color: activeProduct.color || null,
    quantity: 1
  });
  saveCart();
  renderCart();
  productDialog.close();
  showToast(`${activeProduct.name} đã được thêm vào giỏ.`);
}

function updateCartLine(index, action) {
  const line = cart[index];
  if (!line) return;
  if (action === "remove") cart.splice(index, 1);
  if (action === "increase") {
    const product = window.PRODUCTS.find(item => item.id === line.productId);
    const available = product ? getTrackedStock(product, line.size) : null;
    if (available !== null && line.quantity >= available) {
      showToast(available === 0 ? "Size này đã hết hàng." : `Size này chỉ còn ${available} sản phẩm.`);
      return;
    }
    line.quantity = Math.min(line.quantity + 1, 99);
  }
  if (action === "decrease") {
    line.quantity -= 1;
    if (line.quantity < 1) cart.splice(index, 1);
  }
  saveCart();
  renderCart();
}

function openCheckout() {
  if (!cart.length) return;
  cartDialog.close();
  checkoutDialog.showModal();
}

function setFilter(filter) {
  activeFilter = FILTERS.includes(filter) ? filter : "Tất cả";
  renderFilters();
  renderProducts();
}

renderHeroSlider();
initializeBrandStory();
renderFilters();
renderProducts();
renderCart();

document.getElementById("hero-previous").addEventListener("click", () => selectHeroSlide(activeHeroIndex - 1));
document.getElementById("hero-next").addEventListener("click", () => selectHeroSlide(activeHeroIndex + 1));
heroDots.addEventListener("click", event => {
  const dot = event.target.closest("[data-hero-index]");
  if (dot) selectHeroSlide(Number(dot.dataset.heroIndex));
});
heroAutoplayButton.addEventListener("click", () => {
  heroPaused = !heroPaused;
  heroAutoplayButton.textContent = heroPaused ? "▶" : "Ⅱ";
  heroAutoplayButton.setAttribute("aria-label", heroPaused ? "Phát trình chiếu" : "Tạm dừng trình chiếu");
  stopHeroAutoplay();
  startHeroAutoplay();
});
heroSlider.addEventListener("mouseenter", () => {
  heroHovered = true;
  stopHeroAutoplay();
});
heroSlider.addEventListener("mouseleave", () => {
  heroHovered = false;
  startHeroAutoplay();
});
heroSlider.addEventListener("focusin", () => {
  heroFocused = true;
  stopHeroAutoplay();
});
heroSlider.addEventListener("focusout", event => {
  if (!heroSlider.contains(event.relatedTarget)) {
    heroFocused = false;
    startHeroAutoplay();
  }
});
heroSlides.addEventListener("click", event => {
  const button = event.target.closest("[data-hero-product]");
  if (button) openProduct(button.dataset.heroProduct);
});

filterList.addEventListener("click", event => {
  const button = event.target.closest("[data-filter]");
  if (button) setFilter(button.dataset.filter);
});

document.querySelectorAll("[data-nav-category]").forEach(link => {
  link.addEventListener("click", () => setFilter(link.dataset.navCategory));
});

searchInput.addEventListener("input", renderProducts);
sortSelect.addEventListener("change", renderProducts);

productGrid.addEventListener("click", event => {
  const button = event.target.closest("[data-open-product]");
  if (button) openProduct(button.dataset.openProduct);
});

document.getElementById("clear-filters").addEventListener("click", () => {
  searchInput.value = "";
  setFilter("Tất cả");
});

productDetail.addEventListener("click", event => {
  const sizeButton = event.target.closest("[data-size]");
  if (sizeButton) {
    activeSize = sizeButton.dataset.size;
    renderProductDetail();
    return;
  }
  const imageButton = event.target.closest("[data-image-index]");
  if (imageButton) {
    activeImageIndex = Number(imageButton.dataset.imageIndex);
    renderProductDetail();
    return;
  }
  if (event.target.closest("#add-to-cart")) addToCart();
});

document.getElementById("open-cart").addEventListener("click", () => cartDialog.showModal());
document.getElementById("checkout-button").addEventListener("click", openCheckout);

document.getElementById("checkout-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!cart.length) {
    showToast("Giỏ hàng đang trống.");
    checkoutDialog.close();
    return;
  }

  const formElement = event.currentTarget;
  const submitButton = formElement.querySelector('button[type="submit"]');
  const form = new FormData(formElement);
  submitButton.disabled = true;
  submitButton.textContent = "Đang gửi đơn…";
  try {
    const response = await fetch("/api/orders", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.get("name"),
        phone: form.get("phone"),
        address: form.get("address"),
        items: cart.map(line => ({
          productId: line.productId,
          size: line.size,
          quantity: line.quantity
        }))
      })
    });
    let result;
    try {
      result = await response.json();
    } catch (error) {
      throw new Error(response.ok
        ? "Máy chủ đã nhận yêu cầu nhưng phản hồi không đọc được. Vui lòng liên hệ cửa hàng trước khi gửi lại."
        : "Địa chỉ này chưa có API đặt hàng. Hãy mở cửa hàng từ cùng máy chủ với trang quản trị (localhost:3000 khi chạy trên máy cá nhân). Giỏ hàng vẫn được giữ nguyên.");
    }
    if (!response.ok) throw new Error(result.error || "Không thể tạo đơn hàng. Giỏ hàng của bạn vẫn được giữ nguyên.");

    cart = [];
    saveCart();
    renderCart();
    checkoutDialog.close();
    formElement.reset();
    showToast(`Đã nhận đơn ${result.orderNumber} · ${formatPrice(result.subtotal)}. Cửa hàng sẽ liên hệ xác nhận.`);
  } catch (error) {
    showToast(error instanceof TypeError
      ? "Không thể kết nối máy chủ đặt hàng. Hãy mở cửa hàng từ cùng máy chủ với trang quản trị (localhost:3000 khi chạy trên máy cá nhân). Giỏ hàng vẫn được giữ; hãy kiểm tra trạng thái đơn trước khi gửi lại."
      : error.message);
  } finally {
    submitButton.disabled = false;
    submitButton.innerHTML = 'Xác nhận đặt hàng <span aria-hidden="true">→</span>';
  }
});

document.querySelectorAll("[data-close-product]").forEach(button => {
  button.addEventListener("click", () => productDialog.close());
});
document.querySelectorAll("[data-close-cart]").forEach(button => {
  button.addEventListener("click", () => cartDialog.close());
});
document.querySelectorAll("[data-close-checkout]").forEach(button => {
  button.addEventListener("click", () => checkoutDialog.close());
});

document.getElementById("cart-lines").addEventListener("click", event => {
  const button = event.target.closest("[data-cart-action]");
  if (button) updateCartLine(Number(button.dataset.cartIndex), button.dataset.cartAction);
});

document.getElementById("cart-empty").addEventListener("click", event => {
  if (event.target.closest("[data-close-cart]")) {
    cartDialog.close();
    document.getElementById("collection").scrollIntoView({ behavior: "smooth" });
  }
});

[
  [productDialog, () => productDialog.close()],
  [cartDialog, () => cartDialog.close()],
  [checkoutDialog, () => checkoutDialog.close()]
].forEach(([dialog, close]) => {
  dialog.addEventListener("click", event => {
    if (event.target === dialog) close();
  });
});
