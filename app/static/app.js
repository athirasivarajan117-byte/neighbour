/* NeighbourCraft SPA Frontend */

const state = {
  meta: { categories: [], locations: [], valid_transitions: {} },
  users: [],
  currentUser: null,
  activeMode: "customer",
  pendingBookServiceId: null,
  activeView: "browse",
  filters: {
    category: "all",
    location: "all",
    q: "",
    sort: "rating",
  },
  providerFilters: {
    category: "all",
    location: "all",
    q: "",
  },
  bookingStatusFilter: "all",
  services: [],
  providers: [],
  bookings: [],
  myListings: [],
};

function canProvide(user = state.currentUser) {
  return Boolean(user && (user.role === "provider" || user.role === "both"));
}

// ---------- Helpers ----------
function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function tomorrowISO() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().split("T")[0];
}

function formatStatus(status) {
  return String(status || "").replaceAll("_", " ");
}

function renderStars(rating) {
  const r = Number(rating || 0);
  if (!r) return "New";
  return `★ ${r.toFixed(1)}`;
}

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (state.currentUser) {
    headers["X-User-Id"] = String(state.currentUser.id);
  }
  const resp = await fetch(path, { ...options, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.detail || `Request failed (${resp.status})`);
  }
  return data;
}

function showToast(message, type = "default") {
  const container = document.getElementById("toastContainer");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function openModal(title, htmlContent) {
  document.getElementById("modalTitle").textContent = title;
  document.getElementById("modalBody").innerHTML = htmlContent;
  document.getElementById("modalOverlay").classList.remove("hidden");
}

function closeModal() {
  document.getElementById("modalOverlay").classList.add("hidden");
  document.getElementById("modalBody").innerHTML = "";
}

// ---------- Initialization ----------
async function init() {
  bindStaticEvents();
  await loadMeta();
  await loadUsers();
  await refreshActiveView();
}

function bindStaticEvents() {
  document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  document.getElementById("modalOverlay").addEventListener("click", (e) => {
    if (e.target.id === "modalOverlay") closeModal();
  });

  document.querySelector(".brand").addEventListener("click", () => switchView("browse"));

  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  document.getElementById("profileSwitcher").addEventListener("change", async (e) => {
    const raw = e.target.value;
    if (!raw) {
      await logoutUser();
      return;
    }
    const id = Number(raw);
    const chosen = state.users.find((u) => u.id === id);
    if (chosen) {
      await setActiveUser(chosen, `Switched profile to ${chosen.name} (${chosen.role})`);
    }
  });

  document.getElementById("loginBtn").addEventListener("click", () => openLoginModal());
  document.getElementById("newProfileBtn").addEventListener("click", () => openCreateProfileModal());
  document.getElementById("logoutBtn").addEventListener("click", () => logoutUser());
  document.getElementById("openCreateServiceBtn").addEventListener("click", () => openServiceFormModal());

  let searchTimer = null;
  document.getElementById("searchInput").addEventListener("input", (e) => {
    state.filters.q = e.target.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadServices, 180);
  });

  document.getElementById("locationFilter").addEventListener("change", (e) => {
    state.filters.location = e.target.value;
    loadServices();
  });

  document.getElementById("sortFilter").addEventListener("change", (e) => {
    state.filters.sort = e.target.value;
    loadServices();
  });

  document.getElementById("clearFiltersBtn").addEventListener("click", () => {
    state.filters = { category: "all", location: "all", q: "", sort: "rating" };
    document.getElementById("searchInput").value = "";
    document.getElementById("locationFilter").value = "all";
    document.getElementById("sortFilter").value = "rating";
    renderCategoryPills();
    loadServices();
  });

  let provSearchTimer = null;
  document.getElementById("providerSearchInput").addEventListener("input", (e) => {
    state.providerFilters.q = e.target.value.trim();
    clearTimeout(provSearchTimer);
    provSearchTimer = setTimeout(loadProvidersView, 180);
  });
  document.getElementById("providerCategoryFilter").addEventListener("change", (e) => {
    state.providerFilters.category = e.target.value;
    loadProvidersView();
  });
  document.getElementById("providerLocationFilter").addEventListener("change", (e) => {
    state.providerFilters.location = e.target.value;
    loadProvidersView();
  });
  document.getElementById("clearProviderFiltersBtn").addEventListener("click", () => {
    state.providerFilters = { category: "all", location: "all", q: "" };
    document.getElementById("providerSearchInput").value = "";
    document.getElementById("providerCategoryFilter").value = "all";
    document.getElementById("providerLocationFilter").value = "all";
    loadProvidersView();
  });
}

async function loadMeta() {
  const data = await api("/api/meta");
  state.meta = data;
  renderCategoryPills();

  const locOptions =
    `<option value="all">All Locations</option>` +
    data.locations.map((loc) => `<option value="${escapeHtml(loc)}">${escapeHtml(loc)}</option>`).join("");
  document.getElementById("locationFilter").innerHTML = locOptions;
  document.getElementById("providerLocationFilter").innerHTML = locOptions;

  const catOptions =
    `<option value="all">All Service Categories</option>` +
    data.categories.map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join("");
  document.getElementById("providerCategoryFilter").innerHTML = catOptions;
}

async function loadUsers(preferId = null) {
  const data = await api("/api/users");
  state.users = data.users;
  state.providers = data.users.filter((u) => u.role === "provider" || u.role === "both");

  const savedId = preferId !== null ? preferId : Number(localStorage.getItem("neighbourcraft_user_id") || 0);
  const prevId = state.currentUser?.id || null;
  state.currentUser = savedId ? state.users.find((u) => u.id === savedId) || null : null;

  if (state.currentUser) {
    localStorage.setItem("neighbourcraft_user_id", String(state.currentUser.id));
    const savedMode = localStorage.getItem("neighbourcraft_mode");
    if (prevId !== state.currentUser.id) {
      state.activeMode = canProvide(state.currentUser)
        ? savedMode && (savedMode === "customer" || savedMode === "provider") && preferId === null
          ? savedMode
          : state.currentUser.role === "provider"
          ? "provider"
          : "customer"
        : "customer";
    } else if (!canProvide(state.currentUser)) {
      state.activeMode = "customer";
    }
    localStorage.setItem("neighbourcraft_mode", state.activeMode);
  } else {
    state.activeMode = "customer";
    localStorage.removeItem("neighbourcraft_user_id");
    localStorage.removeItem("neighbourcraft_mode");
  }

  renderProfileSwitcher();
  renderRoleBanner();
  updateNavForRole();
  await loadBookingsCount();
}

async function setActiveUser(user, toastMessage = null) {
  state.currentUser = user;
  state.activeMode = user.role === "provider" ? "provider" : "customer";
  localStorage.setItem("neighbourcraft_user_id", String(user.id));
  localStorage.setItem("neighbourcraft_mode", state.activeMode);
  renderProfileSwitcher();
  renderRoleBanner();
  updateNavForRole();
  await loadBookingsCount();
  await refreshActiveView();
  if (toastMessage) showToast(toastMessage, "success");
}

async function switchMode(mode) {
  if (!state.currentUser) {
    openLoginModal();
    return;
  }
  if (mode === "provider" && !canProvide(state.currentUser)) {
    openBecomeProviderModal();
    return;
  }
  state.activeMode = mode;
  localStorage.setItem("neighbourcraft_mode", mode);
  state.bookingStatusFilter = "all";
  renderRoleBanner();
  updateNavForRole();
  await loadBookingsCount();
  await refreshActiveView();
  showToast(`Switched to ${mode === "provider" ? "Provider" : "Customer"} mode.`, "success");
}

