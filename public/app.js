"use strict";

const $app = document.getElementById("app");
const $sheet = document.getElementById("sheet");
const $photo = document.getElementById("photo");

const COUNTRY_LIST = [
  ["NG", "🇳🇬 Nigeria"], ["GH", "🇬🇭 Ghana"], ["KE", "🇰🇪 Kenya"],
  ["ZA", "🇿🇦 South Africa"], ["CI", "🇨🇮 Côte d'Ivoire"], ["OTHER", "🌍 Other country"],
];
const COLORS = { protein: "var(--protein)", carbs: "var(--carbs)", fat: "var(--fat)", calories: "var(--ink)" };

let me = null;
let day = todayStr();
let meals = [];

// ---------- utils ----------
function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function shiftDay(s, n) { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return todayStr(d); }
function dayLabel(s) {
  if (s === todayStr()) return "Today";
  if (s === shiftDay(todayStr(), -1)) return "Yesterday";
  return new Date(s + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const r = (n) => Math.round(n);

async function api(path, opts = {}) {
  const init = { ...opts, headers: { ...(opts.headers || {}) } };
  if (opts.json !== undefined) {
    init.method = init.method || "POST";
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(opts.json);
  }
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || "Request failed"); e.status = res.status; e.data = data; throw e; }
  return data;
}

