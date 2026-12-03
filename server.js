import express from "express";
import multer from "multer";
import crypto from "node:crypto";
import { promisify } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { db } from "./db.js";
import { analyzeMeal, AnalysisError } from "./ai.js";
import {
  COUNTRIES, INTERVALS, INTERVAL_DAYS, pricingFor, billingConfigured, startCheckout,
  verifyTransaction, validWebhookSignature, intervalFromCharge,
} from "./billing.js";

const FREE_SCANS_PER_DAY = Number(process.env.FREE_SCANS_PER_DAY || 3);
// Fair-use cap so one heavy Premium user can't cost more in AI fees than they pay.
const PREMIUM_SCANS_PER_DAY = Number(process.env.PREMIUM_SCANS_PER_DAY || 15);
const SESSION_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const APP_URL = process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;

const scrypt = promisify(crypto.scrypt);
const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, fields: 10 },
});

// ---------- helpers ----------

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

async function checkPassword(password, stored) {
  const [saltHex, keyHex] = stored.split(":");
  const key = await scrypt(password, Buffer.from(saltHex, "hex"), 64);
  return crypto.timingSafeEqual(key, Buffer.from(keyHex, "hex"));
}

function readCookie(req, name) {
  const match = (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(name + "="));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)")
    .run(token, userId, Date.now() + SESSION_DAYS * DAY_MS);
  res.cookie("sid", token, {
    httpOnly: true, sameSite: "lax", secure: APP_URL.startsWith("https"), maxAge: SESSION_DAYS * DAY_MS,
  });
}

function requireUser(req, res, next) {
  const token = readCookie(req, "sid");
  const row = token && db.prepare(
    "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?",
  ).get(token, Date.now());
  if (!row) return res.status(401).json({ error: "Please log in." });
  req.user = row;
  next();
}

function isPremium(user) {
  return user.premium_until > Date.now();
}

function scansUsedToday(userId) {
  return db.prepare("SELECT COUNT(*) AS n FROM scans WHERE user_id = ? AND created_at > ?")
    .get(userId, Date.now() - DAY_MS).n;
}

function macroGoals(calories) {
  // 30% protein, 45% carbs, 25% fat
  return {
    calories,
    protein: Math.round((calories * 0.3) / 4),
    carbs: Math.round((calories * 0.45) / 4),
    fat: Math.round((calories * 0.25) / 9),
  };
}

function publicUser(u) {
  const premium = isPremium(u);
  return {
    name: u.name,
    email: u.email,
    country: u.country,
    goals: macroGoals(u.calorie_goal),
    premium,
    premium_until: premium ? u.premium_until : null,
    plan_interval: premium ? u.plan_interval : null,
    scans_left_today: Math.max(0, (premium ? PREMIUM_SCANS_PER_DAY : FREE_SCANS_PER_DAY) - scansUsedToday(u.id)),
    free_scans_per_day: FREE_SCANS_PER_DAY,
    premium_scans_per_day: PREMIUM_SCANS_PER_DAY,
  };
}

function mealRow(m) {
  return {
    id: m.id, local_date: m.local_date, eaten_at: m.eaten_at, name: m.name,
    calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat,
    confidence: m.confidence, notes: m.notes, items: JSON.parse(m.items_json), thumb: m.thumb,
  };
}

const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const clampGoal = (n) => Math.min(6000, Math.max(800, Math.round(Number(n) || 2000)));
const validCountry = (c) => (c in COUNTRIES ? c : "OTHER");