async function logoutUser() {
  state.currentUser = null;
  state.activeMode = "customer";
  state.bookings = [];
  state.pendingBookServiceId = null;
  localStorage.removeItem("neighbourcraft_user_id");
  localStorage.removeItem("neighbourcraft_mode");
  renderProfileSwitcher();
  renderRoleBanner();
  updateNavForRole();
  await loadBookingsCount();
  await refreshActiveView();
  showToast("Logged out. Browsing as guest.", "default");
}

function renderProfileSwitcher() {
  const sel = document.getElementById("profileSwitcher");
  const customers = state.users.filter((u) => u.role === "customer");
  const providers = state.users.filter((u) => u.role === "provider" || u.role === "both");

  const buildOpts = (list) =>
    list
      .map(
        (u) =>
          `<option value="${u.id}" ${state.currentUser && u.id === state.currentUser.id ? "selected" : ""}>${escapeHtml(u.name)} (${escapeHtml(u.location || "Local")})</option>`
      )
      .join("");

  sel.innerHTML = `
    <option value="" ${!state.currentUser ? "selected" : ""}>Guest (Not Logged In)</option>
    <optgroup label="Customers">${buildOpts(customers)}</optgroup>
    <optgroup label="Service Providers">${buildOpts(providers)}</optgroup>
  `;

  document.getElementById("logoutBtn").classList.toggle("hidden", !state.currentUser);
  document.getElementById("loginBtn").textContent = state.currentUser ? "Switch Account" : "Login";
}

function renderRoleBanner() {
  const el = document.getElementById("roleBanner");
  const u = state.currentUser;
  if (!u) {
    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <span class="role-chip customer">Guest</span>
        <strong>Not signed in</strong>
        <span class="muted">Find providers for any service, or log in to book or offer services.</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm btn-primary" onclick="openLoginModal()">Login</button>
        <button class="btn btn-sm btn-secondary" onclick="openCreateProfileModal('both')">Register</button>
      </div>
    `;
    return;
  }

  const isProviderMode = state.activeMode === "provider" && canProvide(u);
  const desc = isProviderMode
    ? `Provider Mode (${escapeHtml(u.specialty || "Specialist")}): manage your service listings and slot customers who booked you.`
    : `Customer Mode: find providers for any needed service, book time slots, and leave reviews.`;

  const modeSwitcher = canProvide(u)
    ? `<div class="mode-toggle" role="group" aria-label="Operating mode">
         <button type="button" class="mode-btn ${!isProviderMode ? "active" : ""}" onclick="switchMode('customer')">Customer Mode</button>
         <button type="button" class="mode-btn ${isProviderMode ? "active" : ""}" onclick="switchMode('provider')">Provider Mode</button>
       </div>`
    : `<button type="button" class="btn btn-sm btn-secondary" onclick="switchMode('provider')">Switch to Provider Mode</button>`;

  el.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
      <span class="role-chip ${isProviderMode ? "provider" : "customer"}">${isProviderMode ? "Provider Mode" : "Customer Mode"}</span>
      <strong>${escapeHtml(u.name)}</strong>
      <span class="muted">${desc}</span>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      ${modeSwitcher}
      ${
        isProviderMode
          ? `<button class="btn btn-sm btn-primary" onclick="switchView('bookings')">Customer Slots</button>
             <button class="btn btn-sm btn-secondary" onclick="switchView('listings')">My Listings</button>`
          : `<button class="btn btn-sm btn-secondary" onclick="switchView('providers')">Find Provider</button>
             <button class="btn btn-sm btn-secondary" onclick="switchView('bookings')">My Bookings</button>`
      }
    </div>
  `;
}

function updateNavForRole() {
  const showListings = Boolean(state.currentUser && canProvide(state.currentUser) && state.activeMode === "provider");
  const listingsTab = document.getElementById("listingsTab");
  listingsTab.classList.toggle("hidden", !showListings);
  if (!showListings && state.activeView === "listings") {
    switchView("browse");
  }
}

async function switchView(viewName) {
  state.activeView = viewName;
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === viewName);
  });
  document.querySelectorAll(".view").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `view-${viewName}`);
  });
  await refreshActiveView();
}

async function refreshActiveView() {
  if (state.activeView === "browse") await loadServices();
  if (state.activeView === "providers") await loadProvidersView();
  if (state.activeView === "bookings") await loadBookingsView();
  if (state.activeView === "listings") await loadMyListingsView();
  if (state.activeView === "profile") renderProfileView();
}

// ---------- Browse Services ----------
function renderCategoryPills() {
  const wrap = document.getElementById("categoryPills");
  const cats = ["all", ...state.meta.categories];
  wrap.innerHTML = cats
    .map(
      (cat) =>
        `<button class="pill ${state.filters.category === cat ? "active" : ""}" data-cat="${escapeHtml(cat)}">${
          cat === "all" ? "All Categories" : escapeHtml(cat)
        }</button>`
    )
    .join("");

  wrap.querySelectorAll(".pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.filters.category = pill.dataset.cat;
      renderCategoryPills();
      loadServices();
    });
  });
}

async function loadServices() {
  const params = new URLSearchParams();
  if (state.filters.category !== "all") params.set("category", state.filters.category);
  if (state.filters.location !== "all") params.set("location", state.filters.location);
  if (state.filters.q) params.set("q", state.filters.q);
  if (state.filters.sort) params.set("sort", state.filters.sort);

  const data = await api(`/api/services?${params.toString()}`);
  state.services = data.services;
  renderServicesGrid();
}