function ring(fraction, color, size = 64, stroke = 7, inner = "") {
  const rad = (size - stroke) / 2;
  const circ = 2 * Math.PI * rad;
  const f = Math.max(0, Math.min(1, fraction));
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle class="ring-track" cx="${size / 2}" cy="${size / 2}" r="${rad}" fill="none" stroke-width="${stroke}"/>
    <circle class="ring-bar" cx="${size / 2}" cy="${size / 2}" r="${rad}" fill="none" stroke="${color}" stroke-width="${stroke}"
      stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - f)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" font-size="${size / 3.6}">${inner}</text>
  </svg>`;
}

// Shrinks a photo in the browser: one copy for the AI, a tiny one for the meal list.
function resizeImage(file, maxSide, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => (b ? resolve({ blob: b, dataUrl: () => c.toDataURL("image/jpeg", quality) }) : reject(new Error("Could not read that image."))), "image/jpeg", quality);
    };
    img.onerror = () => reject(new Error("Could not read that image."));
    img.src = URL.createObjectURL(file);
  });
}

// ---------- routing ----------
async function boot() {
  try {
    me = await api("/api/me");
  } catch (e) {
    if (e.status === 401) return renderAuth("signup");
    $app.innerHTML = `<p class="center err">${esc(e.message)}</p>`;
    return;
  }
  route();
}
window.addEventListener("hashchange", () => me && route());
function route() {
  if (location.hash === "#upgrade") return renderUpgrade();
  if (location.hash === "#settings") return renderSettings();
  renderHome();
}

// ---------- auth ----------
function renderAuth(mode) {
  const signup = mode === "signup";
  $app.innerHTML = `
    <div class="auth-hero"><div class="logo">🍲</div><h1 class="brand">Calorie<span>Snap</span></h1>
      <p class="muted">Snap your plate. Know your calories.<br>Built for jollof, ugali, injera and more.</p></div>
    <div class="tabs"><button data-m="signup" class="${signup ? "on" : ""}">Create account</button><button data-m="login" class="${signup ? "" : "on"}">Log in</button></div>
    <form id="f" class="card" style="margin-top:12px">
      ${signup ? `<label>Your name</label><input name="name" autocomplete="given-name" required>` : ""}
      <label>Email</label><input name="email" type="email" autocomplete="email" required>
      <label>Password</label><input name="password" type="password" minlength="8" autocomplete="${signup ? "new-password" : "current-password"}" required>
      ${signup ? `
        <label>Country</label><select name="country">${COUNTRY_LIST.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>
        <label>Daily calorie goal</label><input name="calorie_goal" type="number" min="800" max="6000" value="2000">` : ""}
      <p class="err" id="err"></p>
      <button class="btn">${signup ? "Start for free" : "Log in"}</button>
    </form>`;
  $app.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => renderAuth(b.dataset.m)));
  document.getElementById("f").onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = ev.target.querySelector("button");
    btn.disabled = true;
    try {
      await api(signup ? "/api/signup" : "/api/login", { json: Object.fromEntries(new FormData(ev.target)) });
      location.hash = "";
      boot();
    } catch (e) {
      document.getElementById("err").textContent = e.message;
      btn.disabled = false;
    }
  };
}

// ---------- home ----------
async function renderHome() {
  try {
    meals = (await api(`/api/meals?date=${day}`)).meals;
  } catch (e) {
    if (e.status === 401) return renderAuth("login");
    meals = [];
  }
  const g = me.goals;
  const eaten = meals.reduce((a, m) => ({ calories: a.calories + m.calories, protein: a.protein + m.protein, carbs: a.carbs + m.carbs, fat: a.fat + m.fat }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 });
  const left = (k) => g[k] - eaten[k];
  const macro = (k, label, icon) => `
    <div class="card">
      <div class="val">${r(Math.abs(left(k)))}g</div>
      <div class="lbl">${label} ${left(k) < 0 ? "over" : "left"}</div>
      ${ring(eaten[k] / g[k], COLORS[k], 58, 6, icon)}
    </div>`;
  const banner = new URLSearchParams(location.search).get("paid");
  const isToday = day === todayStr();

  $app.innerHTML = `
    <div class="top">
      <div class="brand">Calorie<span>Snap</span></div>
      <div>
        ${me.premium ? `<span class="pill pro">★ Premium</span>` : `<button class="pill" id="go-up">★ Go Premium</button>`}
        <button class="icon-btn" id="go-set" aria-label="Settings">⚙︎</button>
      </div>
    </div>
    ${banner === "1" ? `<div class="banner ok">Payment received — welcome to Premium! 🎉</div>` : ""}
    ${banner === "0" ? `<div class="banner bad">We couldn't confirm that payment. If you were charged, it will update shortly.</div>` : ""}
    <div class="card hero">
      <div>
        <div class="big ${left("calories") < 0 ? "over" : ""}">${r(Math.abs(left("calories")))}</div>
        <div class="muted">Calories ${left("calories") < 0 ? "over" : "left"}</div>
        <div class="muted" style="font-size:.8rem;margin-top:6px">${r(eaten.calories)} eaten · goal ${g.calories}</div>
      </div>
      ${ring(eaten.calories / g.calories, left("calories") < 0 ? "var(--err)" : COLORS.calories, 104, 10, "🔥")}
    </div>
    <div class="macros">${macro("protein", "Protein", "🍗")}${macro("carbs", "Carbs", "🌾")}${macro("fat", "Fat", "🥑")}</div>
    ${me.premium ? "" : `<p class="quota">${me.scans_left_today} of ${me.free_scans_per_day} free scans left today · <a href="#upgrade">Go unlimited</a></p>`}
    <div class="daybar">
      <button id="prev" aria-label="Previous day">‹</button>
      <h2>${isToday ? "Recently eaten" : dayLabel(day)}</h2>
      <button id="next" aria-label="Next day" ${isToday ? "disabled" : ""}>›</button>
    </div>
    <div id="list">${meals.length ? meals.map(mealCard).join("") : `<div class="card empty">🍽️<br>No meals yet${isToday ? ". Tap the camera to snap your first plate." : " on this day."}</div>`}</div>
    ${isToday ? `<button class="fab" id="snap" aria-label="Snap a meal">📷</button>
` : ""}`;

  if (banner) history.replaceState(null, "", "/" + location.hash);
  document.getElementById("go-set").onclick = () => (location.hash = "#settings");
  document.getElementById("go-up")?.addEventListener("click", () => (location.hash = "#upgrade"));
  document.getElementById("prev").onclick = () => { day = shiftDay(day, -1); renderHome(); };
  document.getElementById("next").onclick = () => { day = shiftDay(day, 1); renderHome(); };
  document.getElementById("snap")?.addEventListener("click", () => {
    if (me.scans_left_today <= 0) {
      if (!me.premium) return (location.hash = "#upgrade");
      return openSheet(`<h2>That's today's ${me.premium_scans_per_day} scans</h2><p class="muted">Your limit resets within 24 hours.</p><button class="btn" data-close>OK</button>`);
    }
    $photo.value = "";
    $photo.click();
  });
  $app.querySelectorAll(".meal").forEach((el) => (el.onclick = () => showMeal(meals.find((m) => m.id === Number(el.dataset.id)))));
}

function mealCard(m) {
  const t = new Date(m.eaten_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return `<div class="card meal" data-id="${m.id}">
    ${m.thumb ? `<img src="${m.thumb}" alt="">` : `<div class="noimg">🍲</div>`}
    <div class="body">
      <div class="row1"><span class="name">${esc(m.name)}</span><span class="time">${t}</span></div>
      <div class="kcal">🔥 ${r(m.calories)} calories</div>
      <div class="chips">
        <span><i class="dot" style="background:var(--protein)"></i>${r(m.protein)}g</span>
        <span><i class="dot" style="background:var(--carbs)"></i>${r(m.carbs)}g</span>
        <span><i class="dot" style="background:var(--fat)"></i>${r(m.fat)}g</span>
      </div>
    </div></div>`;
}

// ---------- snapping ----------
$photo.addEventListener("change", async () => {
  const file = $photo.files[0];
  if (!file) return;
  let big, small;
  try {
    [big, small] = await Promise.all([resizeImage(file, 1568, 0.85), resizeImage(file, 220, 0.7)]);
  } catch (e) {
    return openSheet(`<p class="err">${esc(e.message)}</p><button class="btn ghost" data-close>Close</button>`);
  }
  const preview = URL.createObjectURL(big.blob);
  openSheet(`
    <img class="photo" src="${preview}" alt="Your meal">
    <label>Anything the photo doesn't show? (optional)</label>
    <input id="note" maxlength="200" placeholder="e.g. I'll only eat half · cooked with palm oil">
    <button class="btn" id="analyze">Get calories</button>
    <button class="btn ghost" data-close>Cancel</button>`);
  document.getElementById("analyze").onclick = async () => {
    const note = document.getElementById("note").value;
    openSheet(`<img class="photo" src="${preview}" alt=""><div class="spinner"></div><p class="center muted">Looking at your plate…</p>`, false);
    const form = new FormData();
    form.append("photo", big.blob, "meal.jpg");
    form.append("thumb", small.dataUrl());
    form.append("note", note);
    form.append("local_date", todayStr());
    try {
      const res = await api("/api/analyze", { method: "POST", body: form });
      me = res.me ? { ...me, ...res.me } : me;
      if (!res.is_food) {
        openSheet(`<img class="photo" src="${preview}" alt=""><h2>No food found 🤔</h2><p class="muted">Try a clearer photo of your plate.</p><button class="btn" data-close>OK</button>`);
      } else {
        meals.unshift(res.meal);
        showMeal(res.meal, preview);
      }
      me = await api("/api/me");
      renderHome();
    } catch (e) {
      if (e.data?.upgrade) { closeSheet(); location.hash = "#upgrade"; return; }
      openSheet(`<p class="err">${esc(e.message)}</p><button class="btn ghost" data-close>Close</button>`);
    }
  };
});

function showMeal(m, photoUrl) {
  const img = photoUrl || m.thumb;
  openSheet(`
    ${img ? `<img class="photo" src="${img}" alt="">` : ""}
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px">
      <strong>${esc(m.name)}</strong>${m.confidence ? `<span class="badge">${esc(m.confidence)} confidence</span>` : ""}
    </div>
    <div style="font-size:2.4rem;font-weight:800;margin:6px 0">${r(m.calories)} <span class="muted" style="font-size:1rem;font-weight:500">kcal</span></div>
    <div class="chips" style="margin-bottom:12px">
      <span><i class="dot" style="background:var(--protein)"></i>Protein ${r(m.protein)}g</span>
      <span><i class="dot" style="background:var(--carbs)"></i>Carbs ${r(m.carbs)}g</span>
      <span><i class="dot" style="background:var(--fat)"></i>Fat ${r(m.fat)}g</span>
    </div>
    <div class="card" style="padding:8px 12px">
      <table><thead><tr><th>Item</th><th class="n">kcal</th><th class="n">P</th><th class="n">C</th><th class="n">F</th></tr></thead>
      <tbody>${m.items.map((i) => `<tr><td>${esc(i.name)}<div class="portion">${esc(i.portion)}</div></td>
        <td class="n">${r(i.calories)}</td><td class="n">${r(i.protein_g)}</td><td class="n">${r(i.carbs_g)}</td><td class="n">${r(i.fat_g)}</td></tr>`).join("")}</tbody></table>
    </div>
    ${m.notes ? `<p class="muted" style="font-size:.88rem">${esc(m.notes)}</p>` : ""}
    <p class="muted" style="font-size:.78rem"><em>AI estimate — real values depend on recipe and portion.</em></p>
    <button class="btn" data-close>Done</button>
    <button class="btn danger" id="del">Delete this meal</button>`);
  document.getElementById("del").onclick = async () => {
    await api(`/api/meals/${m.id}`, { method: "DELETE" }).catch(() => {});
    closeSheet();
    renderHome();
  };
}

function openSheet(html, closable = true) {
  $sheet.innerHTML = `<div class="panel"><div class="grab"></div>${html}</div>`;
  $sheet.hidden = false;
  $sheet.onclick = (e) => { if (closable && (e.target === $sheet || e.target.hasAttribute("data-close"))) closeSheet(); };
}
function closeSheet() { $sheet.hidden = true; $sheet.innerHTML = ""; }

// ---------- upgrade ----------
async function renderUpgrade() {
  $app.innerHTML = `<p class="center muted">Loading plans…</p>`;
  let p;
  try { p = await api("/api/billing/plans"); } catch (e) { $app.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const fmt = (n) => p.symbol + Number(n).toLocaleString(undefined, { maximumFractionDigits: n >= 100 ? 0 : 2 });
  let choice = p.available.includes("yearly") ? "yearly" : p.available[0];
  $app.innerHTML = `
    <div class="top"><button class="icon-btn" id="back">‹ Back</button><span></span></div>
    <h1>Go Premium ★</h1>
    <p class="muted">${me.premium ? `You're Premium until ${new Date(me.premium_until).toLocaleDateString()}.` : `Free plan: ${me.free_scans_per_day} scans a day.`}</p>
    <ul class="perks">
      <li>Up to ${me.premium_scans_per_day} food scans a day</li>
      <li>Knows local dishes: jollof, fufu, ugali, injera, pap…</li>
      <li>Full history of every meal</li>
      <li>Protein, carbs and fat for every plate</li>
    </ul>
    ${p.available.map((i) => planCard(i, p, fmt, i === choice)).join("")}
    <p class="err" id="err">${!p.configured ? "Payments aren't switched on yet." : p.available.length ? "" : `No plans set up for ${esc(p.currency)} yet.`}</p>
    <button class="btn" id="pay" ${p.configured && p.available.length ? "" : "disabled"}>Continue</button>
    <p class="pay-note">Pay with card, mobile money (M-Pesa, MTN MoMo, and more) or bank, securely through Paystack. Prices in ${p.currency} for ${esc(p.name)}. Renews automatically; cancel any time.</p>`;
  document.getElementById("back").onclick = () => (location.hash = "");
  $app.querySelectorAll(".plan").forEach((b) => (b.onclick = () => {
    choice = b.dataset.i;
    $app.querySelectorAll(".plan").forEach((x) => x.classList.toggle("sel", x === b));
  }));
  document.getElementById("pay").onclick = async (ev) => {
    ev.target.disabled = true;
    try {
      const { url } = await api("/api/billing/checkout", { json: { interval: choice } });
      location.href = url;
    } catch (e) {
      document.getElementById("err").textContent = e.message;
      ev.target.disabled = false;
    }
  };
}

function planCard(interval, p, fmt, selected) {
  const per = { weekly: "week", monthly: "month", yearly: "year" }[interval];
  const extra = {
    weekly: `<div class="muted" style="font-size:.85rem">Small payments, cancel any week</div>`,
    monthly: "",
    yearly: `<div class="muted" style="font-size:.85rem">${fmt(p.yearly / 12)} per month</div>`,
  }[interval];
  return `<button class="plan ${selected ? "sel" : ""}" data-i="${interval}">
    ${interval === "yearly" ? `<span class="save">Save ${p.yearlySavePct}%</span>` : ""}
    <div class="muted">${interval[0].toUpperCase() + interval.slice(1)}</div>
    <div class="price">${fmt(p[interval])}<span class="muted" style="font-size:.9rem;font-weight:500"> / ${per}</span></div>
    ${extra}</button>`;
}

// ---------- settings ----------
function renderSettings() {
  $app.innerHTML = `
    <div class="top"><button class="icon-btn" id="back">‹ Back</button><span></span></div>
    <h1>Settings</h1>
    <form id="f" class="card" style="margin-top:16px">
      <label>Name</label><input name="name" value="${esc(me.name)}">
      <label>Country (sets your currency)</label>
      <select name="country">${COUNTRY_LIST.map(([v, l]) => `<option value="${v}" ${v === me.country ? "selected" : ""}>${l}</option>`).join("")}</select>
      <label>Daily calorie goal</label><input name="calorie_goal" type="number" min="800" max="6000" value="${me.goals.calories}">
      <p class="muted" style="font-size:.8rem">Protein, carbs and fat goals are set from this (30% / 45% / 25%).</p>
      <p class="err" id="err"></p>
      <button class="btn">Save</button>
    </form>
    <div class="card" style="margin-top:14px">
      <strong>Plan:</strong> ${me.premium ? `Premium (${esc(me.plan_interval)}) until ${new Date(me.premium_until).toLocaleDateString()}` : "Free"}
      ${me.premium ? "" : `<button class="btn" id="up">★ Go Premium</button>`}
    </div>
    <button class="btn ghost" id="out">Log out</button>
    <p class="muted center" style="font-size:.78rem;margin-top:20px">${esc(me.email)}</p>`;
  document.getElementById("back").onclick = () => (location.hash = "");
  document.getElementById("up")?.addEventListener("click", () => (location.hash = "#upgrade"));
  document.getElementById("out").onclick = async () => { await api("/api/logout", { method: "POST" }); me = null; location.hash = ""; renderAuth("login"); };
  document.getElementById("f").onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      me = await api("/api/settings", { method: "PUT", json: Object.fromEntries(new FormData(ev.target)) });
      location.hash = "";
    } catch (e) { document.getElementById("err").textContent = e.message; }
  };
}

boot();
