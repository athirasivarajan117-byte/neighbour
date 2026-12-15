/* LocalCraft SPA Frontend */

const state = {
  meta: { categories: [], locations: [], valid_transitions: {} },
  users: [],
  currentUser: null,
  pendingBookServiceId: null,
  activeView: "browse",
  filters: {
    category: "all",
    location: "all",
    q: "",
    sort: "rating",
  },
  bookingStatusFilter: "all",
  services: [],
  providers: [],
  bookings: [],
  myListings: [],
};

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
}

async function loadMeta() {
  const data = await api("/api/meta");
  state.meta = data;
  renderCategoryPills();

  const locSel = document.getElementById("locationFilter");
  locSel.innerHTML = `<option value="all">All Locations</option>` +
    data.locations.map((loc) => `<option value="${escapeHtml(loc)}">${escapeHtml(loc)}</option>`).join("");
}

async function loadUsers(preferId = null) {
  const data = await api("/api/users");
  state.users = data.users;
  state.providers = data.users.filter((u) => u.role === "provider");

  const savedId = preferId !== null ? preferId : Number(localStorage.getItem("localcraft_user_id") || 0);
  state.currentUser = savedId ? state.users.find((u) => u.id === savedId) || null : null;

  if (state.currentUser) {
    localStorage.setItem("localcraft_user_id", String(state.currentUser.id));
  } else {
    localStorage.removeItem("localcraft_user_id");
  }

  renderProfileSwitcher();
  renderRoleBanner();
  updateNavForRole();
  await loadBookingsCount();
}

async function setActiveUser(user, toastMessage = null) {
  state.currentUser = user;
  localStorage.setItem("localcraft_user_id", String(user.id));
  renderProfileSwitcher();
  renderRoleBanner();
  updateNavForRole();
  await loadBookingsCount();
  await refreshActiveView();
  if (toastMessage) showToast(toastMessage, "success");
}

async function logoutUser() {
  state.currentUser = null;
  state.bookings = [];
  state.pendingBookServiceId = null;
  localStorage.removeItem("localcraft_user_id");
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
  const providers = state.users.filter((u) => u.role === "provider");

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
        <span class="muted">Browse local services freely, or log in as a customer to submit a booking request.</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm btn-primary" onclick="openLoginModal()">Login</button>
        <button class="btn btn-sm btn-secondary" onclick="openCreateProfileModal('customer')">Register</button>
      </div>
    `;
    return;
  }
  const desc =
    u.role === "provider"
      ? `Acting as Service Provider (${escapeHtml(u.specialty || "Specialist")}). Manage incoming bookings or publish new services.`
      : `Acting as Customer. Browse local providers, submit booking requests, and rate completed jobs.`;

  el.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
      <span class="role-chip ${u.role}">${u.role}</span>
      <strong>${escapeHtml(u.name)}</strong>
      <span class="muted">${desc}</span>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      ${
        u.role === "provider"
          ? `<button class="btn btn-sm btn-primary" onclick="switchView('bookings')">Incoming Bookings</button>
             <button class="btn btn-sm btn-secondary" onclick="switchView('listings')">My Listings</button>`
          : `<button class="btn btn-sm btn-secondary" onclick="switchView('bookings')">Track My Bookings</button>`
      }
    </div>
  `;
}

