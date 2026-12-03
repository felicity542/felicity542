# Calorie Snap 📸🍲

Snap your plate, and the AI breaks down the calories. Built for African food: jollof, fufu, ugali, injera, pap and more.
Free users get 3 scans a day. Premium (monthly or yearly, in local currency) gets unlimited scans, paid through Paystack.

| Home | Result | Premium |
|---|---|---|
| ![](docs/home.png) | ![](docs/result.png) | ![](docs/premium.png) |

## What's in the app
- **Dashboard:** calories left, plus protein, carbs and fat left, each with a progress ring. Below that, a "Recently eaten" list with photos. Arrows switch between days.
- **Snap:** take or pick a photo and add an optional note ("I ate half", "cooked with palm oil"). You get the total calories, each item with its portion, and the macros. The meal is saved to today.
- **AI tuned for African cuisines:** local dish names, calorie-dense swallows (fufu, eba, ugali, pap), palm oil in soups, and one person's share from a shared bowl.
- **Accounts:** email and password. Settings for name, country and daily calorie goal.
- **Subscriptions:** monthly and yearly plans in NGN, GHS, KES, ZAR, XOF or USD. Users pay by card, mobile money or bank through Paystack.

## Run it locally
Requires Node.js 22.13 or later.
```bash
npm install
export ANTHROPIC_API_KEY=sk-ant-...        # or: ant auth login
npm start                                 # http://localhost:3000
```
To try the app without an AI key, run `MOCK_AI=1 npm start`. Every photo then returns the same demo jollof result.

## Turn on payments (Paystack)
1. Create a Paystack account at https://paystack.com for each country you sell in (Nigeria, Ghana, Kenya, South Africa, Côte d'Ivoire).
2. In **Paystack → Products → Plans**, create a monthly and a yearly plan per currency. Suggested prices are in `billing.js`.
3. Set these environment variables:
   ```bash
   PAYSTACK_SECRET_KEY=sk_live_...
   PAYSTACK_PLAN_NGN_MONTHLY=PLN_...   PAYSTACK_PLAN_NGN_YEARLY=PLN_...
   PAYSTACK_PLAN_GHS_MONTHLY=PLN_...   PAYSTACK_PLAN_GHS_YEARLY=PLN_...
   # ...KES, ZAR, XOF, USD as needed
   APP_URL=https://your-domain.com
   ```
4. In **Paystack → Settings → API Keys & Webhooks**, set the webhook URL to `https://your-domain.com/api/billing/webhook`. The webhook extends Premium automatically on each renewal.

## Settings
| Variable | Default | Meaning |
|---|---|---|
| `FREE_SCANS_PER_DAY` | 3 | Free scans per rolling 24 hours |
| `DB_PATH` | `calorie-snap.db` | SQLite database file |
| `PORT` | 3000 | Server port |

## Files
- `server.js`: web server, accounts, meals, scan limits, payment endpoints
- `ai.js`: sends the photo to Claude (`claude-opus-5-5`) and gets back a structured breakdown
- `billing.js`: prices per country and the Paystack integration
- `db.js`: SQLite tables
- `public/`: the phone-style web app (`index.html`, `app.js`, `styles.css`)

Calorie numbers are AI estimates from a photo, not medical advice.
