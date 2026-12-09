const express = require("express");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");
const OpenAI = require("openai");

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const COOKIE_NAME = "digitech_admin";
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "5mb" }));

const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ...(process.env.DATABASE_URL.includes("render.com") || process.env.PGSSLMODE === "require"
        ? { ssl: { rejectUnauthorized: false } }
        : {})
    })
  : null;

let databaseReady = false;
async function initializeDatabase() {
  if (!pool) throw new Error("DATABASE_URL is not configured");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS members (
      member_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      emergency_name TEXT NOT NULL DEFAULT '',
      emergency_phone TEXT NOT NULL DEFAULT '',
      weight NUMERIC(7,2) NOT NULL DEFAULT 0,
      plan TEXT NOT NULL CHECK (plan IN ('Daily','Weekly','Monthly')),
      registration_fee NUMERIC(10,2) NOT NULL DEFAULT 0,
      membership_fee NUMERIC(10,2) NOT NULL DEFAULT 0,
      reg_date DATE NOT NULL DEFAULT CURRENT_DATE,
      photo TEXT,
      weights JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS members_name_unique_ci ON members (LOWER(name))");
  databaseReady = true;
}
function requireDatabase(req, res, next) {
  if (!pool || !databaseReady) return res.status(503).json({ error: "Member database is temporarily unavailable." });
  next();
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(body).digest("base64url");
  return body + "." + signature;
}
function readCookie(req, name) {
  const header = req.headers.cookie || "";
  const item = header.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
}
function isAuthenticated(req) {
  if (!process.env.SESSION_SECRET) return false;
  const token = readCookie(req, COOKIE_NAME);
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const expected = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(parts[0]).digest("base64url");
  if (!safeEqual(parts[1], expected)) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    return payload.exp > Math.floor(Date.now() / 1000) && payload.user === (process.env.ADMIN_USERNAME || "admin");
  } catch (_) {
    return false;
  }
}
function requireAdmin(req, res, next) {
  if (!isAuthenticated(req)) return res.status(401).json({ error: "Please log in to continue." });
  next();
}

const loginAttempts = new Map();
function loginRateLimit(req, res, next) {
  const now = Date.now();
  const recent = (loginAttempts.get(req.ip) || []).filter(t => now - t < 15 * 60 * 1000);
  if (recent.length >= 10) return res.status(429).json({ error: "Too many login attempts. Wait 15 minutes and try again." });
  recent.push(now);
  loginAttempts.set(req.ip, recent);
  next();
}

app.post("/api/auth/login", loginRateLimit, (req, res) => {
  const { username, password } = req.body || {};
  if (!process.env.ADMIN_PASSWORD || !process.env.SESSION_SECRET) {
    return res.status(503).json({ error: "Admin login has not been configured by the site administrator." });
  }
  const expectedUser = process.env.ADMIN_USERNAME || "admin";
  if (!safeEqual(username, expectedUser) || !safeEqual(password, process.env.ADMIN_PASSWORD)) {
    return res.status(401).json({ error: "Invalid username or password." });
  }
  const token = sign({ user: expectedUser, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS });
  res.setHeader("Set-Cookie", COOKIE_NAME + "=" + encodeURIComponent(token) + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=" + SESSION_TTL_SECONDS);
  res.json({ ok: true, redirect: "/dashboard.html" });
});
app.get("/api/auth/me", (req, res) => {
  if (!isAuthenticated(req)) return res.status(401).json({ authenticated: false });
  res.json({ authenticated: true, username: process.env.ADMIN_USERNAME || "admin" });
});
app.post("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", COOKIE_NAME + "=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0");
  res.json({ ok: true });
});

app.get("/", (req, res) => res.redirect(isAuthenticated(req) ? "/dashboard.html" : "/login.html"));
app.get("/index.html", (req, res, next) => isAuthenticated(req) ? res.sendFile(path.join(PUBLIC_DIR, "index.html")) : res.redirect("/login.html"));
app.get("/dashboard.html", (req, res, next) => isAuthenticated(req) ? res.sendFile(path.join(PUBLIC_DIR, "dashboard.html")) : res.redirect("/login.html"));