function updateNavForRole() {
  const isProvider = state.currentUser && state.currentUser.role === "provider";
  const listingsTab = document.getElementById("listingsTab");
  listingsTab.classList.toggle("hidden", !isProvider);
  if (!isProvider && state.activeView === "listings") {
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

  const bookBtnLabel = !state.currentUser
    ? "Login to Book"
    : state.currentUser.role === "customer"
    ? "Request Booking"
    : "Login as Customer to Book";

  grid.innerHTML = state.services
    .map((s) => {
      const ratingLabel = s.review_count > 0 ? `${renderStars(s.avg_rating)} (${s.review_count})` : "No reviews yet";
      return `
        <article class="card service-card">
          <div class="card-top">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <span class="tag tag-cat">${escapeHtml(s.category)}</span>
              <span class="tag">📍 ${escapeHtml(s.location)}</span>
            </div>
            <div class="price-tag">$${Number(s.price).toFixed(0)}<span class="price-unit">/${escapeHtml(s.price_unit)}</span></div>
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
            <button class="btn btn-primary btn-sm" onclick="openBookingModal(${s.id})">${bookBtnLabel}</button>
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
        <div class="price-tag">$${Number(s.price).toFixed(2)} <span class="price-unit">/ ${escapeHtml(s.price_unit)}</span></div>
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
        <button class="btn btn-primary" onclick="openBookingModal(${s.id})">${
          !state.currentUser ? "Login to Book This Service" : "Book This Service"
        }</button>
      </div>
    `
  );
}

async function openBookingModal(serviceId) {
  const s = state.services.find((x) => x.id === serviceId) || (await api(`/api/services/${serviceId}`)).service;
  if (!state.currentUser) {
    state.pendingBookServiceId = serviceId;
    openLoginModal({ reason: `Log in as a customer to request "${s.title}".` });
    return;
  }

  if (state.currentUser.role !== "customer") {
    state.pendingBookServiceId = serviceId;
    const firstCustomer = state.users.find((u) => u.role === "customer");
    openModal(
      "Customer Account Required",
      `
        <p>You are currently signed in as a <strong>Service Provider</strong> (${escapeHtml(state.currentUser.name)}). Log in or switch to a Customer account to submit a booking request.</p>
        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:16px;">
          <button class="btn btn-secondary" onclick="state.pendingBookServiceId=null;closeModal()">Cancel</button>
          <button class="btn btn-secondary" id="providerLoginCustomerBtn">Login as Customer</button>
          ${
            firstCustomer
              ? `<button class="btn btn-primary" id="quickSwitchCustomerBtn">Switch to ${escapeHtml(firstCustomer.name)}</button>`
              : `<button class="btn btn-primary" onclick="openCreateProfileModal('customer')">Register Customer</button>`
          }
        </div>
      `
    );
    document.getElementById("providerLoginCustomerBtn").addEventListener("click", () => {
      openLoginModal({ reason: `Sign in as a customer to book "${s.title}".` });
    });
    const btn = document.getElementById("quickSwitchCustomerBtn");
    if (btn) {
      btn.addEventListener("click", async () => {
        const targetId = state.pendingBookServiceId;
        state.pendingBookServiceId = null;
        await setActiveUser(firstCustomer, `Switched profile to ${firstCustomer.name} (customer)`);
        await openBookingModal(targetId);
      });
    }
    return;
  }

  openModal(
    `Request Booking — ${s.title}`,
    `
      <form id="bookingForm">
        <div class="note-box" style="margin-bottom:14px;">
          <strong>${escapeHtml(s.provider_name)}</strong> · ${escapeHtml(s.category)} · <strong>$${Number(s.price).toFixed(0)}/${escapeHtml(s.price_unit)}</strong><br/>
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
          <input id="bookAddress" class="input" type="text" placeholder="Street address & neighborhood" value="${escapeHtml(state.currentUser.location ? `123 Main St, ${state.currentUser.location}` : "")}" required />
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
  await loadUsers(state.currentUser?.id);
  const grid = document.getElementById("providersGrid");
  if (!state.providers.length) {
    grid.innerHTML = `<div class="empty-state">No service providers registered yet.</div>`;
    return;
  }
  grid.innerHTML = state.providers
    .map((p) => {
      const ratingText = p.review_count > 0 ? `${renderStars(p.avg_rating)} (${p.review_count} reviews)` : "New Provider";
      return `
        <article class="card">
          <div class="card-top">
            <div>
              <h3 class="card-title">${escapeHtml(p.name)}</h3>
              <div class="muted">${escapeHtml(p.specialty)} · ${p.experience_years} yrs exp</div>
            </div>
            <span class="rating-badge">${ratingText}</span>
          </div>
          <p class="card-desc">${escapeHtml(p.bio || "Reliable local service specialist.")}</p>
          <div class="meta-row">
            <span>📍 ${escapeHtml(p.location || "Local")}</span>
            <span>📞 ${escapeHtml(p.phone || "N/A")}</span>
            <span>🛠 ${p.active_services_count} active listing${p.active_services_count === 1 ? "" : "s"}</span>
          </div>
          <div class="card-actions">
            <button class="btn btn-secondary btn-sm" onclick="openProviderProfileModal(${p.id})">View Profile & Listings</button>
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
              <div class="muted" style="font-size:0.8rem;">${escapeHtml(s.category)} · ${escapeHtml(s.location)} · $${Number(s.price).toFixed(0)}/${escapeHtml(s.price_unit)}</div>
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
  const data = await api("/api/bookings");
  state.bookings = data.bookings;
  const actionCount = state.bookings.filter((b) =>
    state.currentUser.role === "provider" ? b.status === "pending" : b.status === "pending" || b.status === "accepted"
  ).length;
  badge.textContent = String(actionCount);
  badge.classList.toggle("hidden", actionCount === 0);
}

async function loadBookingsView() {
  if (!state.currentUser) {
    document.getElementById("bookingsHeading").textContent = "My Bookings";
    document.getElementById("bookingsSubheading").textContent = "Sign in to view your bookings or manage service requests.";
    document.getElementById("bookingStatusPills").innerHTML = "";
    document.getElementById("bookingsList").innerHTML = `
      <div class="empty-state">
        <p style="margin-top:0;">You are currently browsing as a guest.</p>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          <button class="btn btn-primary" onclick="openLoginModal()">Login</button>
          <button class="btn btn-secondary" onclick="openCreateProfileModal('customer')">Register Account</button>
        </div>
      </div>
    `;
    return;
  }
  const isProvider = state.currentUser.role === "provider";
  document.getElementById("bookingsHeading").textContent = isProvider ? "Provider Booking Requests" : "My Booking Requests";
  document.getElementById("bookingsSubheading").textContent = isProvider
    ? "Accept, reject, and update job statuses for requests from local customers."
    : "Track request statuses, cancel upcoming bookings, or rate completed jobs.";

  const data = await api("/api/bookings");
  state.bookings = data.bookings;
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

  const isProvider = state.currentUser.role === "provider";

  list.innerHTML = filtered
    .map((b) => {
      const actionBtns = buildBookingActionButtons(b, isProvider);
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
                <span>💵 $${Number(b.service_price).toFixed(0)}/${escapeHtml(b.service_price_unit)}</span>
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
          ${b.notes ? `<div class="note-box"><strong>Customer Note:</strong> ${escapeHtml(b.notes)}</div>` : ""}
          ${b.provider_note ? `<div class="note-box"><strong>Provider Update:</strong> ${escapeHtml(b.provider_note)}</div>` : ""}
          ${reviewBlock}
        </article>
      `;
    })
    .join("");
}

function buildBookingActionButtons(b, isProvider) {
  const btns = [];
  const transitions = b.allowed_transitions || [];

  if (isProvider) {
    if (transitions.includes("accepted")) {
      btns.push(`<button class="btn btn-success btn-sm" onclick="openStatusUpdateModal(${b.id}, 'accepted')">Accept</button>`);
    }
    if (transitions.includes("rejected")) {
      btns.push(`<button class="btn btn-danger btn-sm" onclick="openStatusUpdateModal(${b.id}, 'rejected')">Reject</button>`);
    }
    if (transitions.includes("in_progress")) {
      btns.push(`<button class="btn btn-primary btn-sm" onclick="openStatusUpdateModal(${b.id}, 'in_progress')">Start Job</button>`);
    }
    if (transitions.includes("completed")) {
      btns.push(`<button class="btn btn-success btn-sm" onclick="openStatusUpdateModal(${b.id}, 'completed')">Mark Completed</button>`);
    }
    if (transitions.includes("cancelled")) {
      btns.push(`<button class="btn btn-secondary btn-sm" onclick="openStatusUpdateModal(${b.id}, 'cancelled')">Cancel</button>`);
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

function openStatusUpdateModal(bookingId, targetStatus) {
  const label = formatStatus(targetStatus).replace(/\b\w/g, (c) => c.toUpperCase());
  openModal(
    `Update Booking #${bookingId} → ${label}`,
    `
      <form id="statusUpdateForm">
        <div class="form-group">
          <label for="providerNoteInput">Provider Note (optional)</label>
          <textarea id="providerNoteInput" class="textarea" rows="3" placeholder="e.g., Confirmed! Arriving at 10 AM with parts."></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Confirm ${escapeHtml(label)}</button>
        </div>
      </form>
    `
  );

  document.getElementById("statusUpdateForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const note = document.getElementById("providerNoteInput").value;
    await updateBookingStatus(bookingId, targetStatus, note);
    closeModal();
  });
}

async function updateBookingStatus(bookingId, status, providerNote = null) {
  try {
    const payload = { status };
    if (providerNote !== null) payload.provider_note = providerNote;
    await api(`/api/bookings/${bookingId}/status`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    showToast(`Booking #${bookingId} updated to ${formatStatus(status)}.`, "success");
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
  if (!state.currentUser || state.currentUser.role !== "provider") return;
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
            <label for="svcPrice">Rate ($)</label>
            <input id="svcPrice" class="input" type="number" min="0" step="1" required value="${existing ? Number(existing.price) : 65}" />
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
  const isProvider = u.role === "provider";
  const locs = state.meta.locations
    .map((l) => `<option value="${escapeHtml(l)}" ${u.location === l ? "selected" : ""}>${escapeHtml(l)}</option>`)
    .join("");

  container.innerHTML = `
    <form id="editProfileForm">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
        <span class="role-chip ${u.role}">${u.role}</span>
        <span class="muted">${escapeHtml(u.email)}</span>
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

function openCreateProfileModal(defaultRole = "customer") {
  const locs = state.meta.locations
    .map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`)
    .join("");

  openModal(
    "Create Customer or Provider Profile",
    `
      <form id="createProfileForm">
        <div class="form-grid">
          <div class="form-group">
            <label for="newRole">Account Type</label>
            <select id="newRole" class="select">
              <option value="customer" ${defaultRole === "customer" ? "selected" : ""}>Customer</option>
              <option value="provider" ${defaultRole === "provider" ? "selected" : ""}>Service Provider</option>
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
          <label for="newPhone">Phone</label>
          <input id="newPhone" class="input" type="text" placeholder="555-0199" />
        </div>
        <div class="form-group">
          <label for="newPassword">Password</label>
          <input id="newPassword" class="input" type="password" minlength="4" required placeholder="At least 4 characters" value="demo123" />
        </div>
        <div id="providerFields" class="${defaultRole === "provider" ? "" : "hidden"}">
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
    document.getElementById("providerFields").classList.toggle("hidden", e.target.value !== "provider");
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
    if (role === "provider") {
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
  if (state.currentUser && state.currentUser.role === "customer") {
    await openBookingModal(serviceId);
  } else {
    showToast("Signed in as provider. Switch to a customer account to book a service.", "default");
  }
}

function openLoginModal(options = {}) {
  const reasonHtml = options.reason
    ? `<div class="note-box" style="margin-bottom:12px;border-left:3px solid var(--primary);">${escapeHtml(options.reason)}</div>`
    : "";

  openModal(
    "Login to LocalCraft",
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
window.openServiceDetailModal = openServiceDetailModal;
window.openBookingModal = openBookingModal;
window.openProviderProfileModal = openProviderProfileModal;
window.openStatusUpdateModal = openStatusUpdateModal;
window.updateBookingStatus = updateBookingStatus;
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
