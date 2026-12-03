// Accuracy test: run real meal photos through the AI and compare with known calories.
//
// 1. Put photos in accuracy-test/photos/
// 2. List them in accuracy-test/meals.csv:  file,expected_calories,description
//    (expected_calories from weighing the food, the restaurant/packaging label, or a dietitian)
// 3. Run:  npm run accuracy
//
// Each photo is one paid AI call (about 1-2 US cents).
import fs from "node:fs";
import path from "node:path";
import { analyzeMeal } from "../ai.js";

const DIR = "accuracy-test";
const TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

const rows = fs.readFileSync(path.join(DIR, "meals.csv"), "utf8")
  .split(/\r?\n/).slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
  .map((l) => {
    const [file, expected, ...desc] = l.split(",");
    return { file: file.trim(), expected: Number(expected), description: desc.join(",").trim() };
  });

if (!rows.length) {
  console.log(`No meals listed in ${DIR}/meals.csv yet. Add rows like:\n  egusi_fufu.jpg,850,Egusi soup with 2 wraps of fufu`);
  process.exit(0);
}

const results = [];
for (const row of rows) {
  const file = path.join(DIR, "photos", row.file);
  const mediaType = TYPES[path.extname(file).toLowerCase()];
  if (!fs.existsSync(file) || !mediaType || !row.expected) {
    console.log(`skip  ${row.file}  (missing photo, unsupported type, or no expected calories)`);
    continue;
  }
  try {
    const out = await analyzeMeal({ imageBase64: fs.readFileSync(file).toString("base64"), mediaType, note: "" });
    const errPct = ((out.total_calories - row.expected) / row.expected) * 100;
    results.push({ ...row, got: out.total_calories, errPct, name: out.meal_name });
    console.log(`${errPct >= 0 ? "+" : ""}${errPct.toFixed(0).padStart(4)}%  ${row.file}: AI ${out.total_calories} vs real ${row.expected}  (${out.meal_name})`);
  } catch (e) {
    console.log(`error ${row.file}: ${e.message}`);
  }
}

if (results.length) {
  const abs = results.map((r) => Math.abs(r.errPct));
  const mean = abs.reduce((a, b) => a + b, 0) / abs.length;
  const within20 = abs.filter((x) => x <= 20).length;
  const bias = results.reduce((a, r) => a + r.errPct, 0) / results.length;
  console.log(`\nMeals tested: ${results.length}`);
  console.log(`Average error: ${mean.toFixed(1)}%   (aim for under 20%)`);
  console.log(`Within ±20%:  ${within20}/${results.length}`);
  console.log(`Tendency:     ${bias >= 0 ? "over" : "under"}estimates by ${Math.abs(bias).toFixed(1)}% on average`);
  console.log("\nWorst 5:");
  [...results].sort((a, b) => Math.abs(b.errPct) - Math.abs(a.errPct)).slice(0, 5)
    .forEach((r) => console.log(`  ${r.file}: ${r.errPct.toFixed(0)}%  ${r.description}`));
}