function toMember(row) {
  return {
    id: row.member_id,
    memberId: row.member_id,
    name: row.name,
    phone: row.phone,
    emergencyName: row.emergency_name,
    emergencyPhone: row.emergency_phone,
    weight: Number(row.weight),
    plan: row.plan,
    regFee: Number(row.registration_fee),
    membershipFee: Number(row.membership_fee),
    amount: Number(row.membership_fee),
    regDate: row.reg_date,
    photo: row.photo || "",
    weights: row.weights || []
  };
}
function normalizeMember(input) {
  const m = input || {};
  const id = String(m.id || m.memberId || "").trim();
  const name = String(m.name || "").trim();
  const phone = String(m.phone || "").trim();
  const emergencyName = String(m.emergencyName || "").trim();
  const emergencyPhone = String(m.emergencyPhone || "").trim();
  const plan = String(m.plan || "Daily");
  const weight = Number(m.weight || 0);
  const regFee = Number(m.regFee || 0);
  const membershipFee = Number(m.membershipFee ?? m.amount ?? 0);
  const photo = typeof m.photo === "string" ? m.photo : "";
  if (!id || !name || !phone || !emergencyName || !emergencyPhone) throw new Error("Complete all required member details.");
  if (!["Daily", "Weekly", "Monthly"].includes(plan)) throw new Error("Choose a valid membership plan.");
  if (![weight, regFee, membershipFee].every(Number.isFinite) || weight < 0 || regFee < 0 || membershipFee < 0) throw new Error("Enter valid amounts and weight.");
  if (photo.length > 3_500_000) throw new Error("Member photo is too large. Please use a smaller image.");
  return { id, name, phone, emergencyName, emergencyPhone, plan, weight, regFee, membershipFee, photo };
}

async function sendRegistrationSms(member) {
  const apiKey = process.env.AT_API_KEY;
  const username = process.env.AT_USERNAME;
  if (!apiKey || !username) {
    return { sent: false, message: "SMS is not configured yet. Add AT_API_KEY and AT_USERNAME in Render." };
  }

  let phone = String(member.phone || "").replace(/[\\s()-]/g, "");
  if (/^0[17]\\d{8}$/.test(phone)) phone = "+254" + phone.slice(1);
  else if (/^254[17]\\d{8}$/.test(phone)) phone = "+" + phone;
  else if (/^\\+254[17]\\d{8}$/.test(phone)) { /* already international */ }
  else return { sent: false, message: "Member saved, but the phone number is not a valid Kenyan mobile number for SMS." };

  const message = `Congratulations 🎉 dear ${member.name}!

You have been successfully registered and added to the DigiTech Fitness & Wellness Gym online system.

Welcome to DigiTech Fitness & Wellness Lab!

Where Sweat Writes Success — Grind. Grow. Glow.`;

  try {
    const body = new URLSearchParams({
      username,
      to: phone,
      message
    });
    if (process.env.AT_SENDER_ID) body.set("from", process.env.AT_SENDER_ID);

    const response = await fetch("https://api.africastalking.com/version1/messaging", {
      method: "POST",
      headers: {
        "apiKey": apiKey,
        "Accept": "application/json",
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body,
      signal: AbortSignal.timeout(15000)
    });
    const data = await response.json().catch(() => ({}));
    const recipients = data && data.SMSMessageData && data.SMSMessageData.Recipients;
    const recipient = Array.isArray(recipients)
      ? recipients.find(item => String(item.number || "").replace(/\\s/g, "") === phone) || recipients[0]
      : null;
    const code = recipient && Number(recipient.statusCode);
    if (response.ok && recipient && [100, 101, 102].includes(code)) {
      return { sent: true, message: "Welcome SMS accepted by Africa's Talking (" + (recipient.status || "processed") + ")." };
    }
    const detail = recipient && recipient.status ? recipient.status : (data && data.SMSMessageData && data.SMSMessageData.Message) || "Provider rejected the request.";
    console.error("Registration SMS was not accepted:", detail);
    return { sent: false, message: "Member saved, but SMS was not accepted: " + String(detail).slice(0, 180) };
  } catch (error) {
    console.error("Registration SMS request failed:", error.message);
    return { sent: false, message: "Member saved, but SMS service could not be reached." };
  }
}

app.post(["/add-member", "/api/members"], requireAdmin, requireDatabase, async (req, res) => {
  let m;
  try { m = normalizeMember(req.body); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  const weights = Array.isArray(req.body.weights) ? req.body.weights : [{ date: new Date().toISOString().slice(0, 10), weight: m.weight }];
  try {
    const result = await pool.query(
      `INSERT INTO members (member_id,name,phone,emergency_name,emergency_phone,weight,plan,registration_fee,membership_fee,reg_date,photo,weights)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_DATE,$10,$11::jsonb) RETURNING *`,
      [m.id,m.name,m.phone,m.emergencyName,m.emergencyPhone,m.weight,m.plan,m.regFee,m.membershipFee,m.photo || null,JSON.stringify(weights)]
    );
    const sms = await sendRegistrationSms(m);
    const responsePayload = {
      message: "Member saved successfully.",
      member: toMember(result.rows[0]),
      smsSent: Boolean(sms.sent),
      smsMessage: String(sms.message || "")
    };
    return res.status(201).json(responsePayload);
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "A member with this ID or name already exists." });
    console.error("Member insert failed:", error.message);
    res.status(500).json({ error: "Could not save this member. Please try again." });
  }
});

app.get(["/members", "/api/members"], requireAdmin, requireDatabase, async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM members ORDER BY created_at DESC");
    res.json(result.rows.map(toMember));
  } catch (error) {
    console.error("Member list failed:", error.message);
    res.status(500).json({ error: "Could not load members." });
  }
});