function renderServicesGrid() {
  const grid = document.getElementById("servicesGrid");
  document.getElementById("servicesCount").textContent = `${state.services.length} listing${state.services.length === 1 ? "" : "s"} found`;

  if (!state.services.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No matching services found. Try clearing your category or location filters.</div>`;
    return;
  }

  grid.innerHTML = state.services
    .map((s) => {
      const ratingLabel = s.review_count > 0 ? `${renderStars(s.avg_rating)} (${s.review_count})` : "No reviews yet";
      const isOwn = Boolean(state.currentUser && s.provider_id === state.currentUser.id);
      const bookBtn = !state.currentUser
        ? `<button class="btn btn-primary btn-sm" onclick="openBookingModal(${s.id})">Login to Book</button>`
        : isOwn
        ? `<button class="btn btn-secondary btn-sm" onclick="switchMode('provider');switchView('listings')">Your Listing</button>`
        : `<button class="btn btn-primary btn-sm" onclick="openBookingModal(${s.id})">Request Booking</button>`;
      return `
        <article class="card service-card">
          <div class="card-top">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <span class="tag tag-cat">${escapeHtml(s.category)}</span>
              <span class="tag">📍 ${escapeHtml(s.location)}</span>
            </div>
            <div class="price-tag">₹${Number(s.price).toFixed(0)}<span class="price-unit">/${escapeHtml(s.price_unit)}</span></div>
          </div>
          <h3 class="card-title">${escapeHtml(s.title)}</h3>
          <p class="card-desc">${escapeHtml(s.description)}</p>
          <div class="meta-row">
            <span>🕒 ${escapeHtml(s.availability)}</span>
          </div>
          <div class="provider-mini">
            <div>
              <strong>${escapeHtml(s.provider_name)}</strong>
              <div class="muted" style="font-size:0.78rem;">${escapeHtml(s.provider_specialty)} · ${s.provider_experience_years} yrs exp</div>
            </div>
            <span class="rating-badge">${ratingLabel}</span>
          </div>
          <div class="card-actions">
            <button class="btn btn-secondary btn-sm" onclick="openServiceDetailModal(${s.id})">Details & Reviews</button>
            ${bookBtn}
          </div>
        </article>
      `;
    })
    .join("");
}

// ---------- Service Detail & Booking Modals ----------
async function openServiceDetailModal(serviceId) {
  const data = await api(`/api/services/${serviceId}`);
  const s = data.service;
  const reviewsHtml = s.reviews.length
    ? s.reviews
        .map(
          (r) => `
        <div class="review-item">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${escapeHtml(r.customer_name)}</strong>
            <span class="rating-badge">${renderStars(r.rating)}</span>
          </div>
          <p style="margin:4px 0 0;font-size:0.9rem;">${escapeHtml(r.comment || "Rated without comment.")}</p>
        </div>
      `
        )
        .join("")
    : `<p class="muted">No reviews yet for this service.</p>`;

  openModal(
    s.title,
    `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <span class="tag tag-cat">${escapeHtml(s.category)}</span>
          <span class="tag">📍 ${escapeHtml(s.location)}</span>
          <span class="tag">🕒 ${escapeHtml(s.availability)}</span>
        </div>
        <div class="price-tag">₹${Number(s.price).toFixed(0)} <span class="price-unit">/ ${escapeHtml(s.price_unit)}</span></div>
      </div>
      <p>${escapeHtml(s.description)}</p>
      <div class="note-box" style="margin:14px 0;">
        <strong>Provider:</strong> ${escapeHtml(s.provider_name)} (${escapeHtml(s.provider_specialty)}, ${s.provider_experience_years} yrs exp)<br/>
        <span class="muted">${escapeHtml(s.provider_bio)}</span><br/>
        <span class="muted">Phone: ${escapeHtml(s.provider_phone || "Not listed")}</span>
      </div>
      <h4 style="margin:16px 0 8px;">Customer Reviews (${s.review_count})</h4>
      <div>${reviewsHtml}</div>
      <div style="margin-top:18px;display:flex;justify-content:flex-end;gap:8px;">
        <button class="btn btn-secondary" onclick="closeModal()">Close</button>
        ${
          state.currentUser && s.provider_id === state.currentUser.id
            ? `<button class="btn btn-primary" onclick="closeModal();switchMode('provider');switchView('listings')">Manage Your Listing</button>`
            : `<button class="btn btn-primary" onclick="openBookingModal(${s.id})">${
                !state.currentUser ? "Login to Book This Service" : "Book This Service"
              }</button>`
        }
      </div>
    `
  );
}

async function openBookingModal(serviceId) {
  const s = state.services.find((x) => x.id === serviceId) || (await api(`/api/services/${serviceId}`)).service;
  if (!state.currentUser) {
    state.pendingBookServiceId = serviceId;
    openLoginModal({ reason: `Log in to request "${s.title}".` });
    return;
  }

  if (s.provider_id === state.currentUser.id) {
    showToast("This is your own service listing. Choose another provider's service to book.", "error");
    return;
  }

  openModal(
    `Request Booking — ${s.title}`,
    `
      <form id="bookingForm">
        <div class="note-box" style="margin-bottom:14px;">
          <strong>${escapeHtml(s.provider_name)}</strong> · ${escapeHtml(s.category)} · <strong>₹${Number(s.price).toFixed(0)}/${escapeHtml(s.price_unit)}</strong><br/>
          <span class="muted">Availability: ${escapeHtml(s.availability)}</span>
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label for="bookDate">Preferred Date</label>
            <input id="bookDate" class="input" type="date" value="${tomorrowISO()}" required />
          </div>
          <div class="form-group">
            <label for="bookTime">Preferred Time</label>
            <input id="bookTime" class="input" type="time" value="10:00" required />
          </div>
        </div>
        <div class="form-group">
          <label for="bookAddress">Service Address</label>
          <input id="bookAddress" class="input" type="text" placeholder="House/Street & Locality, Kerala" value="${escapeHtml(state.currentUser.location ? `Near Main Road, ${state.currentUser.location}, Kerala` : "")}" required />
        </div>
        <div class="form-group">
          <label for="bookNotes">Job Details / Notes for Provider</label>
          <textarea id="bookNotes" class="textarea" rows="3" placeholder="Describe the issue, tutoring topic, or access instructions..."></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Submit Booking Request</button>
        </div>
      </form>
    `
  );

  document.getElementById("bookingForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/bookings", {
        method: "POST",
        body: JSON.stringify({
          service_id: serviceId,
          scheduled_date: document.getElementById("bookDate").value,
          scheduled_time: document.getElementById("bookTime").value,
          address: document.getElementById("bookAddress").value,
          notes: document.getElementById("bookNotes").value,
        }),
      });
      closeModal();
      await loadBookingsCount();
      showToast("Booking request submitted! Status: Pending.", "success");
      switchView("bookings");
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

// ---------- Providers Directory ----------
async function loadProvidersView() {
  const params = new URLSearchParams({ role: "provider" });
  if (state.providerFilters.category !== "all") params.set("category", state.providerFilters.category);
  if (state.providerFilters.location !== "all") params.set("location", state.providerFilters.location);
  if (state.providerFilters.q) params.set("q", state.providerFilters.q);

  const data = await api(`/api/users?${params.toString()}`);
  state.providers = data.users;
  const grid = document.getElementById("providersGrid");
  if (!state.providers.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No providers match your filters. Try clearing your category or location filters.</div>`;
    return;
  }
  grid.innerHTML = state.providers
    .map((p) => {
      const ratingText = p.review_count > 0 ? `${renderStars(p.avg_rating)} (${p.review_count} reviews)` : "New Provider";
      const isSelf = Boolean(state.currentUser && p.id === state.currentUser.id);
      const catsHtml = (p.service_categories || [])
        .map((c) => `<span class="tag tag-cat">${escapeHtml(c)}</span>`)
        .join("");
      return `
        <article class="card">
          <div class="card-top">
            <div>
              <h3 class="card-title">${escapeHtml(p.name)} ${isSelf ? `<span class="tag">You</span>` : ""}</h3>
              <div class="muted">${escapeHtml(p.specialty)} · ${p.experience_years} yrs exp</div>
            </div>
            <span class="rating-badge">${ratingText}</span>
          </div>
          ${catsHtml ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">${catsHtml}</div>` : ""}
          <p class="card-desc">${escapeHtml(p.bio || "Reliable local service specialist.")}</p>
          <div class="meta-row">
            <span>📍 ${escapeHtml(p.location || "Local")}</span>
            <span>📞 ${escapeHtml(p.phone || "N/A")}</span>
            <span>🛠 ${p.active_services_count} active listing${p.active_services_count === 1 ? "" : "s"}</span>
          </div>
          <div class="card-actions">
            <button class="btn btn-primary btn-sm" onclick="openProviderProfileModal(${p.id})">${
              isSelf ? "View Your Profile" : "View & Book Services"
            }</button>
          </div>
        </article>
      `;
    })
    .join("");
}

async function openProviderProfileModal(providerId) {
  const data = await api(`/api/users/${providerId}`);
  const p = data.user;
  const listingsHtml = p.services?.length
    ? p.services
        .filter((s) => s.is_active)
        .map(
          (s) => `
          <div class="note-box" style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px;">
            <div>
              <strong>${escapeHtml(s.title)}</strong>
              <div class="muted" style="font-size:0.8rem;">${escapeHtml(s.category)} · ${escapeHtml(s.location)} · ₹${Number(s.price).toFixed(0)}/${escapeHtml(s.price_unit)}</div>
            </div>
            <button class="btn btn-primary btn-sm" onclick="openBookingModal(${s.id})">Book</button>
          </div>
        `
        )
        .join("")
    : `<p class="muted">No active listings right now.</p>`;

  const reviewsHtml = p.reviews?.length
    ? p.reviews
        .map(
          (r) => `
        <div class="review-item">
          <div style="display:flex;justify-content:space-between;">
            <strong>${escapeHtml(r.customer_name)}</strong>
            <span class="rating-badge">${renderStars(r.rating)}</span>
          </div>
          <div class="muted" style="font-size:0.78rem;">${escapeHtml(r.service_title)}</div>
          <p style="margin:4px 0 0;font-size:0.88rem;">${escapeHtml(r.comment)}</p>
        </div>
      `
        )
        .join("")
    : `<p class="muted">No reviews yet.</p>`;

  openModal(
    `${p.name} — ${p.specialty}`,
    `
      <div class="meta-row" style="margin-bottom:10px;">
        <span>📍 ${escapeHtml(p.location)}</span>
        <span>📞 ${escapeHtml(p.phone || "N/A")}</span>
        <span>🏅 ${p.experience_years} yrs experience</span>
        <span>${p.review_count ? `${renderStars(p.avg_rating)} (${p.review_count})` : "New Provider"}</span>
      </div>
      <p>${escapeHtml(p.bio)}</p>
      <h4 style="margin:16px 0 8px;">Active Services</h4>
      ${listingsHtml}
      <h4 style="margin:16px 0 8px;">Recent Reviews</h4>
      ${reviewsHtml}
    `
  );
}

// ---------- Bookings View ----------
async function loadBookingsCount() {
  const badge = document.getElementById("pendingBadge");
  if (!state.currentUser) {
    badge.textContent = "0";
    badge.classList.add("hidden");
    return;
  }
  const asRole = canProvide(state.currentUser) && state.activeMode === "provider" ? "provider" : "customer";
  const data = await api(`/api/bookings?as_role=${asRole}`);
  state.bookings = data.bookings;
  const actionCount = state.bookings.filter((b) =>
    asRole === "provider" ? b.status === "pending" : b.status === "pending" || b.status === "accepted"
  ).length;
  badge.textContent = String(actionCount);
  badge.classList.toggle("hidden", actionCount === 0);
}

async function loadBookingsView() {
  const modeSwitchWrap = document.getElementById("bookingsModeSwitch");
  const slotSummaryWrap = document.getElementById("providerSlotSummary");
  if (!state.currentUser) {
    modeSwitchWrap.innerHTML = "";
    slotSummaryWrap.innerHTML = "";
    document.getElementById("bookingsHeading").textContent = "My Bookings";
    document.getElementById("bookingsSubheading").textContent = "Sign in to view your bookings or manage customer slots.";
    document.getElementById("bookingStatusPills").innerHTML = "";
    document.getElementById("bookingsList").innerHTML = `
      <div class="empty-state">
        <p style="margin-top:0;">You are currently browsing as a guest.</p>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          <button class="btn btn-primary" onclick="openLoginModal()">Login</button>
          <button class="btn btn-secondary" onclick="openCreateProfileModal('both')">Register Account</button>
        </div>
      </div>
    `;
    return;
  }

  const isProviderMode = canProvide(state.currentUser) && state.activeMode === "provider";
  modeSwitchWrap.innerHTML = canProvide(state.currentUser)
    ? `<div class="mode-toggle">
         <button type="button" class="mode-btn ${!isProviderMode ? "active" : ""}" onclick="switchMode('customer')">Booked by Me (Customer)</button>
         <button type="button" class="mode-btn ${isProviderMode ? "active" : ""}" onclick="switchMode('provider')">My Customer Slots (Provider)</button>
       </div>`
    : "";

  document.getElementById("bookingsHeading").textContent = isProviderMode
    ? "Customer Bookings & Slot Schedule"
    : "My Service Bookings";
  document.getElementById("bookingsSubheading").textContent = isProviderMode
    ? "Review customer requests, assign or reschedule their time slot, and update job progress."
    : "Track your booking slots, cancel pending requests, or review completed services.";

  const data = await api(`/api/bookings?as_role=${isProviderMode ? "provider" : "customer"}`);
  state.bookings = data.bookings;

  if (isProviderMode) {
    const slotted = state.bookings.filter((b) => b.status === "accepted" || b.status === "in_progress");
    slotSummaryWrap.innerHTML = slotted.length
      ? `<div class="slot-summary">
           <strong>Upcoming Slotted Customers (${slotted.length}):</strong>
           ${slotted
             .slice(0, 4)
             .map(
               (b) =>
                 `<span class="tag" style="margin-left:6px;">📅 ${escapeHtml(b.scheduled_date)} ${escapeHtml(b.scheduled_time)} · ${escapeHtml(b.customer_name)}</span>`
             )
             .join("")}
         </div>`
      : `<div class="slot-summary">No confirmed customer slots yet. Accept a pending request below to slot a customer.</div>`;
  } else {
    slotSummaryWrap.innerHTML = "";
  }

  renderBookingStatusPills();
  renderBookingsList();
  await loadBookingsCount();
}

function renderBookingStatusPills() {
  const statuses = ["all", "pending", "accepted", "in_progress", "completed", "rejected", "cancelled"];
  const counts = { all: state.bookings.length };
  for (const b of state.bookings) {
    counts[b.status] = (counts[b.status] || 0) + 1;
  }

  const wrap = document.getElementById("bookingStatusPills");
  wrap.innerHTML = statuses
    .map(
      (st) => `
      <button class="pill ${state.bookingStatusFilter === st ? "active" : ""}" data-status="${st}">
        ${st === "all" ? "All" : formatStatus(st).replace(/\b\w/g, (c) => c.toUpperCase())} (${counts[st] || 0})
      </button>
    `
    )
    .join("");

  wrap.querySelectorAll(".pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.bookingStatusFilter = pill.dataset.status;
      renderBookingStatusPills();
      renderBookingsList();
    });
  });
}

function renderBookingsList() {
  const list = document.getElementById("bookingsList");
  const filtered =
    state.bookingStatusFilter === "all"
      ? state.bookings
      : state.bookings.filter((b) => b.status === state.bookingStatusFilter);

  if (!filtered.length) {
    list.innerHTML = `<div class="empty-state">No bookings in this status yet.</div>`;
    return;
  }

  const isProvider = canProvide(state.currentUser) && state.activeMode === "provider";

  list.innerHTML = filtered
    .map((b) => {
      const actionBtns = buildBookingActionButtons(b, isProvider);
      const trackingBlock = buildTrackingBlock(b, isProvider);
      const reviewBlock = b.has_review
        ? `<div class="note-box"><strong>Your Rating:</strong> ${renderStars(b.review_rating)} — "${escapeHtml(b.review_comment)}"</div>`
        : "";

      return `
        <article class="card">
          <div class="booking-card-grid">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
                <span class="status-badge status-${b.status}">${escapeHtml(formatStatus(b.status))}</span>
                <span class="tag tag-cat">${escapeHtml(b.service_category)}</span>
                <span class="muted">Booking #${b.id}</span>
              </div>
              <h3 class="card-title">${escapeHtml(b.service_title)}</h3>
              <div class="meta-row" style="margin-top:6px;">
                <span>📅 ${escapeHtml(b.scheduled_date)} at ${escapeHtml(b.scheduled_time)}</span>
                <span>₹ ${Number(b.service_price).toFixed(0)}/${escapeHtml(b.service_price_unit)}</span>
                <span>📍 ${escapeHtml(b.address)}</span>
              </div>
              <div class="meta-row" style="margin-top:4px;">
                ${
                  isProvider
                    ? `<span>👤 Customer: <strong>${escapeHtml(b.customer_name)}</strong> (${escapeHtml(b.customer_phone || b.customer_email)})</span>`
                    : `<span>🛠 Provider: <strong>${escapeHtml(b.provider_name)}</strong> (${escapeHtml(b.provider_specialty)}, ${escapeHtml(b.provider_phone || "N/A")})</span>`
                }
              </div>
            </div>
            <div class="card-actions" style="justify-content:flex-end;">
              ${actionBtns}
            </div>
          </div>
          ${trackingBlock}
          ${b.notes ? `<div class="note-box"><strong>Customer Note:</strong> ${escapeHtml(b.notes)}</div>` : ""}
          ${b.provider_note ? `<div class="note-box"><strong>Provider Update:</strong> ${escapeHtml(b.provider_note)}</div>` : ""}
          ${reviewBlock}
        </article>
      `;
    })
    .join("");
}

function buildTrackingBlock(b, isProvider) {
  if (b.status !== "accepted" && b.status !== "in_progress") return "";

  const stages = [
    { key: "scheduled", label: "1. Scheduled" },
    { key: "on_the_way", label: "2. On the Way" },
    { key: "nearby", label: "3. Nearby" },
    { key: "arrived", label: "4. Arrived" },
  ];
  const stageKey = b.tracking_stage || "scheduled";
  const currentIdx = Math.max(0, stages.findIndex((s) => s.key === stageKey));

  const stepsHtml = stages
    .map((st, idx) => {
      const cls = idx < currentIdx ? "done" : idx === currentIdx ? "current" : "";
      return `<div class="tracker-step ${cls}">${st.label}</div>`;
    })
    .join("");

  const etaText =
    stageKey === "arrived"
      ? "✅ Provider Arrived"
      : b.eta_minutes !== null && b.eta_minutes !== undefined
      ? `⏱ ETA ~${b.eta_minutes} min${b.eta_minutes === 1 ? "" : "s"}`
      : "Awaiting departure";

  const currentLocText = b.provider_current_location
    ? escapeHtml(b.provider_current_location)
    : escapeHtml(b.provider_location || "Base location");

  const updatedLabel = b.tracking_updated_at
    ? `Updated ${escapeHtml(String(b.tracking_updated_at).replace("T", " ").replace("+00:00", " UTC"))}`
    : "Not dispatched yet";

  return `
    <div class="tracker-box">
      <div class="tracker-head">
        <strong>🚚 Provider Arrival & Location Tracking</strong>
        <span class="eta-pill">${etaText}</span>
      </div>
      <div class="tracker-steps">${stepsHtml}</div>
      <div class="meta-row" style="font-size:0.83rem;">
        <span>📍 <strong>Current Location:</strong> ${currentLocText}</span>
        <span>🏁 <strong>Destination:</strong> ${escapeHtml(b.address)}</span>
        <span class="muted">${updatedLabel}</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${
          isProvider
            ? `<button class="btn btn-primary btn-sm" onclick="openTrackingModal(${b.id})">Update Location / ETA</button>`
            : `<button class="btn btn-secondary btn-sm" onclick="openTrackingDetailsModal(${b.id})">View Route & Details</button>
               <button class="btn btn-ghost btn-sm" onclick="loadBookingsView()">↻ Refresh</button>`
        }
      </div>
    </div>
  `;
}

function openTrackingModal(bookingId) {
  const b = state.bookings.find((x) => x.id === bookingId);
  if (!b) return;
  const currentStage = b.tracking_stage || "scheduled";
  const baseLoc = b.provider_location || state.currentUser?.location || "Kochi";

  openModal(
    `Update Arrival Location — Booking #${b.id}`,
    `
      <form id="trackingForm">
        <div class="note-box" style="margin-bottom:12px;">
          <strong>Customer:</strong> ${escapeHtml(b.customer_name)} · <strong>Destination:</strong> ${escapeHtml(b.address)}
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label for="trackStage">Arrival Stage</label>
            <select id="trackStage" class="select">
              <option value="scheduled" ${currentStage === "scheduled" ? "selected" : ""}>Scheduled (Not started)</option>
              <option value="on_the_way" ${currentStage === "on_the_way" ? "selected" : ""}>On the Way</option>
              <option value="nearby" ${currentStage === "nearby" ? "selected" : ""}>Nearby / Almost There</option>
              <option value="arrived" ${currentStage === "arrived" ? "selected" : ""}>Arrived at Customer Location</option>
            </select>
          </div>
          <div class="form-group">
            <label for="trackEta">ETA (minutes)</label>
            <input id="trackEta" class="input" type="number" min="0" value="${b.eta_minutes ?? 15}" placeholder="15" />
          </div>
        </div>
        <div class="form-group">
          <label for="trackLocation">Current Location / Landmark</label>
          <input id="trackLocation" class="input" type="text" required value="${escapeHtml(b.provider_current_location || `Departed from ${baseLoc}`)}" placeholder="e.g., Crossing Kaloor Junction, Kochi" />
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px;">
          <button type="button" class="btn btn-secondary btn-sm" data-preset="on_the_way|15|Departed from ${escapeHtml(baseLoc)}">Departed (15m)</button>
          <button type="button" class="btn btn-secondary btn-sm" data-preset="nearby|5|Reached main junction near ${escapeHtml(b.address)}">Nearby (5m)</button>
          <button type="button" class="btn btn-success btn-sm" data-preset="arrived|0|Arrived at ${escapeHtml(b.address)}">Arrived (0m)</button>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Location Update</button>
        </div>
      </form>
    `
  );

  document.querySelectorAll("#trackingForm [data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [st, eta, loc] = btn.dataset.preset.split("|");
      document.getElementById("trackStage").value = st;
      document.getElementById("trackEta").value = eta;
      document.getElementById("trackLocation").value = loc;
    });
  });

  document.getElementById("trackingForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api(`/api/bookings/${bookingId}/tracking`, {
        method: "PATCH",
        body: JSON.stringify({
          tracking_stage: document.getElementById("trackStage").value,
          eta_minutes: document.getElementById("trackEta").value,
          provider_current_location: document.getElementById("trackLocation").value,
        }),
      });
      closeModal();
      showToast("Arrival location & ETA updated for customer!", "success");
      await loadBookingsView();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

