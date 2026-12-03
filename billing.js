// Subscriptions through Paystack (cards, mobile money, bank) in local African currencies.
//
// Setup in the Paystack dashboard: create one Plan per currency + interval
// (e.g. "Premium Weekly NGN", "Premium Monthly NGN", "Premium Yearly NGN") with the prices below,
// then put each plan code in the matching environment variable, e.g.
//   PAYSTACK_PLAN_NGN_WEEKLY=PLN_xxx  PAYSTACK_PLAN_NGN_MONTHLY=PLN_yyy  PAYSTACK_PLAN_NGN_YEARLY=PLN_zzz
import crypto from "node:crypto";

const PAYSTACK_API = "https://api.paystack.co";

// Suggested prices (whole currency units). Weekly is for people who prefer small payments;
// yearly is about 2 months free.
export const COUNTRIES = {
  NG: { name: "Nigeria",       currency: "NGN", symbol: "₦",    weekly: 700,  monthly: 2500, yearly: 25000 },
  GH: { name: "Ghana",         currency: "GHS", symbol: "GH₵",  weekly: 12,   monthly: 40,   yearly: 400 },
  KE: { name: "Kenya",         currency: "KES", symbol: "KSh",  weekly: 120,  monthly: 400,  yearly: 4000 },
  ZA: { name: "South Africa",  currency: "ZAR", symbol: "R",    weekly: 18,   monthly: 60,   yearly: 600 },
  CI: { name: "Côte d'Ivoire", currency: "XOF", symbol: "CFA ", weekly: 450,  monthly: 1500, yearly: 15000 },
  OTHER: { name: "Other country", currency: "USD", symbol: "$", weekly: 0.99, monthly: 2.99, yearly: 29.99 },
};

export const INTERVALS = ["weekly", "monthly", "yearly"];
export const INTERVAL_DAYS = { weekly: 8, monthly: 31, yearly: 366 }; // includes a 1-day grace period

export function pricingFor(country) {
  const c = COUNTRIES[country] || COUNTRIES.OTHER;
  const savePct = Math.round((1 - c.yearly / (c.monthly * 12)) * 100);
  return {
    country: country in COUNTRIES ? country : "OTHER",
    ...c,
    yearlySavePct: savePct,
    available: INTERVALS.filter((i) => !billingConfigured() || planCode(c.currency, i)),
  };
}

function planCode(currency, interval) {
  return process.env[`PAYSTACK_PLAN_${currency}_${interval.toUpperCase()}`];
}

function intervalForPlanCode(code) {
  for (const { currency } of Object.values(COUNTRIES)) {
    for (const interval of INTERVALS) {
      if (code && planCode(currency, interval) === code) return interval;
    }
  }
  return null;
}

export function billingConfigured() {
  return Boolean(process.env.PAYSTACK_SECRET_KEY);
}

async function paystack(path, init = {}) {
  const res = await fetch(PAYSTACK_API + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.status === false) {
    throw new Error(`Paystack ${path} failed: ${res.status} ${body.message || ""}`);
  }
  return body.data;
}

// Starts a subscription checkout; returns the Paystack page URL to send the user to.
export async function startCheckout({ user, interval, callbackUrl }) {
  const price = pricingFor(user.country);
  const plan = planCode(price.currency, interval);
  if (!plan) throw new Error(`No Paystack plan configured for ${price.currency} ${interval}`);
  const data = await paystack("/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email: user.email,
      amount: String(Math.round(price[interval] * 100)), // subunits; the plan's own amount takes precedence
      currency: price.currency,
      plan,
      callback_url: callbackUrl,
      metadata: { user_id: user.id, interval },
    }),
  });
  return data.authorization_url;
}

export async function verifyTransaction(reference) {
  return paystack(`/transaction/verify/${encodeURIComponent(reference)}`);
}

export function validWebhookSignature(rawBody, signature) {
  if (!signature || !process.env.PAYSTACK_SECRET_KEY) return false;
  const expected = crypto.createHmac("sha512", process.env.PAYSTACK_SECRET_KEY).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Works out monthly/yearly from a successful charge (first payment or automatic renewal).
export function intervalFromCharge(data) {
  const meta = typeof data.metadata === "object" && data.metadata ? data.metadata : {};
  if (INTERVALS.includes(meta.interval)) return meta.interval;
  const code = typeof data.plan === "string" ? data.plan : data.plan?.plan_code;
  const fromCode = intervalForPlanCode(code);
  if (fromCode) return fromCode;
  const paystackInterval = data.plan?.interval; // "weekly" | "monthly" | "annually" | ...
  if (paystackInterval === "weekly") return "weekly";
  if (paystackInterval === "monthly") return "monthly";
  if (paystackInterval === "annually") return "yearly";
  return null;
}
