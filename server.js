import express from "express";
import multer from "multer";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // Claude's per-image limit
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

const FoodItem = z.object({
  name: z.string().describe("Food name, e.g. 'grilled chicken breast'"),
  portion: z.string().describe("Estimated portion, e.g. '150 g' or '1 cup'"),
  calories: z.number().describe("Estimated kcal for this portion"),
  protein_g: z.number(),
  carbs_g: z.number(),
  fat_g: z.number(),
});

const MealAnalysis = z.object({
  is_food: z.boolean().describe("false if the photo does not show food or drink"),
  meal_name: z.string().describe("Short title for the meal"),
  items: z.array(FoodItem),
  total_calories: z.number(),
  confidence: z.enum(["low", "medium", "high"]),
  notes: z.string().describe("One or two sentences: assumptions made, hidden ingredients (oil, sauces) to watch for"),
});

const SYSTEM_PROMPT = `You are a nutrition assistant. The user sends a photo of food they are about to eat.
Identify every distinct food and drink item, estimate a realistic portion size from visual cues
(plate size, utensils, hands, packaging), and estimate calories and macronutrients for each item.
Include likely cooking oils, butter, dressings and sauces when they are visible or strongly implied.
total_calories must equal the sum of the item calories. Round calories to the nearest 5.
If the image does not show food or drink, set is_food to false and leave items empty.
Estimates only - never give medical advice.`;

const client = new Anthropic(); // reads ANTHROPIC_API_KEY (or an `ant auth login` profile)
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES } });

app.use(express.static("public"));

app.post("/api/analyze", upload.single("photo"), async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: "No photo uploaded." });
  if (!ALLOWED_TYPES.has(file.mimetype)) {
    return res.status(400).json({ error: "Please upload a JPEG, PNG, GIF or WebP image." });
  }

  try {
    const response = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      output_config: { effort: "low", format: betaZodOutputFormat(MealAnalysis) },
      // If a safety classifier declines, retry the same request on a fallback model automatically.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: file.mimetype, data: file.buffer.toString("base64") },
            },
            { type: "text", text: "Break down the calories in this meal." },
          ],
        },
      ],
    });

    if (response.stop_reason === "refusal") {
      return res.status(422).json({ error: "The AI couldn't analyze this image. Try another photo." });
    }
    if (!response.parsed_output) {
      return res.status(502).json({ error: "The AI returned an unexpected answer. Please try again." });
    }
    res.json(response.parsed_output);
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      res.status(500).json({ error: "Server is missing a valid Anthropic API key." });
    } else if (err instanceof Anthropic.RateLimitError) {
      res.status(429).json({ error: "Too many requests - wait a moment and try again." });
    } else if (err instanceof Anthropic.APIError) {
      console.error("Anthropic API error:", err.status, err.message);
      res.status(502).json({ error: "The AI service had a problem. Please try again." });
    } else {
      console.error(err);
      res.status(500).json({ error: "Something went wrong." });
    }
  }
});

// Multer errors (e.g. file too large)
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === "LIMIT_FILE_SIZE" ? "Photo is too large (max 5 MB)." : err.message;
    return res.status(400).json({ error: msg });
  }
  console.error(err);
  res.status(500).json({ error: "Something went wrong." });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Calorie Snap running at http://localhost:${port}`));