function openTrackingDetailsModal(bookingId) {
  const b = state.bookings.find((x) => x.id === bookingId);
  if (!b) return;
  const currentLoc = b.provider_current_location || b.provider_location || "Base location";
  const mapQuery = encodeURIComponent(`${currentLoc}, Kerala, India`);
  const destQuery = encodeURIComponent(`${b.address}, Kerala, India`);

  openModal(
    `Provider Tracking — Booking #${b.id}`,
    `
      <div class="note-box" style="margin-bottom:12px;">
        <strong>Provider:</strong> ${escapeHtml(b.provider_name)} (${escapeHtml(b.provider_phone || "N/A")})<br/>
        <strong>Service:</strong> ${escapeHtml(b.service_title)} · <strong>Slot:</strong> ${escapeHtml(b.scheduled_date)} at ${escapeHtml(b.scheduled_time)}
      </div>
      <div class="note-box" style="margin-bottom:12px;">
        <div><strong>1. Starting Locality:</strong> ${escapeHtml(b.provider_location || "Local")}</div>
        <div style="margin-top:6px;"><strong>2. Current Checkpoint:</strong> ${escapeHtml(currentLoc)}</div>
        <div style="margin-top:6px;"><strong>3. Customer Address:</strong> ${escapeHtml(b.address)}</div>
        <div style="margin-top:6px;"><strong>Status:</strong> ${escapeHtml(formatStatus(b.tracking_stage || "scheduled"))} ${
          b.eta_minutes !== null && b.eta_minutes !== undefined ? `(ETA ~${b.eta_minutes} mins)` : ""
        }</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between;align-items:center;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a class="btn btn-secondary btn-sm" href="https://www.openstreetmap.org/search?query=${mapQuery}" target="_blank" rel="noopener">View Checkpoint on Map</a>
          <a class="btn btn-secondary btn-sm" href="https://www.openstreetmap.org/search?query=${destQuery}" target="_blank" rel="noopener">View Destination on Map</a>
        </div>
        <button class="btn btn-primary btn-sm" onclick="closeModal()">Close</button>
      </div>
    `
  );
}

