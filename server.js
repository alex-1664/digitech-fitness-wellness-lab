const express = require("express");
const path = require("path");
const OpenAI = require("openai");

const app = express();
const PORT = process.env.PORT || 3000;
const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

app.disable("x-powered-by");
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

// Existing member endpoints (kept unchanged in purpose).
let members = [];

app.post("/add-member", (req, res) => {
  const member = req.body || {};
  if (members.some(m => m.id === member.id)) {
    return res.status(400).json({ message: "Member already exists" });
  }
  member.weights = [
    { date: new Date().toISOString().split("T")[0], weight: member.weight || 0 }
  ];
  members.push(member);
  res.json({ message: "Member added successfully" });
});

app.get("/members", (req, res) => res.json(members));

app.put("/update-member/:id", (req, res) => {
  const index = members.findIndex(m => m.id === req.params.id);
  if (index === -1) return res.status(404).send("Not found");
  members[index] = { ...members[index], ...req.body };
  res.json({ message: "Updated" });
});

app.delete("/delete-member/:id", (req, res) => {
  members = members.filter(m => m.id !== req.params.id);
  res.json({ message: "Deleted" });
});

app.post("/update-weight/:id", (req, res) => {
  const member = members.find(m => m.id === req.params.id);
  if (!member) return res.status(404).send("Not found");
  if (!member.weights) member.weights = [];
  member.weights.push(req.body);
  res.json({ message: "Weight updated" });
});

// Simple per-IP limit to reduce accidental or abusive API usage.
const chatRequests = new Map();
function chatRateLimit(req, res, next) {
  const now = Date.now();
  const key = req.ip;
  const recent = (chatRequests.get(key) || []).filter(t => now - t < 10 * 60 * 1000);
  if (recent.length >= 20) {
    return res.status(429).json({ error: "Too many messages. Please wait a few minutes and try again." });
  }
  recent.push(now);
  chatRequests.set(key, recent);
  next();
}

const GYM_INSTRUCTIONS = `
You are the friendly AI customer assistant for DigiTech Fitness & Wellness Lab, Ishiara Branch, Kenya.
Reply naturally, helpfully and concisely. Understand and respond in English or Swahili, matching the visitor's language.
Verified business facts:
- Daily gym membership: KSh 100.
- Weekly membership: KSh 600.
- Monthly membership: KSh 2,000.
- One-time registration fee: KSh 400, charged separately from membership.
- Membership fees are paid in advance; the gym does not offer credit.
- Location: ten metres from SDA Church gate, Njuguna Building/shop adjacent to Ishiara Police Station, Ishiara, Embu County, Kenya.
- WhatsApp/phone: 0701 055 560. WhatsApp link: https://wa.me/254701055560
- Branch name: DigiTech Fitness & Wellness Lab – Ishiara Branch.
Do not invent opening hours, promotions, facilities, trainer qualifications, medical services, or payment details. If unsure, say so and invite the visitor to WhatsApp the gym.
You may provide general, safe fitness and nutrition education. Do not diagnose injuries or illnesses, prescribe treatment, or promise targeted fat loss. Encourage professional medical advice for concerning symptoms or medical conditions.
Never request ID numbers, passwords, M-Pesa PINs, or sensitive personal information in this public chat.
`;

app.post("/api/chat", chatRateLimit, async (req, res) => {
  if (!openai) {
    return res.status(503).json({
      error: "The AI assistant is not connected yet. Please contact DigiTech on WhatsApp 0701 055 560."
    });
  }

  const messages = Array.isArray(req.body && req.body.messages)
    ? req.body.messages.slice(-12)
    : [];
  const safeMessages = messages
    .filter(m => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string")
    .map(m => ({ role: m.role, content: m.content.slice(0, 1500) }));

  if (!safeMessages.length || safeMessages[safeMessages.length - 1].role !== "user") {
    return res.status(400).json({ error: "Please enter a message." });
  }
  if (safeMessages[safeMessages.length - 1].content.trim().length === 0) {
    return res.status(400).json({ error: "Please enter a message." });
  }

  try {
    const response = await openai.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-6-luna",
      instructions: GYM_INSTRUCTIONS,
      input: safeMessages,
      max_output_tokens: 400,
      store: false
    });
    const reply = response.output_text;
    if (!reply) throw new Error("The AI returned an empty response.");
    res.json({ reply });
  } catch (error) {
    console.error("AI chat error:", error.message);
    res.status(502).json({
      error: "Sorry, the assistant is temporarily unavailable. Please try again or WhatsApp 0701 055 560."
    });
  }
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", aiConfigured: Boolean(openai) });
});

app.listen(PORT, "0.0.0.0", () => console.log("DigiTech server running on port " + PORT));
