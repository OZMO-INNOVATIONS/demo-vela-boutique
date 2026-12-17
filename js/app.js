/* ==========================================================================
   VELA BOUTIQUE — INTERACTIVE BOUTIQUE ENGINE (VANILLA JS)
   Handles: Wishlist ("Heart Listing"), Slide-Out Cart Drawer, Quick View,
   Live Search, Shop Filters & Sorting, PDP Variants & Zoom, Checkout &
   Order Tracking, and IntersectionObserver Next-Section Scroll Reveals.
   ========================================================================== */

(() => {
  'use strict';

  document.documentElement.classList.add('has-js');

  const PRODUCTS = window.VELA_PRODUCTS || [];
  const CATEGORIES = window.VELA_CATEGORIES || [];
  const COLLECTIONS = window.VELA_COLLECTIONS || [];
  const IS_ROOT = !window.location.pathname.includes('/pages/');
  const FREE_SHIPPING_THRESHOLD = 350;

  const DISCOUNT_CODES = {
    VELA10: { type: 'percent', value: 10, min: 0 },
    ATELIER15: { type: 'percent', value: 15, min: 500 },
    WELCOME50: { type: 'fixed', value: 50, min: 350 }
  };

  function urlFor(rel) {
    if (!rel) return '';
    if (rel.startsWith('http') || rel.startsWith('#') || rel.startsWith('mailto:')) return rel;
    if (IS_ROOT) return rel;
    if (rel === 'index.html') return '../index.html';
    if (rel.startsWith('pages/')) return rel.replace('pages/', '');
    return '../' + rel;
  }

  function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, (m) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function formatMoney(amount) {
    return '$' + Number(amount || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  function getProductById(id) {
    return PRODUCTS.find((p) => Number(p.id) === Number(id));
  }

  function getProductBySlug(slug) {
    return PRODUCTS.find((p) => p.slug === slug);
  }

  /* ------------------------------------------------------------------------
     PERSISTENT STORE (localStorage)
     ------------------------------------------------------------------------ */
  function readStore(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeStore(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {}
  }

  const State = {
    getWishlist() {
      return readStore('vela_wishlist', []);
    },
    isWished(id) {
      return this.getWishlist().includes(Number(id));
    },
    toggleWish(id) {
      const pid = Number(id);
      const list = this.getWishlist();
      const idx = list.indexOf(pid);
      let added = false;
      if (idx >= 0) {
        list.splice(idx, 1);
      } else {
        list.push(pid);
        added = true;
      }
      writeStore('vela_wishlist', list);
      syncWishlistUI(pid, added);
      return added;
    },
    getCart() {
      return readStore('vela_cart', []);
    },
    addToCart(id, opts = {}) {
      const prod = getProductById(id);
      if (!prod) return;
      const size = opts.size || prod.sizes[0] || 'One Size';
      const color = opts.color || (prod.colors[0] ? prod.colors[0].name : 'Ivory');
      const qty = Math.max(1, Number(opts.qty || 1));
      const cart = this.getCart();
      const existing = cart.find((item) => Number(item.id) === Number(id) && item.size === size && item.color === color);
      if (existing) {
        existing.qty = Math.min(10, existing.qty + qty);
      } else {
        cart.push({ id: Number(id), size, color, qty });
      }
      writeStore('vela_cart', cart);
      syncCartUI();
      return { prod, size, color, qty };
    },
    updateCartQty(index, delta) {
      const cart = this.getCart();
      if (!cart[index]) return;
      cart[index].qty += delta;
      if (cart[index].qty <= 0) cart.splice(index, 1);
      writeStore('vela_cart', cart);
      syncCartUI();
    },
    removeCartItem(index) {
      const cart = this.getCart();
      cart.splice(index, 1);
      writeStore('vela_cart', cart);
      syncCartUI();
    },
    clearCart() {
      writeStore('vela_cart', []);
      syncCartUI();
    },
    getCartTotals(discountCode = '') {
      const cart = this.getCart();
      let subtotal = 0;
      let count = 0;
      const detailed = cart.map((item, idx) => {
        const prod = getProductById(item.id);
        if (!prod) return null;
        const lineTotal = prod.price * item.qty;
        subtotal += lineTotal;
        count += item.qty;
        return { ...item, idx, prod, lineTotal };
      }).filter(Boolean);

      let discount = 0;
      const code = String(discountCode || readStore('vela_discount', '')).trim().toUpperCase();
      const dc = DISCOUNT_CODES[code];
      if (dc && subtotal >= dc.min) {
        discount = dc.type === 'percent' ? Math.round(subtotal * (dc.value / 100)) : Math.min(subtotal, dc.value);
      }
      const afterDiscount = Math.max(0, subtotal - discount);
      const shipping = detailed.length === 0 ? 0 : (afterDiscount >= FREE_SHIPPING_THRESHOLD ? 0 : 25);
      const total = afterDiscount + shipping;
      return { detailed, count, subtotal, discount, code: discount > 0 ? code : '', shipping, total };
    },
    pushRecent(id) {
      const pid = Number(id);
      const list = readStore('vela_recent', []).filter((x) => x !== pid);
      list.unshift(pid);
      writeStore('vela_recent', list.slice(0, 4));
    },
    getRecent() {
      return readStore('vela_recent', []).map(getProductById).filter(Boolean);
    },
    getOrders() {
      return readStore('vela_orders', []);
    },
    saveOrder(order) {
      const orders = this.getOrders();
      orders.unshift(order);
      writeStore('vela_orders', orders);
    },
    getAccount() {
      return readStore('vela_account', null);
    },
    saveAccount(acc) {
      writeStore('vela_account', acc);
    }
  };

  /* ------------------------------------------------------------------------
     TOASTS, GLOBAL DRAWERS & QUICK VIEW MODAL INJECTION
     ------------------------------------------------------------------------ */
  let toastStack, backdrop, cartDrawer, qvModal;

  function ensureOverlays() {
    if (document.getElementById('vela-toast-stack')) return;

    toastStack = document.createElement('div');
    toastStack.id = 'vela-toast-stack';
    toastStack.className = 'toast-stack';
    toastStack.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastStack);

    backdrop = document.createElement('div');
    backdrop.className = 'vela-backdrop';
    backdrop.addEventListener('click', closeAllOverlays);
    document.body.appendChild(backdrop);

    cartDrawer = document.createElement('aside');
    cartDrawer.id = 'vela-cart-drawer';
    cartDrawer.className = 'cart-drawer';
    cartDrawer.setAttribute('aria-label', 'Shopping Bag');
    cartDrawer.innerHTML = `
      <div class="cart-drawer__head">
        <h2 class="heading-sub">Shopping Bag</h2>
        <button type="button" class="header-icon-btn" data-close-drawer aria-label="Close bag">&#10005;</button>
      </div>
      <div class="cart-drawer__shipping">
        <p data-shipping-msg>Complimentary express shipping on orders above $350.</p>
        <div class="shipping-meter"><div class="shipping-meter__fill" data-shipping-bar style="width:0%"></div></div>
      </div>
      <div class="cart-drawer__body" data-drawer-items></div>
      <div class="cart-drawer__footer" data-drawer-footer></div>
    `;
    cartDrawer.querySelector('[data-close-drawer]').addEventListener('click', closeAllOverlays);
    document.body.appendChild(cartDrawer);

    qvModal = document.createElement('div');
    qvModal.id = 'vela-qv-modal';
    qvModal.className = 'qv-modal';
    qvModal.setAttribute('role', 'dialog');
    qvModal.setAttribute('aria-label', 'Quick View');
    qvModal.innerHTML = `<div class="qv-dialog" data-qv-content></div>`;
    qvModal.addEventListener('click', (e) => {
      if (e.target === qvModal) closeAllOverlays();
    });
    document.body.appendChild(qvModal);

    // Header scroll progress bar
    const header = document.querySelector('.site-header');
    if (header && !header.querySelector('.scroll-progress')) {
      const bar = document.createElement('div');
      bar.className = 'scroll-progress';
      header.appendChild(bar);
    }

    // Intercept header bag icon to open slide-out drawer (with direct link to cart.html inside drawer)
    document.querySelectorAll('a[aria-label="Shopping Bag"]').forEach((link) => {
      link.addEventListener('click', (e) => {
        if (window.location.pathname.endsWith('/cart.html')) return;
        e.preventDefault();
        openCartDrawer();
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllOverlays();
        const searchToggle = document.getElementById('search-toggle');
        if (searchToggle) searchToggle.checked = false;
        const navToggle = document.getElementById('nav-drawer-toggle');
        if (navToggle) navToggle.checked = false;
      }
    });
  }

  function showToast(message, linkText = '', linkHref = '') {
    ensureOverlays();
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span>${escapeHtml(message)}</span>${linkText ? `<a href="${urlFor(linkHref)}">${escapeHtml(linkText)}</a>` : ''}`;
    toastStack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'opacity 280ms, transform 280ms';
      setTimeout(() => el.remove(), 300);
    }, 3200);
  }

  function openCartDrawer() {
    ensureOverlays();
    renderCartDrawer();
    backdrop.classList.add('is-open');
    cartDrawer.classList.add('is-open');
  }

  function closeAllOverlays() {
    if (backdrop) backdrop.classList.remove('is-open');
    if (cartDrawer) cartDrawer.classList.remove('is-open');
    if (qvModal) qvModal.classList.remove('is-open');
  }

  /* ------------------------------------------------------------------------
     PRODUCT CARD RENDERER (SHARED ACROSS ALL GRIDS)
     ------------------------------------------------------------------------ */
  function renderProductCardHTML(p) {
    const wished = State.isWished(p.id);
    const pdpUrl = urlFor('pages/product-details.html') + '?item=' + encodeURIComponent(p.slug);
    const img1 = urlFor(p.images[0]);
    const img2 = urlFor(p.images[1] || p.images[0]);
    const discountPct = p.compareAtPrice && p.compareAtPrice > p.price
      ? Math.round(((p.compareAtPrice - p.price) / p.compareAtPrice) * 100)
      : 0;
    const badgeHtml = p.badge
      ? `<span class="badge ${p.badge.includes('New') ? 'badge--champagne' : ''}">${escapeHtml(p.badge)}</span>`
      : '';
    const compareHtml = discountPct > 0
      ? `<span class="price-compare">${formatMoney(p.compareAtPrice)}</span><span class="price-discount">${discountPct}% Off</span>`
      : '';
    const swatches = (p.colors || []).map((c, idx) =>
      `<span class="swatch-dot ${idx === 0 ? 'is-selected' : ''}" style="background-color:${c.hex}" title="${escapeHtml(c.name)}"></span>`
    ).join('');

    return `
      <article class="product-card" data-product-id="${p.id}">
        <div class="product-card__media">
          <div class="product-card__badges">${badgeHtml}</div>
          <button type="button" class="wish-btn ${wished ? 'is-active' : ''}" data-wish-id="${p.id}" aria-pressed="${wished}" aria-label="Save ${escapeHtml(p.name)} to wishlist">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7-4.4-9.2-8.4C1.2 9.1 2.7 5.5 6.2 5.2c2-.2 3.8.9 5.8 3.1 2-2.2 3.8-3.3 5.8-3.1 3.5.3 5 3.9 3.4 6.9-2.2 4-9.2 8.4-9.2 8.4Z"/></svg>
          </button>
          <a href="${pdpUrl}" class="product-card__link" aria-label="View ${escapeHtml(p.name)}">
            <img src="${img1}" alt="${escapeHtml(p.name)}" class="product-card__img product-card__img--primary" loading="lazy">
            <img src="${img2}" alt="${escapeHtml(p.name)} alternate view" class="product-card__img product-card__img--secondary" loading="lazy">
          </a>
          <div class="product-card__actions">
            <button type="button" class="product-card__action-btn" data-qv-id="${p.id}">Quick View</button>
            <button type="button" class="product-card__action-btn" data-add-id="${p.id}">Add to Bag</button>
          </div>
        </div>
        <div class="product-card__info">
          <span class="product-card__meta">${escapeHtml(p.categoryLabel)}</span>
          <a href="${pdpUrl}" class="product-card__title">${escapeHtml(p.name)}</a>
          <div class="product-card__price-row">
            <span class="price-current">${formatMoney(p.price)}</span>
            ${compareHtml}
          </div>
          <div class="swatch-row">${swatches}</div>
        </div>
      </article>
    `;
  }

  /* ------------------------------------------------------------------------
     SYNC BADGES, WISHLIST HEARTS & CART DRAWER
     ------------------------------------------------------------------------ */
  function syncHeaderBadges() {
    const wishCount = State.getWishlist().length;
    const bagCount = State.getCartTotals().count;

    document.querySelectorAll('a[aria-label="Wishlist"] .header-badge').forEach((b) => {
      b.textContent = wishCount;
      b.setAttribute('data-count', wishCount);
    });
    document.querySelectorAll('a[aria-label="Shopping Bag"] .header-badge').forEach((b) => {
      b.textContent = bagCount;
      b.setAttribute('data-count', bagCount);
    });
  }

  function syncWishlistUI(changedId, added) {
    syncHeaderBadges();
    if (changedId !== undefined) {
      document.querySelectorAll(`[data-wish-id="${changedId}"]`).forEach((btn) => {
        btn.classList.toggle('is-active', added);
        btn.setAttribute('aria-pressed', String(added));
        if (added) {
          btn.classList.remove('is-heart-popped');
          void btn.offsetWidth;
          btn.classList.add('is-heart-popped');
        }
      });
    }
    if (document.body.classList.contains('page-wishlist')) {
      renderWishlistPage();
    }
  }

  function syncCartUI() {
    syncHeaderBadges();
    renderCartDrawer();
    if (document.body.classList.contains('page-cart')) {
      renderCartPage();
    }
    if (document.body.classList.contains('page-checkout')) {
      renderCheckoutPage();
    }
  }

  function renderCartDrawer() {
    if (!cartDrawer) return;
    const { detailed, subtotal } = State.getCartTotals();
    const msgEl = cartDrawer.querySelector('[data-shipping-msg]');
    const barEl = cartDrawer.querySelector('[data-shipping-bar]');
    const bodyEl = cartDrawer.querySelector('[data-drawer-items]');
    const footEl = cartDrawer.querySelector('[data-drawer-footer]');

    const pct = Math.min(100, Math.round((subtotal / FREE_SHIPPING_THRESHOLD) * 100));
    barEl.style.width = pct + '%';
    if (subtotal >= FREE_SHIPPING_THRESHOLD) {
      msgEl.textContent = 'You have unlocked Complimentary Atelier Express Shipping.';
    } else if (subtotal === 0) {
      msgEl.textContent = `Complimentary express shipping on orders above $${FREE_SHIPPING_THRESHOLD}.`;
    } else {
      msgEl.textContent = `Add ${formatMoney(FREE_SHIPPING_THRESHOLD - subtotal)} more for complimentary express shipping.`;
    }

    if (detailed.length === 0) {
      bodyEl.innerHTML = `
        <div class="empty-state" style="margin-top:24px">
          <span class="eyebrow">Empty Bag</span>
          <h3 class="heading-sub">Your Shopping Bag is Empty</h3>
          <p class="muted-copy">Discover curated silk silhouettes and contemporary heritage pieces.</p>
          <a href="${urlFor('pages/new-arrivals.html')}" class="btn btn--primary btn--sm">Explore New Arrivals</a>
        </div>
      `;
      footEl.innerHTML = '';
      return;
    }

    bodyEl.innerHTML = detailed.map((item) => `
      <div class="drawer-item">
        <img src="${urlFor(item.prod.images[0])}" alt="${escapeHtml(item.prod.name)}">
        <div style="display:grid;gap:6px">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:start">
            <a href="${urlFor('pages/product-details.html')}?item=${encodeURIComponent(item.prod.slug)}" style="font-family:var(--font-serif);font-size:1.08rem;line-height:1.25">${escapeHtml(item.prod.name)}</a>
            <button type="button" data-cart-remove="${item.idx}" style="font-size:0.85rem;color:var(--text-muted)" aria-label="Remove item">&#10005;</button>
          </div>
          <p class="muted-copy" style="font-size:0.78rem">${escapeHtml(item.color)} · Size ${escapeHtml(item.size)}</p>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px">
            <div class="qty-control" style="height:34px">
              <button type="button" data-cart-dec="${item.idx}" style="width:28px" aria-label="Decrease quantity">&minus;</button>
              <span style="min-width:24px">${item.qty}</span>
              <button type="button" data-cart-inc="${item.idx}" style="width:28px" aria-label="Increase quantity">+</button>
            </div>
            <strong>${formatMoney(item.lineTotal)}</strong>
          </div>
        </div>
      </div>
    `).join('');

    footEl.innerHTML = `
      <div class="summary-line"><span>Subtotal</span><strong>${formatMoney(subtotal)}</strong></div>
      <p class="muted-copy" style="font-size:0.75rem">Taxes and promotional codes calculated at checkout.</p>
      <a href="${urlFor('pages/checkout.html')}" class="btn btn--primary" style="width:100%">Proceed to Checkout</a>
      <a href="${urlFor('pages/cart.html')}" class="btn btn--outline btn--sm" style="width:100%">View Full Bag</a>
    `;
  }

  /* ------------------------------------------------------------------------
     QUICK VIEW MODAL
     ------------------------------------------------------------------------ */
  function openQuickView(id) {
    const p = getProductById(id);
    if (!p) return;
    ensureOverlays();
    const wished = State.isWished(p.id);
    const pdpUrl = urlFor('pages/product-details.html') + '?item=' + encodeURIComponent(p.slug);
    const discountPct = p.compareAtPrice && p.compareAtPrice > p.price
      ? Math.round(((p.compareAtPrice - p.price) / p.compareAtPrice) * 100)
      : 0;

    let selectedSize = p.sizes[0] || 'One Size';
    let selectedColor = (p.colors[0] && p.colors[0].name) || 'Ivory';

    const content = qvModal.querySelector('[data-qv-content]');
    content.innerHTML = `
      <button type="button" class="header-icon-btn" data-qv-close style="position:absolute;top:14px;right:14px;z-index:5;border:1px solid var(--border-hairline);background:#fff" aria-label="Close Quick View">&#10005;</button>
      <div class="qv-grid">
        <div style="aspect-ratio:3/4;overflow:hidden;border:1px solid var(--border-hairline);background:var(--bg-ivory)">
          <img src="${urlFor(p.images[0])}" alt="${escapeHtml(p.name)}" style="width:100%;height:100%;object-fit:cover">
        </div>
        <div style="display:grid;gap:16px;align-content:start">
          <div>
            <span class="eyebrow">${escapeHtml(p.categoryLabel)} · ${escapeHtml(p.sku)}</span>
            <h2 class="heading-section" style="font-size:2rem;margin-top:6px">${escapeHtml(p.name)}</h2>
            <div class="product-card__price-row" style="margin-top:10px;font-size:1.1rem">
              <span class="price-current">${formatMoney(p.price)}</span>
              ${discountPct > 0 ? `<span class="price-compare">${formatMoney(p.compareAtPrice)}</span><span class="price-discount">${discountPct}% Off</span>` : ''}
            </div>
          </div>
          <p class="lead-copy" style="font-size:0.9375rem">${escapeHtml(p.shortDesc)}</p>
          <div class="field">
            <label>Color: <span data-qv-color-name>${escapeHtml(selectedColor)}</span></label>
            <div class="color-choice-row">
              ${(p.colors || []).map((c, idx) => `
                <button type="button" class="color-swatch-label ${idx === 0 ? 'is-selected' : ''}" style="${idx === 0 ? 'border-color:var(--text-primary);background:var(--bg-ivory)' : ''}" data-qv-color="${escapeHtml(c.name)}">
                  <span class="swatch-dot" style="background:${c.hex}"></span>${escapeHtml(c.name)}
                </button>
              `).join('')}
            </div>
          </div>
          <div class="field">
            <label>Size</label>
            <div class="size-pills">
              ${p.sizes.map((s, idx) => `
                <button type="button" class="size-pill-label ${idx === 0 ? 'is-selected' : ''}" style="${idx === 0 ? 'background:var(--text-primary);color:#fff;border-color:var(--text-primary)' : ''}" data-qv-size="${escapeHtml(s)}">${escapeHtml(s)}</button>
              `).join('')}
            </div>
          </div>
          <div style="display:flex;gap:10px;margin-top:6px">
            <button type="button" class="btn btn--primary" style="flex:1" data-qv-add>Add to Bag</button>
            <button type="button" class="btn btn--subtle ${wished ? 'is-active' : ''}" data-wish-id="${p.id}" style="padding:0 16px" aria-label="Save to Wishlist">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="${wished ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.5"><path d="M12 20.5s-7-4.4-9.2-8.4C1.2 9.1 2.7 5.5 6.2 5.2c2-.2 3.8.9 5.8 3.1 2-2.2 3.8-3.3 5.8-3.1 3.5.3 5 3.9 3.4 6.9-2.2 4-9.2 8.4-9.2 8.4Z"/></svg>
            </button>
          </div>
          <a href="${pdpUrl}" class="link-arrow" style="width:fit-content">View Full Details &rarr;</a>
        </div>
      </div>
    `;

    content.querySelector('[data-qv-close]').addEventListener('click', closeAllOverlays);
    content.querySelectorAll('[data-qv-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedColor = btn.getAttribute('data-qv-color');
        content.querySelector('[data-qv-color-name]').textContent = selectedColor;
        content.querySelectorAll('[data-qv-color]').forEach((b) => {
          b.style.borderColor = 'var(--border-hairline)';
          b.style.background = 'transparent';
        });
        btn.style.borderColor = 'var(--text-primary)';
        btn.style.background = 'var(--bg-ivory)';
      });
    });
    content.querySelectorAll('[data-qv-size]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedSize = btn.getAttribute('data-qv-size');
        content.querySelectorAll('[data-qv-size]').forEach((b) => {
          b.style.background = 'transparent';
          b.style.color = 'var(--text-primary)';
          b.style.borderColor = 'var(--border-strong)';
        });
        btn.style.background = 'var(--text-primary)';
        btn.style.color = '#fff';
        btn.style.borderColor = 'var(--text-primary)';
      });
    });
    content.querySelector('[data-qv-add]').addEventListener('click', () => {
      State.addToCart(p.id, { size: selectedSize, color: selectedColor, qty: 1 });
      closeAllOverlays();
      openCartDrawer();
      showToast(`Added ${p.name} (${selectedSize}) to bag`);
    });

    backdrop.classList.add('is-open');
    qvModal.classList.add('is-open');
  }

  /* ------------------------------------------------------------------------
     GLOBAL CLICK DELEGATION (WISHLIST, QUICK VIEW, ADD TO BAG, CART CONTROLS)
     ------------------------------------------------------------------------ */
  document.addEventListener('click', (e) => {
    const wishBtn = e.target.closest('[data-wish-id]');
    if (wishBtn) {
      e.preventDefault();
      const id = wishBtn.getAttribute('data-wish-id');
      const prod = getProductById(id);
      const added = State.toggleWish(id);
      if (prod) {
        showToast(added ? `Saved "${prod.name}" to Wishlist` : `Removed "${prod.name}" from Wishlist`, added ? 'View Wishlist' : '', 'pages/wishlist.html');
      }
      return;
    }

    const qvBtn = e.target.closest('[data-qv-id]');
    if (qvBtn) {
      e.preventDefault();
      openQuickView(qvBtn.getAttribute('data-qv-id'));
      return;
    }

    const addBtn = e.target.closest('[data-add-id]');
    if (addBtn) {
      e.preventDefault();
      const id = addBtn.getAttribute('data-add-id');
      const res = State.addToCart(id);
      if (res) {
        addBtn.classList.remove('is-bag-confirmed');
        void addBtn.offsetWidth;
        addBtn.classList.add('is-bag-confirmed');
        openCartDrawer();
        showToast(`Added "${res.prod.name}" to bag`);
      }
      return;
    }

    const incBtn = e.target.closest('[data-cart-inc]');
    if (incBtn) {
      State.updateCartQty(Number(incBtn.getAttribute('data-cart-inc')), 1);
      return;
    }

    const decBtn = e.target.closest('[data-cart-dec]');
    if (decBtn) {
      State.updateCartQty(Number(decBtn.getAttribute('data-cart-dec')), -1);
      return;
    }

    const remBtn = e.target.closest('[data-cart-remove]');
    if (remBtn) {
      State.removeCartItem(Number(remBtn.getAttribute('data-cart-remove')));
      return;
    }
  });

  /* ------------------------------------------------------------------------
     NEXT-SECTION SCROLL REVEALS, PARALLAX & SCROLL PROGRESS
     ------------------------------------------------------------------------ */
  function initScrollAndAnimations() {
    const revealEls = document.querySelectorAll('[data-reveal], [data-stagger]');
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.08, rootMargin: '0px 0px -36px 0px' });
      revealEls.forEach((el) => io.observe(el));
    } else {
      revealEls.forEach((el) => el.classList.add('is-visible'));
    }

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const heroImg = document.querySelector('.hero__img');
    let ticking = false;

    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const doc = document.documentElement;
        const max = Math.max(1, doc.scrollHeight - window.innerHeight);
        const pct = Math.min(1, Math.max(0, window.scrollY / max));
        doc.style.setProperty('--scroll-progress', pct.toFixed(4));
        if (!reduced && heroImg && window.scrollY < window.innerHeight) {
          heroImg.style.transform = `translate3d(0, ${Math.round(window.scrollY * 0.14)}px, 0) scale(1.03)`;
        }
        ticking = false;
      });
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* ------------------------------------------------------------------------
     LIVE SEARCH OVERLAY
     ------------------------------------------------------------------------ */
  function initSearchOverlay() {
    const input = document.querySelector('.search-overlay__input');
    const grid = document.querySelector('.search-overlay__body .product-grid');
    if (!input || !grid) return;

    const form = input.closest('form');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const q = input.value.trim();
        window.location.href = urlFor('pages/shop.html') + (q ? '?q=' + encodeURIComponent(q) : '');
      });
    }

    function updateSearch() {
      const q = input.value.trim().toLowerCase();
      let matches = PRODUCTS;
      if (q) {
        matches = PRODUCTS.filter((p) =>
          p.name.toLowerCase().includes(q) ||
          p.categoryLabel.toLowerCase().includes(q) ||
          p.shortDesc.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q)
        );
      }
      if (matches.length === 0) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><span class="eyebrow">No Results</span><p class="lead-copy">No pieces matched "${escapeHtml(q)}". Try "silk", "saree", "blazer", or "kurti".</p></div>`;
      } else {
        grid.innerHTML = matches.slice(0, 4).map(renderProductCardHTML).join('');
      }
    }

    input.addEventListener('input', updateSearch);
    updateSearch();
  }

  /* ------------------------------------------------------------------------
     HOMEPAGE DYNAMIC PRODUCT GRIDS (PRESERVING NON-REPETITIVE ORDER)
     ------------------------------------------------------------------------ */
  function initHomepage() {
    if (!document.body.classList.contains('page-home')) return;
    const naGrid = document.querySelector('[data-home-new-arrivals]');
    const bsGrid = document.querySelector('[data-home-best-sellers]');
    if (naGrid) naGrid.innerHTML = PRODUCTS.slice(0, 4).map(renderProductCardHTML).join('');
    if (bsGrid) bsGrid.innerHTML = PRODUCTS.slice(4, 8).map(renderProductCardHTML).join('');
  }

  /* ------------------------------------------------------------------------
     SHOP & CATEGORY FILTERING, SORTING & LIVE COUNT
     ------------------------------------------------------------------------ */
  function initShopPage() {
    const grid = document.querySelector('[data-shop-grid]');
    if (!grid) return;

    const pageCat = document.body.getAttribute('data-page-category') || 'all';
    const pageFlag = document.body.getAttribute('data-page-flag') || '';
    const countEl = document.querySelector('[data-shop-count]');
    const sortEl = document.getElementById('sort-select');
    const sidebar = document.querySelector('.filter-sidebar');
    const params = new URLSearchParams(window.location.search);
    const searchQuery = (params.get('q') || '').trim().toLowerCase();

    function applyFilters() {
      let list = [...PRODUCTS];

      if (pageCat !== 'all' && pageCat !== 'new-arrivals') {
        list = list.filter((p) => p.category === pageCat);
      } else if (pageCat === 'new-arrivals' || pageFlag === 'new') {
        list = list.filter((p) => p.isNew);
      }
      if (pageFlag === 'best') list = list.filter((p) => p.isBest);
      if (searchQuery) {
        list = list.filter((p) =>
          p.name.toLowerCase().includes(searchQuery) ||
          p.categoryLabel.toLowerCase().includes(searchQuery) ||
          p.shortDesc.toLowerCase().includes(searchQuery)
        );
      }

      if (sidebar) {
        const checkedCols = [...sidebar.querySelectorAll('[data-filter-collection]:checked')].map((i) => i.value);
        if (checkedCols.length) list = list.filter((p) => checkedCols.includes(p.collection));

        const checkedSizes = [...sidebar.querySelectorAll('[data-filter-size]:checked')].map((i) => i.value);
        if (checkedSizes.length) list = list.filter((p) => checkedSizes.some((s) => p.sizes.includes(s)));

        const checkedColors = [...sidebar.querySelectorAll('[data-filter-color]:checked')].map((i) => i.value.toLowerCase());
        if (checkedColors.length) {
          list = list.filter((p) => p.colors.some((c) => checkedColors.some((kw) => c.name.toLowerCase().includes(kw))));
        }

        const priceRadio = sidebar.querySelector('[data-filter-price]:checked');
        if (priceRadio) {
          const val = priceRadio.value;
          if (val === 'under-350') list = list.filter((p) => p.price < 350);
          else if (val === '350-600') list = list.filter((p) => p.price >= 350 && p.price <= 600);
          else if (val === 'above-600') list = list.filter((p) => p.price > 600);
        }

        const onlyNew = sidebar.querySelector('[data-filter-flag="new"]:checked');
        const onlyBest = sidebar.querySelector('[data-filter-flag="best"]:checked');
        if (onlyNew) list = list.filter((p) => p.isNew);
        if (onlyBest) list = list.filter((p) => p.isBest);
      }

      const sortVal = sortEl ? sortEl.value : 'featured';
      if (sortVal === 'price-asc') list.sort((a, b) => a.price - b.price);
      else if (sortVal === 'price-desc') list.sort((a, b) => b.price - a.price);
      else if (sortVal === 'newest') list.sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.id - a.id);
      else if (sortVal === 'best') list.sort((a, b) => Number(b.isBest) - Number(a.isBest));

      if (countEl) {
        countEl.textContent = searchQuery
          ? `Showing ${list.length} Results for "${searchQuery}"`
          : `Showing ${list.length} Curated ${list.length === 1 ? 'Piece' : 'Pieces'}`;
      }

      if (list.length === 0) {
        grid.innerHTML = `
          <div class="empty-state" style="grid-column:1/-1">
            <span class="eyebrow">No Matching Pieces</span>
            <h3 class="heading-sub">Refine Your Selection</h3>
            <p class="muted-copy">No garments match your current combination of filters.</p>
            <button type="button" class="btn btn--outline btn--sm" data-reset-filters>Clear All Filters</button>
          </div>
        `;
        const resetBtn = grid.querySelector('[data-reset-filters]');
        if (resetBtn) {
          resetBtn.addEventListener('click', () => {
            if (sidebar) sidebar.querySelectorAll('input').forEach((i) => { i.checked = false; });
            if (sortEl) sortEl.value = 'featured';
            applyFilters();
          });
        }
      } else {
        grid.innerHTML = list.map(renderProductCardHTML).join('');
      }
    }

    if (sidebar) sidebar.addEventListener('change', applyFilters);
    if (sortEl) sortEl.addEventListener('change', applyFilters);
    applyFilters();
  }

  /* ------------------------------------------------------------------------
     PRODUCT DETAILS PAGE (GALLERY, ZOOM, VARIANTS, RELATED, RECENT)
     ------------------------------------------------------------------------ */
  function initProductDetailsPage() {
    if (!document.body.classList.contains('page-pdp')) return;
    const params = new URLSearchParams(window.location.search);
    const slug = params.get('item');
    const prod = getProductBySlug(slug) || PRODUCTS[3];
    State.pushRecent(prod.id);

    const breadcrumbCat = document.querySelector('[data-pdp-cat-link]');
    const breadcrumbName = document.querySelector('[data-pdp-crumb]');
    if (breadcrumbCat) {
      breadcrumbCat.textContent = prod.categoryLabel;
      breadcrumbCat.href = urlFor('pages/' + prod.catFile);
    }
    if (breadcrumbName) breadcrumbName.textContent = prod.name;

    const skuEl = document.querySelector('[data-pdp-sku]');
    const titleEl = document.querySelector('[data-pdp-title]');
    const priceEl = document.querySelector('[data-pdp-price]');
    const descEl = document.querySelector('[data-pdp-desc]');
    const detailsEl = document.querySelector('[data-pdp-details]');
    const fabricEl = document.querySelector('[data-pdp-fabric]');
    if (skuEl) skuEl.textContent = `${prod.categoryLabel} · SKU ${prod.sku}`;
    if (titleEl) titleEl.textContent = prod.name;
    if (descEl) descEl.textContent = prod.description;
    if (detailsEl) detailsEl.textContent = prod.fitNotes;
    if (fabricEl) fabricEl.textContent = prod.fabricCare;

    if (priceEl) {
      const pct = prod.compareAtPrice && prod.compareAtPrice > prod.price
        ? Math.round(((prod.compareAtPrice - prod.price) / prod.compareAtPrice) * 100)
        : 0;
      priceEl.innerHTML = `
        <span class="price-current">${formatMoney(prod.price)}</span>
        ${pct > 0 ? `<span class="price-compare">${formatMoney(prod.compareAtPrice)}</span><span class="price-discount">${pct}% Off</span>` : ''}
      `;
    }

    // Gallery stage & thumbnails
    const thumbsWrap = document.querySelector('[data-pdp-thumbs]');
    const stageWrap = document.querySelector('[data-pdp-stage]');
    if (thumbsWrap && stageWrap) {
      const imgs = prod.images.length ? prod.images : ['assets/images/categories/cat-dresses.jpg'];
      stageWrap.innerHTML = `<img src="${urlFor(imgs[0])}" alt="${escapeHtml(prod.name)}" class="pdp-stage__img" style="opacity:1">`;
      const mainImg = stageWrap.querySelector('img');
      thumbsWrap.innerHTML = imgs.map((src, i) => `
        <button type="button" class="pdp-thumb-label" style="${i === 0 ? 'opacity:1;border-color:var(--text-primary)' : ''}" data-thumb-src="${urlFor(src)}">
          <img src="${urlFor(src)}" alt="${escapeHtml(prod.name)} view ${i + 1}">
        </button>
      `).join('');

      thumbsWrap.querySelectorAll('[data-thumb-src]').forEach((btn) => {
        btn.addEventListener('click', () => {
          mainImg.src = btn.getAttribute('data-thumb-src');
          thumbsWrap.querySelectorAll('[data-thumb-src]').forEach((b) => {
            b.style.opacity = '0.62';
            b.style.borderColor = 'var(--border-hairline)';
          });
          btn.style.opacity = '1';
          btn.style.borderColor = 'var(--text-primary)';
        });
      });

      stageWrap.classList.add('pdp-main-zoom');
      stageWrap.addEventListener('click', () => stageWrap.classList.toggle('is-zoomed'));
      stageWrap.addEventListener('mousemove', (e) => {
        if (!stageWrap.classList.contains('is-zoomed')) return;
        const rect = stageWrap.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * 100;
        const y = ((e.clientY - rect.top) / rect.height) * 100;
        mainImg.style.transformOrigin = `${x}% ${y}%`;
      });
    }

    // Color & Size selection
    let selectedColor = (prod.colors[0] && prod.colors[0].name) || 'Ivory';
    let selectedSize = prod.sizes[0] || 'One Size';
    let qty = 1;

    const colorWrap = document.querySelector('[data-pdp-colors]');
    if (colorWrap) {
      colorWrap.innerHTML = (prod.colors || []).map((c, i) => `
        <button type="button" class="color-swatch-label" style="${i === 0 ? 'border-color:var(--text-primary);background:var(--bg-ivory)' : ''}" data-sel-color="${escapeHtml(c.name)}">
          <span class="swatch-dot" style="background:${c.hex}"></span> ${escapeHtml(c.name)}
        </button>
      `).join('');
      colorWrap.addEventListener('click', (e) => {
        const b = e.target.closest('[data-sel-color]');
        if (!b) return;
        selectedColor = b.getAttribute('data-sel-color');
        colorWrap.querySelectorAll('[data-sel-color]').forEach((x) => {
          x.style.borderColor = 'var(--border-hairline)';
          x.style.background = 'transparent';
        });
        b.style.borderColor = 'var(--text-primary)';
        b.style.background = 'var(--bg-ivory)';
      });
    }

    const sizeWrap = document.querySelector('[data-pdp-sizes]');
    if (sizeWrap) {
      sizeWrap.innerHTML = prod.sizes.map((s, i) => `
        <button type="button" class="size-pill-label" style="${i === 0 ? 'background:var(--text-primary);color:#fff;border-color:var(--text-primary)' : ''}" data-sel-size="${escapeHtml(s)}">${escapeHtml(s)}</button>
      `).join('');
      sizeWrap.addEventListener('click', (e) => {
        const b = e.target.closest('[data-sel-size]');
        if (!b) return;
        selectedSize = b.getAttribute('data-sel-size');
        sizeWrap.querySelectorAll('[data-sel-size]').forEach((x) => {
          x.style.background = 'transparent';
          x.style.color = 'var(--text-primary)';
          x.style.borderColor = 'var(--border-strong)';
        });
        b.style.background = 'var(--text-primary)';
        b.style.color = '#fff';
        b.style.borderColor = 'var(--text-primary)';
      });
    }

    const qtyVal = document.querySelector('[data-pdp-qty-val]');
    const qtyDec = document.querySelector('[data-pdp-qty-dec]');
    const qtyInc = document.querySelector('[data-pdp-qty-inc]');
    if (qtyDec && qtyInc && qtyVal) {
      qtyDec.addEventListener('click', () => { qty = Math.max(1, qty - 1); qtyVal.textContent = qty; });
      qtyInc.addEventListener('click', () => { qty = Math.min(10, qty + 1); qtyVal.textContent = qty; });
    }

    const addBtn = document.querySelector('[data-pdp-add]');
    if (addBtn) {
      addBtn.addEventListener('click', (e) => {
        e.preventDefault();
        State.addToCart(prod.id, { size: selectedSize, color: selectedColor, qty });
        openCartDrawer();
        showToast(`Added "${prod.name}" (${selectedSize}) to bag`);
      });
    }

    const buyBtn = document.querySelector('[data-pdp-buy]');
    if (buyBtn) {
      buyBtn.addEventListener('click', (e) => {
        e.preventDefault();
        State.addToCart(prod.id, { size: selectedSize, color: selectedColor, qty });
        window.location.href = urlFor('pages/checkout.html');
      });
    }

    const pdpWishBtn = document.querySelector('[data-pdp-wish]');
    if (pdpWishBtn) {
      pdpWishBtn.setAttribute('data-wish-id', prod.id);
      pdpWishBtn.classList.toggle('is-active', State.isWished(prod.id));
    }

    // Related & Recently Viewed
    const relatedGrid = document.querySelector('[data-pdp-related]');
    if (relatedGrid) {
      const rel = PRODUCTS.filter((p) => p.id !== prod.id && (p.category === prod.category || p.collection === prod.collection)).slice(0, 4);
      relatedGrid.innerHTML = (rel.length ? rel : PRODUCTS.slice(0, 4)).map(renderProductCardHTML).join('');
    }
    const recentGrid = document.querySelector('[data-pdp-recent]');
    if (recentGrid) {
      const rec = State.getRecent().filter((p) => p.id !== prod.id);
      recentGrid.innerHTML = (rec.length ? rec : PRODUCTS.slice(4, 8)).map(renderProductCardHTML).join('');
    }
  }

  /* ------------------------------------------------------------------------
     WISHLIST, CART, CHECKOUT, ACCOUNT & TRACKING PAGES
     ------------------------------------------------------------------------ */
  function renderWishlistPage() {
    const container = document.querySelector('[data-wishlist-container]');
    if (!container) return;
    const items = State.getWishlist().map(getProductById).filter(Boolean);
    if (items.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <span class="eyebrow">Personal Curation</span>
          <h2 class="heading-section">Your Wishlist is Empty</h2>
          <p class="lead-copy">Tap the heart icon on any silhouette across VELA Boutique to save your favorites here.</p>
          <a href="${urlFor('pages/shop.html')}" class="btn btn--primary">Explore Boutique</a>
        </div>
      `;
      return;
    }
    container.innerHTML = `
      <div class="product-grid">${items.map(renderProductCardHTML).join('')}</div>
    `;
  }

  function renderCartPage() {
    const listEl = document.querySelector('[data-cart-items]');
    const summaryEl = document.querySelector('[data-cart-summary]');
    if (!listEl || !summaryEl) return;

    const { detailed, subtotal, discount, code, shipping, total } = State.getCartTotals();
    if (detailed.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <span class="eyebrow">Shopping Bag</span>
          <h2 class="heading-section">Your Bag is Currently Empty</h2>
          <p class="lead-copy">Discover seasonal silk silhouettes and heritage drapes in New Arrivals.</p>
          <a href="${urlFor('pages/new-arrivals.html')}" class="btn btn--primary">Shop New Arrivals</a>
        </div>
      `;
      summaryEl.innerHTML = `
        <h2 class="heading-sub">Order Summary</h2>
        <div class="summary-line"><span>Subtotal</span><span>$0</span></div>
        <div class="summary-line summary-line--total"><span>Estimated Total</span><span>$0</span></div>
        <a href="${urlFor('pages/shop.html')}" class="btn btn--outline" style="width:100%">Browse Collection</a>
      `;
      return;
    }

    listEl.innerHTML = detailed.map((item) => `
      <div class="cart-item">
        <img src="${urlFor(item.prod.images[0])}" alt="${escapeHtml(item.prod.name)}" class="cart-item__img">
        <div style="display:grid;gap:6px">
          <span class="eyebrow">${escapeHtml(item.prod.categoryLabel)}</span>
          <a href="${urlFor('pages/product-details.html')}?item=${encodeURIComponent(item.prod.slug)}" class="heading-sub">${escapeHtml(item.prod.name)}</a>
          <p class="muted-copy">Color: ${escapeHtml(item.color)} · Size: ${escapeHtml(item.size)}</p>
          <div class="qty-control" style="width:fit-content;margin-top:8px">
            <button type="button" data-cart-dec="${item.idx}" aria-label="Decrease quantity">&minus;</button>
            <span>${item.qty}</span>
            <button type="button" data-cart-inc="${item.idx}" aria-label="Increase quantity">+</button>
          </div>
        </div>
        <div style="text-align:right">
          <p class="price-current">${formatMoney(item.lineTotal)}</p>
          <button type="button" data-cart-remove="${item.idx}" class="muted-copy" style="font-size:0.75rem;margin-top:8px;text-decoration:underline">Remove</button>
        </div>
      </div>
    `).join('');

    summaryEl.innerHTML = `
      <h2 class="heading-sub">Order Summary</h2>
      <div class="summary-line"><span>Subtotal</span><span>${formatMoney(subtotal)}</span></div>
      ${discount > 0 ? `<div class="summary-line" style="color:var(--accent-dark)"><span>Privilege Code (${code})</span><span>&minus;${formatMoney(discount)}</span></div>` : ''}
      <div class="summary-line"><span>Express Atelier Shipping</span><span>${shipping === 0 ? 'Complimentary' : formatMoney(shipping)}</span></div>
      <form data-discount-form style="display:flex;gap:8px;margin-top:6px">
        <input type="text" class="input" name="code" placeholder="Promo code (e.g. VELA10)" value="${escapeHtml(code)}" style="padding:10px 12px;font-size:0.85rem">
        <button type="submit" class="btn btn--subtle btn--sm">Apply</button>
      </form>
      <div class="summary-line summary-line--total"><span>Estimated Total</span><span>${formatMoney(total)}</span></div>
      <a href="${urlFor('pages/checkout.html')}" class="btn btn--primary" style="width:100%">Proceed to Checkout</a>
      <a href="${urlFor('pages/shop.html')}" class="btn btn--outline" style="width:100%">Continue Shopping</a>
    `;

    const dcForm = summaryEl.querySelector('[data-discount-form]');
    dcForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = dcForm.code.value.trim().toUpperCase();
      if (!val) {
        writeStore('vela_discount', '');
        renderCartPage();
        return;
      }
      const rule = DISCOUNT_CODES[val];
      if (!rule) {
        showToast('Invalid code. Try VELA10 or ATELIER15.');
        return;
      }
      if (subtotal < rule.min) {
        showToast(`Code ${val} requires a minimum order of ${formatMoney(rule.min)}.`);
        return;
      }
      writeStore('vela_discount', val);
      showToast(`Code ${val} applied.`);
      renderCartPage();
    });
  }

  function renderCheckoutPage() {
    const summaryEl = document.querySelector('[data-checkout-summary]');
    const formEl = document.querySelector('[data-checkout-form]');
    if (!summaryEl) return;

    const { detailed, subtotal, discount, code, shipping, total } = State.getCartTotals();
    if (detailed.length === 0) {
      summaryEl.innerHTML = `
        <h2 class="heading-sub">Bag Summary</h2>
        <p class="muted-copy">Your bag is empty. Add pieces before placing a simulated boutique order.</p>
        <a href="${urlFor('pages/shop.html')}" class="btn btn--outline btn--sm">Explore Boutique</a>
      `;
    } else {
      summaryEl.innerHTML = `
        <h2 class="heading-sub">Bag Summary (${detailed.reduce((s, x) => s + x.qty, 0)} Pieces)</h2>
        ${detailed.map((i) => `<div class="summary-line"><span>${escapeHtml(i.prod.name)} (${escapeHtml(i.size)} × ${i.qty})</span><span>${formatMoney(i.lineTotal)}</span></div>`).join('')}
        ${discount > 0 ? `<div class="summary-line" style="color:var(--accent-dark)"><span>Privilege (${code})</span><span>&minus;${formatMoney(discount)}</span></div>` : ''}
        <div class="summary-line"><span>Express Delivery</span><span>${shipping === 0 ? 'Complimentary' : formatMoney(shipping)}</span></div>
        <div class="summary-line summary-line--total"><span>Total</span><span>${formatMoney(total)}</span></div>
      `;
    }

    if (formEl && !formEl.dataset.bound) {
      formEl.dataset.bound = '1';
      formEl.addEventListener('submit', (e) => {
        e.preventDefault();
        const current = State.getCartTotals();
        if (current.detailed.length === 0) {
          showToast('Your shopping bag is empty.');
          return;
        }
        const name = formEl.querySelector('#co-name').value.trim();
        const email = formEl.querySelector('#co-email').value.trim();
        const addr = formEl.querySelector('#co-addr').value.trim();
        const city = formEl.querySelector('#co-city').value.trim();
        if (!name || !email || !addr || !city) {
          showToast('Please complete your contact and delivery address.');
          return;
        }
        const orderNumber = 'VL-2026-' + Math.floor(100000 + Math.random() * 900000);
        State.saveOrder({
          orderNumber,
          name,
          email,
          address: `${addr}, ${city}`,
          items: current.detailed.map((i) => ({ name: i.prod.name, size: i.size, color: i.color, qty: i.qty, total: i.lineTotal })),
          total: current.total,
          status: 'Confirmed',
          date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        });
        State.clearCart();
        writeStore('vela_discount', '');
        window.location.href = urlFor('pages/tracking.html') + '?order=' + encodeURIComponent(orderNumber);
      });
    }
  }

  function initTrackingPage() {
    if (!document.body.classList.contains('page-tracking')) return;
    const params = new URLSearchParams(window.location.search);
    const ref = (params.get('order') || '').trim().toUpperCase();
    const form = document.querySelector('[data-tracking-form]');
    const card = document.querySelector('[data-tracking-result]');

    function showOrder(orderNum) {
      const orders = State.getOrders();
      const found = orders.find((o) => o.orderNumber.toUpperCase() === orderNum);
      if (!found && !orderNum) return;
      if (found && card) {
        card.innerHTML = `
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;align-items:center">
            <div><span class="eyebrow">Order Confirmed · ${escapeHtml(found.date)}</span><h2 class="heading-sub">${escapeHtml(found.orderNumber)}</h2></div>
            <span class="status-pill">${escapeHtml(found.status)} · ${formatMoney(found.total)}</span>
          </div>
          <p class="muted-copy" style="margin-top:12px">Delivering to ${escapeHtml(found.name)} — ${escapeHtml(found.address)}</p>
          <div class="timeline">
            <div class="timeline-step is-done"><span class="eyebrow">Step 01</span><strong>Order Confirmed</strong><span class="muted-copy">${escapeHtml(found.date)}</span></div>
            <div class="timeline-step is-current"><span class="eyebrow">Step 02</span><strong>Atelier Preparation</strong><span class="muted-copy">Quality &amp; Steam Check</span></div>
            <div class="timeline-step"><span class="eyebrow">Step 03</span><strong>Dispatched</strong><span class="muted-copy">Express Courier</span></div>
            <div class="timeline-step"><span class="eyebrow">Step 04</span><strong>Delivered</strong><span class="muted-copy">2–4 Business Days</span></div>
          </div>
        `;
      }
    }

    if (ref) {
      const input = document.getElementById('trk-num');
      if (input) input.value = ref;
      showOrder(ref);
    }
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const val = document.getElementById('trk-num').value.trim().toUpperCase();
        showOrder(val);
      });
    }
  }

  function initAccountPage() {
    if (!document.body.classList.contains('page-account')) return;
    const tbody = document.querySelector('[data-account-orders]');
    const orders = State.getOrders();
    if (tbody && orders.length > 0) {
      tbody.innerHTML = orders.map((o) => `
        <tr>
          <td>${escapeHtml(o.orderNumber)}</td>
          <td>${escapeHtml(o.date)}</td>
          <td>${o.items.map((i) => escapeHtml(i.name)).join(', ')}</td>
          <td>${formatMoney(o.total)}</td>
          <td><span class="status-pill">${escapeHtml(o.status)}</span></td>
          <td><a href="${urlFor('pages/tracking.html')}?order=${encodeURIComponent(o.orderNumber)}" style="text-decoration:underline">Track</a></td>
        </tr>
      `).join('');
    }

    const signForm = document.querySelector('[data-account-signin]');
    const regForm = document.querySelector('[data-account-register]');
    const profName = document.querySelector('[data-account-name]');
    const saved = State.getAccount();
    if (saved && profName) profName.textContent = saved.name;

    if (signForm) {
      signForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const email = signForm.querySelector('input[type="email"]').value.trim() || 'client@velaboutique.example';
        const name = email.split('@')[0].replace(/[._]/g, ' ');
        State.saveAccount({ name, email });
        if (profName) profName.textContent = name;
        const dashTab = document.getElementById('tab-dashboard');
        if (dashTab) dashTab.checked = true;
        showToast('Signed in to VELA Client Portal');
      });
    }
    if (regForm) {
      regForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const inputs = regForm.querySelectorAll('input');
        const name = `${inputs[0].value.trim()} ${inputs[1].value.trim()}`.trim() || 'VELA Client';
        const email = inputs[2].value.trim();
        State.saveAccount({ name, email });
        if (profName) profName.textContent = name;
        const dashTab = document.getElementById('tab-dashboard');
        if (dashTab) dashTab.checked = true;
        showToast('Private Client Profile created');
      });
    }
  }

  function initForms() {
    document.querySelectorAll('.newsletter-form').forEach((form) => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const input = form.querySelector('input[type="email"]');
        if (!input || !input.value.trim()) return;
        showToast('Welcome to the VELA Boutique Private List.');
        input.value = '';
      });
    });

    const contactForm = document.querySelector('[data-contact-form]');
    if (contactForm) {
      contactForm.addEventListener('submit', (e) => {
        e.preventDefault();
        showToast('Thank you. Our Client Concierge will respond within 24 hours.');
        contactForm.reset();
      });
    }
  }

  /* ------------------------------------------------------------------------
     BOOT
     ------------------------------------------------------------------------ */
  document.addEventListener('DOMContentLoaded', () => {
    ensureOverlays();
    initHomepage();
    initShopPage();
    initProductDetailsPage();
    renderWishlistPage();
    renderCartPage();
    renderCheckoutPage();
    initTrackingPage();
    initAccountPage();
    initSearchOverlay();
    initForms();
    syncHeaderBadges();
    initScrollAndAnimations();
  });
})();