function buildBookingActionButtons(b, isProvider) {
  const btns = [];
  const transitions = b.allowed_transitions || [];

  if (isProvider) {
    if (b.status === "pending" && transitions.includes("accepted")) {
      btns.push(`<button class="btn btn-success btn-sm" onclick="openStatusUpdateModal(${b.id}, 'accepted', 'Accept & Slot Customer')">Accept & Slot</button>`);
    }
    if (b.status === "accepted" && transitions.includes("accepted")) {
      btns.push(`<button class="btn btn-secondary btn-sm" onclick="openStatusUpdateModal(${b.id}, 'accepted', 'Reschedule Customer Slot')">Change Slot</button>`);
    }
    if (transitions.includes("rejected")) {
      btns.push(`<button class="btn btn-danger btn-sm" onclick="openStatusUpdateModal(${b.id}, 'rejected', 'Reject Booking Request')">Reject</button>`);
    }
    if (transitions.includes("in_progress") && b.status !== "in_progress") {
      btns.push(`<button class="btn btn-primary btn-sm" onclick="openStatusUpdateModal(${b.id}, 'in_progress', 'Start Job')">Start Job</button>`);
    }
    if (transitions.includes("completed")) {
      btns.push(`<button class="btn btn-success btn-sm" onclick="openStatusUpdateModal(${b.id}, 'completed', 'Mark Completed')">Mark Completed</button>`);
    }
    if (transitions.includes("cancelled")) {
      btns.push(`<button class="btn btn-secondary btn-sm" onclick="openStatusUpdateModal(${b.id}, 'cancelled', 'Cancel Booking')">Cancel</button>`);
    }
  } else {
    if (transitions.includes("cancelled")) {
      btns.push(`<button class="btn btn-danger btn-sm" onclick="updateBookingStatus(${b.id}, 'cancelled')">Cancel Request</button>`);
    }
    if (b.status === "completed" && !b.has_review) {
      btns.push(`<button class="btn btn-primary btn-sm" onclick="openReviewModal(${b.id}, '${escapeHtml(b.service_title)}')">Leave Review</button>`);
    }
  }
  return btns.join("");
}