// Credits a successful Paystack charge once (safe to call from both callback and webhook).
function creditPayment({ reference, userId, amount, currency, interval }) {
  const inserted = db.prepare(
    "INSERT OR IGNORE INTO payments (reference, user_id, amount, currency, interval, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(reference, userId, amount, currency, interval, Date.now());
  if (inserted.changes === 0) return; // already processed
  const user = db.prepare("SELECT premium_until FROM users WHERE id = ?").get(userId);
  const base = Math.max(Date.now(), user.premium_until);
  db.prepare("UPDATE users SET premium_until = ?, plan_interval = ? WHERE id = ?")
    .run(base + INTERVAL_DAYS[interval] * DAY_MS, interval, userId);
}

function handleCharge(data) {
  if (data.status !== "success") return false;
  const interval = intervalFromCharge(data);
  const metaUser = Number(data.metadata?.user_id);
  const user = metaUser
    ? db.prepare("SELECT id FROM users WHERE id = ?").get(metaUser)
    : db.prepare("SELECT id FROM users WHERE email = ?").get(String(data.customer?.email || "").toLowerCase());
  if (!user || !interval) {
    console.warn("Unmatched Paystack charge", data.reference);
    return false;
  }
  creditPayment({ reference: data.reference, userId: user.id, amount: data.amount, currency: data.currency, interval });
  return true;
}

// ---------- Paystack webhook (needs the raw body, so it goes before express.json) ----------

app.post("/api/billing/webhook", express.raw({ type: "*/*", limit: "1mb" }), (req, res) => {
  if (!validWebhookSignature(req.body, req.headers["x-paystack-signature"])) return res.sendStatus(401);
  let event;
  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.sendStatus(400);
  }
  if (event.event === "charge.success") handleCharge(event.data);
  res.sendStatus(200);
});

app.use(express.json({ limit: "100kb" }));
app.use(express.static("public"));

// ---------- auth ----------

app.post("/api/signup", async (req, res) => {
  const { name, email, password, country, calorie_goal } = req.body || {};
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!name || !/^\S+@\S+\.\S+$/.test(cleanEmail)) return res.status(400).json({ error: "Enter your name and a valid email." });
  if (String(password || "").length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(cleanEmail)) {
    return res.status(409).json({ error: "That email already has an account. Log in instead." });
  }
  const result = db.prepare(
    "INSERT INTO users (email, pass_hash, name, country, calorie_goal, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(cleanEmail, await hashPassword(String(password)), String(name).trim().slice(0, 60),
    validCountry(country), clampGoal(calorie_goal), Date.now());
  startSession(res, Number(result.lastInsertRowid));
  res.json({ ok: true });
});

app.post("/api/login", async (req, res) => {
  const { email, password } = req.body || {};
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(String(email || "").trim().toLowerCase());
  if (!user || !(await checkPassword(String(password || ""), user.pass_hash))) {
    return res.status(401).json({ error: "Wrong email or password." });
  }
  startSession(res, user.id);
  res.json({ ok: true });
});

app.post("/api/logout", (req, res) => {
  const token = readCookie(req, "sid");
  if (token) db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
  res.clearCookie("sid");
  res.json({ ok: true });
});

app.get("/api/me", requireUser, (req, res) => res.json(publicUser(req.user)));

app.put("/api/settings", requireUser, (req, res) => {
  const { calorie_goal, country, name } = req.body || {};
  db.prepare("UPDATE users SET calorie_goal = ?, country = ?, name = ? WHERE id = ?").run(
    calorie_goal == null ? req.user.calorie_goal : clampGoal(calorie_goal),
    country == null ? req.user.country : validCountry(country),
    name ? String(name).trim().slice(0, 60) : req.user.name,
    req.user.id,
  );
  res.json(publicUser(db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id)));
});

// ---------- meals ----------

app.get("/api/meals", requireUser, (req, res) => {
  const date = isDate(req.query.date) ? req.query.date : new Date().toISOString().slice(0, 10);
  const meals = db.prepare("SELECT * FROM meals WHERE user_id = ? AND local_date = ? ORDER BY eaten_at DESC")
    .all(req.user.id, date).map(mealRow);
  res.json({ date, meals });
});

app.delete("/api/meals/:id", requireUser, (req, res) => {
  db.prepare("DELETE FROM meals WHERE id = ? AND user_id = ?").run(Number(req.params.id), req.user.id);
  res.json({ ok: true });
});

