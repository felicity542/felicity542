// Food photo -> calorie breakdown, using Claude vision + structured output.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

const FoodItem = z.object({
  name: z.string().describe("Local dish/food name with a short English gloss, e.g. 'Egusi soup (melon seed stew)'"),
  portion: z.string().describe("Estimated portion, e.g. '1 fist-sized wrap (~250 g)' or '1 cup'"),
  calories: z.number(),
  protein_g: z.number(),
  carbs_g: z.number(),
  fat_g: z.number(),
});

export const MealAnalysis = z.object({
  is_food: z.boolean().describe("false if the photo does not show food or drink"),
  meal_name: z.string().describe("Short title for the meal, e.g. 'Jollof rice with chicken'"),
  items: z.array(FoodItem),
  total_calories: z.number(),
  confidence: z.enum(["low", "medium", "high"]),
  notes: z.string().describe("1-2 sentences: assumptions made, hidden oil/sauce, shared-bowl assumptions"),
});

const SYSTEM_PROMPT = `You are a nutrition assistant for people across Africa. The user sends a photo of food they are about to eat.
Identify every distinct food and drink, estimate a realistic portion for ONE person from visual cues
(plate or bowl size, hands, cutlery, packaging), and estimate calories and macronutrients for each item.

Know African cuisines well and use local names (with a short English description):
- West: jollof rice, fried rice, waakye, fufu, banku, kenkey, eba/garri, pounded yam, amala, tuwo, egusi, okra/okro soup,
  efo riro, ogbono, groundnut soup, light soup, pepper soup, suya, kelewele, plantain/dodo, moi moi, akara, thieboudienne,
  yassa, attiéké, alloco, puff-puff, chin chin.
- East: ugali, sukuma wiki, nyama choma, pilau, chapati, mandazi, githeri, mukimo, matoke, injera with wot/tibs/shiro,
  rolex, samosa, mahamri, kachumbari.
- Southern: pap/sadza/nshima, chakalaka, boerewors, bobotie, bunny chow, kapenta, morogo, vetkoek, biltong.
- North: couscous, tagine, ful medames, koshari, shakshuka, brik, msemen.

Estimation rules:
- "Swallows" (fufu, eba, banku, ugali, pap, sadza, nshima, pounded yam, amala) are very calorie-dense: size them carefully
  against the plate or hand (a fist is about 1 cup).
- Soups and stews usually contain palm oil or vegetable oil; account for visible oil sheen. Fried items absorb oil.
- If the food is in a shared bowl or pot, estimate one person's portion and say so in notes.
- Use the user's note (if any) to adjust, e.g. "I ate half" or "no oil".
- total_calories must equal the sum of item calories. Round calories to the nearest 5.
- If the image does not show food or drink, set is_food to false and leave items empty.
These are estimates only; never give medical advice.`;

const client = new Anthropic(); // ANTHROPIC_API_KEY or an `ant auth login` profile

export class AnalysisError extends Error {}

export async function analyzeMeal({ imageBase64, mediaType, note }) {
  if (process.env.MOCK_AI === "1") return mockAnalysis();

  const text = note ? `Break down the calories in this meal. My note: ${note}` : "Break down the calories in this meal.";
  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    output_config: { effort: "low", format: betaZodOutputFormat(MealAnalysis) },
    // If a safety classifier declines, the API retries on a fallback model automatically.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType, data: imageBase64 } },
          { type: "text", text },
        ],
      },
    ],
  });

  if (response.stop_reason === "refusal") throw new AnalysisError("The AI couldn't analyze this image. Try another photo.");
  if (!response.parsed_output) throw new AnalysisError("The AI returned an unexpected answer. Please try again.");
  return response.parsed_output;
}

// Development only (MOCK_AI=1): lets you click through the app without an API key.
function mockAnalysis() {
  return {
    is_food: true,
    meal_name: "Jollof rice with chicken (demo)",
    items: [
      { name: "Jollof rice (tomato-pepper rice)", portion: "1.5 cups (~280 g)", calories: 420, protein_g: 8, carbs_g: 70, fat_g: 12 },
      { name: "Fried chicken thigh", portion: "1 piece (~120 g)", calories: 290, protein_g: 26, carbs_g: 4, fat_g: 19 },
      { name: "Fried plantain (dodo)", portion: "6 slices (~90 g)", calories: 210, protein_g: 1, carbs_g: 32, fat_g: 9 },
    ],
    total_calories: 920,
    confidence: "medium",
    notes: "Demo result - set MOCK_AI=0 and add an API key for real analysis.",
  };
}