function openStatusUpdateModal(bookingId, targetStatus, customTitle = null) {
  const booking = state.bookings.find((x) => x.id === bookingId);
  const label = formatStatus(targetStatus).replace(/\b\w/g, (c) => c.toUpperCase());
  const showSlotEditor = targetStatus === "accepted" || targetStatus === "in_progress";

  openModal(
    customTitle || `Update Booking #${bookingId} → ${label}`,
    `
      <form id="statusUpdateForm">
        ${
          booking
            ? `<div class="note-box" style="margin-bottom:12px;">
                 <strong>Customer:</strong> ${escapeHtml(booking.customer_name)} · <strong>Service:</strong> ${escapeHtml(booking.service_title)}
               </div>`
            : ""
        }
        ${
          showSlotEditor
            ? `<div class="form-grid">
                 <div class="form-group">
                   <label for="slotDateInput">Confirmed Slot Date</label>
                   <input id="slotDateInput" class="input" type="date" value="${escapeHtml(booking?.scheduled_date || tomorrowISO())}" required />
                 </div>
                 <div class="form-group">
                   <label for="slotTimeInput">Confirmed Slot Time</label>
                   <input id="slotTimeInput" class="input" type="time" value="${escapeHtml(booking?.scheduled_time || "10:00")}" required />
                 </div>
               </div>`
            : ""
        }
        <div class="form-group">
          <label for="providerNoteInput">Provider Note (optional)</label>
          <textarea id="providerNoteInput" class="textarea" rows="3" placeholder="e.g., Confirmed slot for 10:00 AM.">${escapeHtml(booking?.provider_note || "")}</textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">${showSlotEditor ? "Save Slot & Confirm" : `Confirm ${escapeHtml(label)}`}</button>
        </div>
      </form>
    `
  );

  document.getElementById("statusUpdateForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const note = document.getElementById("providerNoteInput").value;
    const slotDate = showSlotEditor ? document.getElementById("slotDateInput").value : null;
    const slotTime = showSlotEditor ? document.getElementById("slotTimeInput").value : null;
    await updateBookingStatus(bookingId, targetStatus, note, slotDate, slotTime);
    closeModal();
  });
}

async function updateBookingStatus(bookingId, status, providerNote = null, slotDate = null, slotTime = null) {
  try {
    const payload = { status };
    if (providerNote !== null) payload.provider_note = providerNote;
    if (slotDate !== null) payload.scheduled_date = slotDate;
    if (slotTime !== null) payload.scheduled_time = slotTime;
    await api(`/api/bookings/${bookingId}/status`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    showToast(`Booking #${bookingId} updated (${formatStatus(status)}).`, "success");
    await loadBookingsView();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function openReviewModal(bookingId, serviceTitle) {
  let selectedRating = 5;
  openModal(
    `Review — ${serviceTitle}`,
    `
      <form id="reviewForm">
        <div class="form-group">
          <label>Rating</label>
          <div class="star-picker" id="starPicker">
            ${[1, 2, 3, 4, 5]
              .map((n) => `<button type="button" class="star-btn active" data-val="${n}">★</button>`)
              .join("")}
          </div>
        </div>
        <div class="form-group">
          <label for="reviewComment">Your Review</label>
          <textarea id="reviewComment" class="textarea" rows="3" placeholder="Share how the service went..."></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Submit Review</button>
        </div>
      </form>
    `
  );

  const buttons = document.querySelectorAll("#starPicker .star-btn");
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedRating = Number(btn.dataset.val);
      buttons.forEach((b) => b.classList.toggle("active", Number(b.dataset.val) <= selectedRating));
    });
  });

  document.getElementById("reviewForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/reviews", {
        method: "POST",
        body: JSON.stringify({
          booking_id: bookingId,
          rating: selectedRating,
          comment: document.getElementById("reviewComment").value,
        }),
      });
      closeModal();
      showToast("Thank you! Your review has been published.", "success");
      await loadBookingsView();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

// ---------- Provider Listings View ----------
async function loadMyListingsView() {
  if (!state.currentUser || !canProvide(state.currentUser)) return;
  const data = await api(`/api/services?provider_id=${state.currentUser.id}&include_inactive=true&sort=newest`);
  state.myListings = data.services;

  const grid = document.getElementById("myListingsGrid");
  if (!state.myListings.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">You haven't created any service listings yet. Click "+ Add Service Listing" to get started.</div>`;
    return;
  }

  grid.innerHTML = state.myListings
    .map(
      (s) => `
      <article class="card">
        <div class="card-top">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="tag tag-cat">${escapeHtml(s.category)}</span>
            <span class="status-badge ${s.is_active ? "status-completed" : "status-cancelled"}">${s.is_active ? "Active" : "Paused"}</span>
          </div>
          <div class="price-tag">$${Number(s.price).toFixed(0)}<span class="price-unit">/${escapeHtml(s.price_unit)}</span></div>
        </div>
        <h3 class="card-title">${escapeHtml(s.title)}</h3>
        <p class="card-desc">${escapeHtml(s.description)}</p>
        <div class="meta-row">
          <span>📍 ${escapeHtml(s.location)}</span>
          <span>🕒 ${escapeHtml(s.availability)}</span>
        </div>
        <div class="card-actions">
          <button class="btn btn-secondary btn-sm" onclick="openServiceFormModal(${s.id})">Edit</button>
          <button class="btn btn-secondary btn-sm" onclick="toggleServiceActive(${s.id}, ${s.is_active ? "false" : "true"})">
            ${s.is_active ? "Pause" : "Activate"}
          </button>
          <button class="btn btn-danger btn-sm" onclick="deleteServiceListing(${s.id})">Delete</button>
        </div>
      </article>
    `
    )
    .join("");
}

