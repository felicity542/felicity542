# Calorie Snap 📸

Take a photo of your food and AI estimates the calories, broken down by item, with protein, carbs and fat.

## Run it

You need Node.js 20 or later and an Anthropic API key (from https://console.anthropic.com).

```bash
npm install
export ANTHROPIC_API_KEY=sk-ant-...   # or: ant auth login
npm start
```

Open http://localhost:3000. On a phone on the same Wi‑Fi, open `http://<your-computer-ip>:3000`. The photo button opens the camera.

## How it works

- `public/index.html`: the page. It takes or picks a photo, shrinks it in the browser and uploads it.
- `server.js`: an Express server. It sends the photo to Claude (`claude-opus-5-5`) and asks for structured JSON back (items, portions, calories, macros, confidence, notes). Then it returns that JSON to the page.

Calorie numbers are AI estimates from a photo. They are not exact measurements.