app.post("/api/analyze", requireUser, upload.single("photo"), async (req, res) => {
  const user = req.user;
  const used = scansUsedToday(user.id);
  if (isPremium(user) && used >= PREMIUM_SCANS_PER_DAY) {
    return res.status(429).json({ error: `You've reached today's limit of ${PREMIUM_SCANS_PER_DAY} scans. It resets within 24 hours.` });
  }
  if (!isPremium(user) && used >= FREE_SCANS_PER_DAY) {
    return res.status(402).json({ error: `You've used your ${FREE_SCANS_PER_DAY} free scans for today.`, upgrade: true });
  }
  const file = req.file;
  if (!file) return res.status(400).json({ error: "No photo uploaded." });
  if (!ALLOWED_TYPES.has(file.mimetype)) return res.status(400).json({ error: "Please upload a JPEG, PNG, GIF or WebP image." });

  const thumb = typeof req.body.thumb === "string" && req.body.thumb.startsWith("data:image/jpeg;base64,")
    && req.body.thumb.length < 60_000 ? req.body.thumb : null;
  const localDate = isDate(req.body.local_date) ? req.body.local_date : new Date().toISOString().slice(0, 10);
  const note = String(req.body.note || "").slice(0, 200);

  try {
    const result = await analyzeMeal({ imageBase64: file.buffer.toString("base64"), mediaType: file.mimetype, note });
    db.prepare("INSERT INTO scans (user_id, created_at) VALUES (?, ?)").run(user.id, Date.now());
    if (!result.is_food) return res.json({ is_food: false, me: publicUser(user) });

    const sum = (k) => result.items.reduce((a, i) => a + i[k], 0);
    const info = db.prepare(`INSERT INTO meals
      (user_id, local_date, eaten_at, name, calories, protein, carbs, fat, confidence, notes, items_json, thumb)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      user.id, localDate, Date.now(), result.meal_name, result.total_calories,
      sum("protein_g"), sum("carbs_g"), sum("fat_g"), result.confidence, result.notes,
      JSON.stringify(result.items), thumb,
    );
    const meal = mealRow(db.prepare("SELECT * FROM meals WHERE id = ?").get(info.lastInsertRowid));
    res.json({ is_food: true, meal, me: publicUser(user) });
  } catch (err) {
    if (err instanceof AnalysisError) return res.status(422).json({ error: err.message });
    if (err instanceof Anthropic.AuthenticationError) return res.status(500).json({ error: "Server is missing a valid Anthropic API key." });
    if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "Busy right now - try again in a moment." });
    if (err instanceof Anthropic.APIError) {
      console.error("Anthropic API error:", err.status, err.message);
      return res.status(502).json({ error: "The AI service had a problem. Please try again." });
    }
    console.error(err);
    res.status(500).json({ error: "Something went wrong." });
  }
});

// ---------- billing ----------

app.get("/api/billing/plans", requireUser, (req, res) => {
  res.json({ ...pricingFor(req.user.country), configured: billingConfigured(), countries: COUNTRIES });
});

app.post("/api/billing/checkout", requireUser, async (req, res) => {
  const interval = req.body?.interval;
  if (!INTERVALS.includes(interval)) return res.status(400).json({ error: "Choose weekly, monthly or yearly." });
  if (!billingConfigured()) return res.status(503).json({ error: "Payments aren't set up yet." });
  try {
    const url = await startCheckout({ user: req.user, interval, callbackUrl: `${APP_URL}/api/billing/callback` });
    res.json({ url });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: "Couldn't start payment. Please try again." });
  }
});

// Paystack sends the user back here after paying.
app.get("/api/billing/callback", async (req, res) => {
  const reference = String(req.query.reference || "");
  if (!reference) return res.redirect("/#upgrade");
  try {
    const data = await verifyTransaction(reference);
    res.redirect(handleCharge(data) ? "/?paid=1" : "/?paid=0#upgrade");
  } catch (err) {
    console.error(err);
    res.redirect("/?paid=0#upgrade");
  }
});

// ---------- errors ----------

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "Photo is too large (max 5 MB)." : err.message });
  }
  console.error(err);
  res.status(500).json({ error: "Something went wrong." });
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Calorie Snap running at http://localhost:${port}`);
  if (process.env.MOCK_AI === "1") console.log("MOCK_AI=1: using demo results, not real AI.");
  if (!billingConfigured()) console.log("PAYSTACK_SECRET_KEY not set: payments disabled.");
});