function openServiceFormModal(serviceId = null) {
  const existing = serviceId ? state.myListings.find((s) => s.id === serviceId) : null;
  const cats = state.meta.categories
    .map((c) => `<option value="${escapeHtml(c)}" ${existing?.category === c ? "selected" : ""}>${escapeHtml(c)}</option>`)
    .join("");
  const locs = state.meta.locations
    .map((l) => `<option value="${escapeHtml(l)}" ${(existing?.location || state.currentUser?.location) === l ? "selected" : ""}>${escapeHtml(l)}</option>`)
    .join("");

  openModal(
    existing ? "Edit Service Listing" : "Create New Service Listing",
    `
      <form id="serviceForm">
        <div class="form-group">
          <label for="svcTitle">Service Title</label>
          <input id="svcTitle" class="input" type="text" required placeholder="e.g., Residential Circuit Inspection & Repair" value="${escapeHtml(existing?.title || "")}" />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label for="svcCategory">Category</label>
            <select id="svcCategory" class="select">${cats}</select>
          </div>
          <div class="form-group">
            <label for="svcLocation">Service Area / Location</label>
            <select id="svcLocation" class="select">${locs}</select>
          </div>
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label for="svcPrice">Rate (₹)</label>
            <input id="svcPrice" class="input" type="number" min="0" step="10" required value="${existing ? Number(existing.price) : 450}" />
          </div>
          <div class="form-group">
            <label for="svcUnit">Unit</label>
            <select id="svcUnit" class="select">
              <option value="hr" ${existing?.price_unit === "hr" ? "selected" : ""}>per hour (hr)</option>
              <option value="visit" ${existing?.price_unit === "visit" ? "selected" : ""}>per visit</option>
              <option value="session" ${existing?.price_unit === "session" ? "selected" : ""}>per session</option>
              <option value="flat" ${existing?.price_unit === "flat" ? "selected" : ""}>flat fee</option>
            </select>
          </div>
        </div>
        <div class="form-group">
          <label for="svcAvailability">Availability</label>
          <input id="svcAvailability" class="input" type="text" value="${escapeHtml(existing?.availability || "Mon-Sat, 9 AM - 6 PM")}" required />
        </div>
        <div class="form-group">
          <label for="svcDesc">Description</label>
          <textarea id="svcDesc" class="textarea" rows="3" required placeholder="Explain what is included, tools brought, or prerequisites...">${escapeHtml(existing?.description || "")}</textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">${existing ? "Save Changes" : "Publish Service"}</button>
        </div>
      </form>
    `
  );

  document.getElementById("serviceForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      title: document.getElementById("svcTitle").value,
      category: document.getElementById("svcCategory").value,
      location: document.getElementById("svcLocation").value,
      price: Number(document.getElementById("svcPrice").value),
      price_unit: document.getElementById("svcUnit").value,
      availability: document.getElementById("svcAvailability").value,
      description: document.getElementById("svcDesc").value,
    };
    try {
      if (existing) {
        await api(`/api/services/${existing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
        showToast("Service listing updated.", "success");
      } else {
        await api("/api/services", { method: "POST", body: JSON.stringify(payload) });
        showToast("New service listing published!", "success");
      }
      closeModal();
      await loadMyListingsView();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

async function toggleServiceActive(serviceId, isActive) {
  try {
    await api(`/api/services/${serviceId}`, {
      method: "PATCH",
      body: JSON.stringify({ is_active: isActive }),
    });
    showToast(`Listing ${isActive ? "activated" : "paused"}.`, "success");
    await loadMyListingsView();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function deleteServiceListing(serviceId) {
  try {
    await api(`/api/services/${serviceId}`, { method: "DELETE" });
    showToast("Listing deleted.", "success");
    await loadMyListingsView();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ---------- Profiles ----------
function renderProfileView() {
  const u = state.currentUser;
  const container = document.getElementById("profileFormContainer");
  if (!u) {
    container.innerHTML = `
      <p class="muted" style="margin-bottom:14px;">Sign in or create an account to view and edit your profile.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-primary" onclick="openLoginModal()">Login</button>
        <button class="btn btn-secondary" onclick="openCreateProfileModal('customer')">Register</button>
      </div>
    `;
    return;
  }
  const isProvider = canProvide(u);
  const locs = state.meta.locations
    .map((l) => `<option value="${escapeHtml(l)}" ${u.location === l ? "selected" : ""}>${escapeHtml(l)}</option>`)
    .join("");

  container.innerHTML = `
    <form id="editProfileForm">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
        <div style="display:flex;align-items:center;gap:10px;">
          <span class="role-chip ${u.role}">${u.role === "both" ? "Customer & Provider" : u.role}</span>
          <span class="muted">${escapeHtml(u.email)}</span>
        </div>
        ${
          !isProvider
            ? `<button type="button" class="btn btn-secondary btn-sm" onclick="openBecomeProviderModal()">Enable Provider Mode</button>`
            : ""
        }
      </div>
      <div class="form-grid">
        <div class="form-group">
          <label for="profName">Full Name</label>
          <input id="profName" class="input" type="text" value="${escapeHtml(u.name)}" required />
        </div>
        <div class="form-group">
          <label for="profPhone">Phone</label>
          <input id="profPhone" class="input" type="text" value="${escapeHtml(u.phone)}" />
        </div>
      </div>
      <div class="form-grid">
        <div class="form-group">
          <label for="profLocation">Neighborhood / Location</label>
          <select id="profLocation" class="select">${locs}</select>
        </div>
        ${
          isProvider
            ? `<div class="form-group">
                 <label for="profSpecialty">Trade / Specialty</label>
                 <input id="profSpecialty" class="input" type="text" value="${escapeHtml(u.specialty)}" />
               </div>`
            : `<div></div>`
        }
      </div>
      ${
        isProvider
          ? `<div class="form-group">
               <label for="profExp">Years of Experience</label>
               <input id="profExp" class="input" type="number" min="0" value="${Number(u.experience_years || 0)}" />
             </div>`
          : ""
      }
      <div class="form-group">
        <label for="profBio">Bio / Notes</label>
        <textarea id="profBio" class="textarea" rows="3">${escapeHtml(u.bio)}</textarea>
      </div>
      <button type="submit" class="btn btn-primary">Save Profile Changes</button>
    </form>
  `;

  document.getElementById("editProfileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      name: document.getElementById("profName").value,
      phone: document.getElementById("profPhone").value,
      location: document.getElementById("profLocation").value,
      bio: document.getElementById("profBio").value,
    };
    if (isProvider) {
      payload.specialty = document.getElementById("profSpecialty").value;
      payload.experience_years = Number(document.getElementById("profExp").value || 0);
    }
    try {
      const res = await api(`/api/users/${u.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      await loadUsers(res.user.id);
      renderProfileView();
      showToast("Profile updated.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

function openBecomeProviderModal() {
  if (!state.currentUser) return;
  openModal(
    "Enable Provider Mode",
    `
      <form id="becomeProviderForm">
        <p class="muted" style="margin-bottom:12px;">Add your trade details so you can publish service listings and slot customers—while still booking other providers whenever you need.</p>
        <div class="form-grid">
          <div class="form-group">
            <label for="bpSpecialty">Trade / Specialty</label>
            <input id="bpSpecialty" class="input" type="text" required placeholder="e.g., Math Tutor / Electrician" value="${escapeHtml(state.currentUser.specialty || "")}" />
          </div>
          <div class="form-group">
            <label for="bpExp">Years Experience</label>
            <input id="bpExp" class="input" type="number" min="0" value="${Number(state.currentUser.experience_years || 1)}" />
          </div>
        </div>
        <div class="form-group">
          <label for="bpBio">Bio</label>
          <textarea id="bpBio" class="textarea" rows="2">${escapeHtml(state.currentUser.bio || "")}</textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Enable Provider Mode</button>
        </div>
      </form>
    `
  );

  document.getElementById("becomeProviderForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api(`/api/users/${state.currentUser.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          role: "both",
          specialty: document.getElementById("bpSpecialty").value,
          experience_years: Number(document.getElementById("bpExp").value || 0),
          bio: document.getElementById("bpBio").value,
        }),
      });
      closeModal();
      await loadUsers(res.user.id);
      await switchMode("provider");
      await switchView("listings");
      showToast("Provider Mode enabled! You can now add listings and switch modes anytime.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

function openCreateProfileModal(defaultRole = "both") {
  const locs = state.meta.locations
    .map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`)
    .join("");
  const showProv = defaultRole === "provider" || defaultRole === "both";

  openModal(
    "Create Profile — Customer, Provider, or Both",
    `
      <form id="createProfileForm">
        <div class="form-grid">
          <div class="form-group">
            <label for="newRole">Account Type</label>
            <select id="newRole" class="select">
              <option value="both" ${defaultRole === "both" ? "selected" : ""}>Both (Customer & Provider)</option>
              <option value="customer" ${defaultRole === "customer" ? "selected" : ""}>Customer Only</option>
              <option value="provider" ${defaultRole === "provider" ? "selected" : ""}>Service Provider (can also book)</option>
            </select>
          </div>
          <div class="form-group">
            <label for="newLocation">Location</label>
            <select id="newLocation" class="select">${locs}</select>
          </div>
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label for="newName">Full Name</label>
            <input id="newName" class="input" type="text" required placeholder="e.g., Jordan Rivera" />
          </div>
          <div class="form-group">
            <label for="newEmail">Email</label>
            <input id="newEmail" class="input" type="email" required placeholder="jordan@example.com" />
          </div>
        </div>
        <div class="form-group">
          <label for="newPhone">Mobile No.</label>
          <input id="newPhone" class="input" type="text" placeholder="+91 98470 12345" />
        </div>
        <div class="form-group">
          <label for="newPassword">Password</label>
          <input id="newPassword" class="input" type="password" minlength="4" required placeholder="At least 4 characters" value="demo123" />
        </div>
        <div id="providerFields" class="${showProv ? "" : "hidden"}">
          <div class="form-grid">
            <div class="form-group">
              <label for="newSpecialty">Specialty / Trade</label>
              <input id="newSpecialty" class="input" type="text" placeholder="e.g., Certified Electrician" />
            </div>
            <div class="form-group">
              <label for="newExp">Years Experience</label>
              <input id="newExp" class="input" type="number" min="0" value="3" />
            </div>
          </div>
        </div>
        <div class="form-group">
          <label for="newBio">Bio</label>
          <textarea id="newBio" class="textarea" rows="2" placeholder="Short introduction..."></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Profile</button>
        </div>
      </form>
    `
  );

  document.getElementById("newRole").addEventListener("change", (e) => {
    const val = e.target.value;
    document.getElementById("providerFields").classList.toggle("hidden", val !== "provider" && val !== "both");
  });

  document.getElementById("createProfileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const role = document.getElementById("newRole").value;
    const payload = {
      role,
      name: document.getElementById("newName").value,
      email: document.getElementById("newEmail").value,
      phone: document.getElementById("newPhone").value,
      password: document.getElementById("newPassword").value,
      location: document.getElementById("newLocation").value,
      bio: document.getElementById("newBio").value,
    };
    if (role === "provider" || role === "both") {
      payload.specialty = document.getElementById("newSpecialty").value;
      payload.experience_years = Number(document.getElementById("newExp").value || 0);
    }
    try {
      const res = await api("/api/users", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      closeModal();
      await loadUsers(res.user.id);
      await refreshActiveView();
      showToast(`Welcome, ${res.user.name}! Switched to your new profile.`, "success");
      await continuePendingBooking();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

async function continuePendingBooking() {
  if (!state.pendingBookServiceId) return;
  const serviceId = state.pendingBookServiceId;
  state.pendingBookServiceId = null;
  if (state.currentUser) {
    await openBookingModal(serviceId);
  }
}

function openLoginModal(options = {}) {
  const reasonHtml = options.reason
    ? `<div class="note-box" style="margin-bottom:12px;border-left:3px solid var(--primary);">${escapeHtml(options.reason)}</div>`
    : "";

  openModal(
    "Login to NeighbourCraft",
    `
      <form id="loginForm">
        ${reasonHtml}
        <div class="note-box" style="margin-bottom:14px;">
          <strong>Demo accounts (password: <code>demo123</code>)</strong><br/>
          <span class="muted">Customer: <code>maya.lin@example.com</code> · Provider: <code>elena.vance@example.com</code></span>
          <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm" id="fillDemoCustomer">Use Demo Customer</button>
            <button type="button" class="btn btn-secondary btn-sm" id="fillDemoProvider">Use Demo Provider</button>
          </div>
        </div>
        <div class="form-group">
          <label for="loginEmail">Email</label>
          <input id="loginEmail" class="input" type="email" required placeholder="you@example.com" />
        </div>
        <div class="form-group">
          <label for="loginPassword">Password</label>
          <input id="loginPassword" class="input" type="password" required placeholder="Enter your password" />
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost btn-sm" id="switchToRegisterBtn">Need an account? Register</button>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn btn-secondary" onclick="state.pendingBookServiceId=null;closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary">Login</button>
          </div>
        </div>
      </form>
    `
  );

  document.getElementById("fillDemoCustomer").addEventListener("click", () => {
    document.getElementById("loginEmail").value = "maya.lin@example.com";
    document.getElementById("loginPassword").value = "demo123";
  });
  document.getElementById("fillDemoProvider").addEventListener("click", () => {
    document.getElementById("loginEmail").value = "elena.vance@example.com";
    document.getElementById("loginPassword").value = "demo123";
  });
  document.getElementById("switchToRegisterBtn").addEventListener("click", () => {
    openCreateProfileModal("customer");
  });

  document.getElementById("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({
          email: document.getElementById("loginEmail").value,
          password: document.getElementById("loginPassword").value,
        }),
      });
      closeModal();
      await loadUsers(res.user.id);
      await refreshActiveView();
      showToast(`Signed in as ${res.user.name} (${res.user.role}).`, "success");
      await continuePendingBooking();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

window.switchView = switchView;
window.switchMode = switchMode;
window.openBecomeProviderModal = openBecomeProviderModal;
window.openServiceDetailModal = openServiceDetailModal;
window.openBookingModal = openBookingModal;
window.openProviderProfileModal = openProviderProfileModal;
window.openStatusUpdateModal = openStatusUpdateModal;
window.updateBookingStatus = updateBookingStatus;
window.openTrackingModal = openTrackingModal;
window.openTrackingDetailsModal = openTrackingDetailsModal;
window.openReviewModal = openReviewModal;
window.openServiceFormModal = openServiceFormModal;
window.toggleServiceActive = toggleServiceActive;
window.deleteServiceListing = deleteServiceListing;
window.openCreateProfileModal = openCreateProfileModal;
window.openLoginModal = openLoginModal;
window.closeModal = closeModal;

init().catch((err) => {
  console.error(err);
  const banner = document.getElementById("roleBanner");
  if (banner) {
    banner.innerHTML = `
      <div style="color:#b91c1c;">
        <strong>Backend not connected:</strong> Start the server with
        <code>python -m uvicorn app.main:app --host 127.0.0.1 --port 8000</code>
        and open <code>http://127.0.0.1:8000</code> (do not open <code>index.html</code> directly as a file).
      </div>
    `;
  }
  showToast(`Failed to initialize app: ${err.message}`, "error");
});