app.put("/update-member/:id", requireAdmin, requireDatabase, async (req, res) => {
  let m;
  try { m = normalizeMember({ ...req.body, id: req.params.id }); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  try {
    const result = await pool.query(
      `UPDATE members SET name=$2,phone=$3,emergency_name=$4,emergency_phone=$5,weight=$6,plan=$7,
       registration_fee=$8,membership_fee=$9,photo=COALESCE($10,photo),updated_at=NOW()
       WHERE member_id=$1 RETURNING *`,
      [m.id,m.name,m.phone,m.emergencyName,m.emergencyPhone,m.weight,m.plan,m.regFee,m.membershipFee,m.photo || null]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Member not found." });
    res.json({ message: "Member updated.", member: toMember(result.rows[0]) });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "A member with this name already exists." });
    console.error("Member update failed:", error.message);
    res.status(500).json({ error: "Could not update member." });
  }
});

app.delete("/delete-member/:id", requireAdmin, requireDatabase, async (req, res) => {
  try {
    const result = await pool.query("DELETE FROM members WHERE member_id=$1", [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: "Member not found." });
    res.json({ message: "Member deleted." });
  } catch (error) {
    console.error("Member delete failed:", error.message);
    res.status(500).json({ error: "Could not delete member." });
  }
});

app.post("/update-weight/:id", requireAdmin, requireDatabase, async (req, res) => {
  const weight = Number(req.body && req.body.weight);
  if (!Number.isFinite(weight) || weight <= 0) return res.status(400).json({ error: "Enter a valid weight." });
  try {
    const result = await pool.query(
      `UPDATE members SET weight=$2,weights=weights || $3::jsonb,updated_at=NOW()
       WHERE member_id=$1 RETURNING *`,
      [req.params.id,weight,JSON.stringify([{ date: req.body.date || new Date().toISOString().slice(0,10), weight }])]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Member not found." });
    res.json({ message: "Weight updated.", member: toMember(result.rows[0]) });
  } catch (error) {
    console.error("Weight update failed:", error.message);
    res.status(500).json({ error: "Could not update weight." });
  }
});

const chatRequests = new Map();
function chatRateLimit(req, res, next) {
  const now = Date.now();
  const recent = (chatRequests.get(req.ip) || []).filter(t => now - t < 10 * 60 * 1000);
  if (recent.length >= 20) return res.status(429).json({ error: "Too many messages. Please wait a few minutes and try again." });
  recent.push(now);
  chatRequests.set(req.ip, recent);
  next();
}
const GYM_INSTRUCTIONS = `
You are the friendly AI customer assistant for DigiTech Fitness & Wellness Lab, Ishiara Branch, Kenya.
Reply naturally, helpfully and concisely in English or Kiswahili, matching the visitor's language.
Daily membership KSh 100; weekly KSh 600; monthly KSh 2,000. One-time registration KSh 400 separately.
Fees are paid in advance; no credit. Location: ten metres from SDA Church gate, Njuguna Building/shop adjacent to Ishiara Police Station, Ishiara, Embu County, Kenya.
WhatsApp/phone: 0701 055 560 (https://wa.me/254701055560).
Do not invent opening hours, promotions, facilities, qualifications, or payment details. Do not diagnose or prescribe medical treatment.
Never request ID numbers, passwords, M-Pesa PINs, or sensitive personal information in this public chat.
`;
app.post("/api/chat", chatRateLimit, async (req, res) => {
  if (!openai) return res.status(503).json({ error: "AI is not connected. Please WhatsApp 0701 055 560." });
  const messages = Array.isArray(req.body && req.body.messages) ? req.body.messages.slice(-12) : [];
  const safeMessages = messages.filter(m => m && ["user","assistant"].includes(m.role) && typeof m.content === "string")
    .map(m => ({ role: m.role, content: m.content.slice(0,1500) }));
  if (!safeMessages.length || safeMessages[safeMessages.length - 1].role !== "user" || !safeMessages[safeMessages.length - 1].content.trim()) {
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
    if (!response.output_text) throw new Error("Empty AI response");
    res.json({ reply: response.output_text });
  } catch (error) {
    console.error("AI chat error:", error.message);
    res.status(502).json({ error: "Assistant temporarily unavailable. Please WhatsApp 0701 055 560." });
  }
});

app.use(express.static(PUBLIC_DIR, { index: false }));
app.get("/health", (req, res) => res.status(databaseReady ? 200 : 503).json({
  status: databaseReady ? "ok" : "starting",
  databaseConfigured: Boolean(pool),
  databaseReady,
  aiConfigured: Boolean(openai)
}));

async function start() {
  try {
    await initializeDatabase();
    console.log("DigiTech database connected and ready.");
  } catch (error) {
    console.error("Database initialization failed:", error.message);
  }
  app.listen(PORT, "0.0.0.0", () => console.log("DigiTech server running on port " + PORT));
}
start();
