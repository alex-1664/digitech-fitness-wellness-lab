const express = require("express");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");
const OpenAI = require("openai");
const { initializeFinanceShop, registerFinanceShopRoutes } = require("./financeShop");
const { initializeMemberPortal, registerMemberPortalRoutes } = require("./memberPortal");
const { initializeArrears, registerArrearsRoutes } = require("./arrears");

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const COOKIE_NAME = "digitech_admin";
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;

app.disable("x-powered-by");
app.set("trust proxy", 1);
// Baseline browser security headers. CSP is intentionally omitted until inline assets are migrated.
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});
app.use(express.json({ limit: "8mb" }));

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

  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS membership_start_date DATE");
  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS member_since DATE");
  await pool.query("UPDATE members SET member_since=COALESCE(member_since,membership_start_date,reg_date) WHERE member_since IS NULL");
  await pool.query("ALTER TABLE members ALTER COLUMN member_since SET DEFAULT CURRENT_DATE");
  await pool.query("ALTER TABLE members ALTER COLUMN member_since SET NOT NULL");
  await pool.query("UPDATE members SET membership_start_date=reg_date WHERE membership_start_date IS NULL");
  await pool.query("ALTER TABLE members ALTER COLUMN membership_start_date SET DEFAULT CURRENT_DATE");
  await pool.query("ALTER TABLE members ALTER COLUMN membership_start_date SET NOT NULL");
  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS expires_on DATE");
  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS gender TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS medical_condition_status TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS medical_conditions JSONB NOT NULL DEFAULT '[]'::jsonb");
  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS medical_condition_details TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS medication_status TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS injuries TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS fitness_goals JSONB NOT NULL DEFAULT '[]'::jsonb");
  await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS qr_token TEXT");
  await pool.query("UPDATE members SET qr_token=md5(random()::text || clock_timestamp()::text || member_id) WHERE qr_token IS NULL");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS members_qr_token_unique ON members(qr_token)");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id BIGSERIAL PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES members(member_id) ON DELETE CASCADE,
      amount NUMERIC(10,2) NOT NULL CHECK (amount > 0),
      payment_type TEXT NOT NULL CHECK (payment_type IN ('registration','membership','other')),
      method TEXT NOT NULL DEFAULT 'Cash',
      reference TEXT NOT NULL DEFAULT '',
      paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS receipt_name TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS receipt_amount NUMERIC(10,2)");
  await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS receipt_method TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS receipt_paid_at DATE");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS mpesa_transactions (
      id BIGSERIAL PRIMARY KEY,
      request_reference TEXT NOT NULL UNIQUE,
      member_id TEXT NOT NULL REFERENCES members(member_id) ON DELETE CASCADE,
      amount NUMERIC(10,2) NOT NULL CHECK (amount > 0),
      payment_type TEXT NOT NULL CHECK (payment_type IN ('registration','membership','other')),
      phone TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated','pending','success','failed')),
      merchant_request_id TEXT,
      checkout_request_id TEXT UNIQUE,
      result_code TEXT,
      result_description TEXT,
      mpesa_receipt TEXT UNIQUE,
      payment_id BIGINT REFERENCES payments(id),
      callback_payload JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS mpesa_transactions_member_created_idx ON mpesa_transactions(member_id, created_at DESC)");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS attendance (
      id BIGSERIAL PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES members(member_id) ON DELETE CASCADE,
      check_in TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      check_out TIMESTAMPTZ
    )
  `);
  // Preserve pre-upgrade attendance while recording the method for all new check-ins.
  await pool.query("ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_in_method TEXT");
  await pool.query("UPDATE attendance SET check_in_method='legacy' WHERE check_in_method IS NULL");
  await pool.query("ALTER TABLE attendance ALTER COLUMN check_in_method SET DEFAULT 'manual'");
  await pool.query("ALTER TABLE attendance ALTER COLUMN check_in_method SET NOT NULL");
  // Snapshot the member's plan at check-in so later plan changes never rewrite old revenue.
  // Older attendance rows remain at zero and are not retroactively charged.
  await pool.query("ALTER TABLE attendance ADD COLUMN IF NOT EXISTS plan_at_checkin TEXT");
  await pool.query("ALTER TABLE attendance ADD COLUMN IF NOT EXISTS daily_revenue_amount NUMERIC(10,2) NOT NULL DEFAULT 0");
  await pool.query("CREATE INDEX IF NOT EXISTS attendance_daily_revenue_checkin_idx ON attendance(check_in) WHERE daily_revenue_amount > 0");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_reactivation_sms (
      id BIGSERIAL PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES members(member_id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'sending',
      provider_reference TEXT,
      provider_response TEXT NOT NULL DEFAULT '',
      sent_month TEXT NOT NULL,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("ALTER TABLE member_reactivation_sms ADD COLUMN IF NOT EXISTS delivery_status_at TIMESTAMPTZ");
  await pool.query("CREATE INDEX IF NOT EXISTS member_reactivation_sms_member_date_idx ON member_reactivation_sms(member_id,sent_at DESC)");
  await pool.query("DROP INDEX IF EXISTS member_reactivation_sms_month_guard");
  await pool.query("CREATE UNIQUE INDEX member_reactivation_sms_month_guard ON member_reactivation_sms(member_id,sent_month) WHERE status IN ('sending','submitted','delivered','undelivered')");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS holiday_sms_log (
      id BIGSERIAL PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES members(member_id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'sending',
      provider_reference TEXT,
      provider_response TEXT NOT NULL DEFAULT '',
      delivery_status_at TIMESTAMPTZ,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS holiday_sms_log_sent_at_idx ON holiday_sms_log(sent_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS holiday_sms_log_provider_ref_idx ON holiday_sms_log(provider_reference)");
  await pool.query("CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS website_pageviews (
      id BIGSERIAL PRIMARY KEY,
      visitor_key TEXT NOT NULL,
      page_path TEXT NOT NULL,
      referrer_host TEXT NOT NULL DEFAULT '',
      device_type TEXT NOT NULL DEFAULT 'Other',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query("CREATE INDEX IF NOT EXISTS website_pageviews_created_idx ON website_pageviews(created_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS website_pageviews_path_idx ON website_pageviews(page_path,created_at DESC)");

  await pool.query("CREATE TABLE IF NOT EXISTS admin_credentials (username TEXT PRIMARY KEY, password_hash TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  await initializeFinanceShop(pool);
  await initializeArrears(pool);
  await initializeMemberPortal(pool);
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

app.post("/api/auth/login", loginRateLimit, async (req, res) => {
  const { username, password } = req.body || {};
  if (!process.env.SESSION_SECRET) return res.status(503).json({ error: "Admin login has not been configured by the site administrator." });
  const expectedUser = process.env.ADMIN_USERNAME || "admin";
  if (!safeEqual(username, expectedUser) || !password) return res.status(401).json({ error: "Invalid username or password." });
  try {
    let valid = false;
    if (pool && databaseReady) {
      const saved = await pool.query("SELECT password_hash FROM admin_credentials WHERE username=$1", [expectedUser]);
      if (saved.rowCount) { const [salt, hash] = saved.rows[0].password_hash.split(":"); valid = safeEqual(crypto.scryptSync(String(password), salt, 64).toString("hex"), hash); }
      else valid = Boolean(process.env.ADMIN_PASSWORD) && safeEqual(password, process.env.ADMIN_PASSWORD);
    } else valid = Boolean(process.env.ADMIN_PASSWORD) && safeEqual(password, process.env.ADMIN_PASSWORD);
    if (!valid) return res.status(401).json({ error: "Invalid username or password." });
    const token = sign({ user: expectedUser, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS });
    res.setHeader("Set-Cookie", COOKIE_NAME + "=" + encodeURIComponent(token) + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" + SESSION_TTL_SECONDS);
    res.json({ ok: true, redirect: "/dashboard.html" });
  } catch (error) { console.error("Admin login failed:", error.message); res.status(503).json({ error: "Admin sign-in is temporarily unavailable." }); }
});
app.post("/api/auth/forgot-password", loginRateLimit, requireDatabase, async (req, res) => {
  const recoveryCode = String(req.body.recoveryCode || ""), newPassword = String(req.body.newPassword || "");
  const expectedUser = process.env.ADMIN_USERNAME || "admin";
  if (!process.env.ADMIN_RECOVERY_CODE) return res.status(503).json({ error: "Password recovery has not been configured. Ask the site administrator to set ADMIN_RECOVERY_CODE in Render." });
  if (!safeEqual(recoveryCode, process.env.ADMIN_RECOVERY_CODE)) return res.status(401).json({ error: "Recovery code is incorrect." });
  if (newPassword.length < 12) return res.status(400).json({ error: "Choose a password with at least 12 characters." });
  try {
    const salt = crypto.randomBytes(16).toString("hex"), hash = crypto.scryptSync(newPassword, salt, 64).toString("hex");
    await pool.query("INSERT INTO admin_credentials(username,password_hash,updated_at) VALUES($1,$2,NOW()) ON CONFLICT(username) DO UPDATE SET password_hash=EXCLUDED.password_hash,updated_at=NOW()", [expectedUser, salt + ":" + hash]);
    res.json({ ok: true, message: "Password updated. You can now sign in with your new password." });
  } catch (error) { console.error("Password reset failed:", error.message); res.status(500).json({ error: "Could not reset the password. Please try again." }); }
});

app.post("/api/analytics/track", async (req,res)=>{
  if(!pool||!databaseReady)return res.status(204).end();
  try{
    const body=req.body||{},visitor=String(body.visitorId||"").slice(0,80),page=String(body.page||"/").slice(0,180);
    if(!/^[a-zA-Z0-9_-]{12,80}$/.test(visitor)||!page.startsWith("/")||page.startsWith("/dashboard")||page.startsWith("/login")||page.startsWith("/member"))return res.status(204).end();
    const ua=String(req.headers["user-agent"]||"").toLowerCase();
    if(/bot|crawler|spider|preview|facebookexternalhit|whatsapp/i.test(ua))return res.status(204).end();
    const ref=String(body.referrer||"");
    let host="Direct";
    try{if(ref){const u=new URL(ref);host=u.hostname.replace(/^www\./,"");}}catch(_){}
    const device=/mobile|android|iphone/i.test(ua)?"Mobile":/ipad|tablet/i.test(ua)?"Tablet":"Desktop";
    const key=crypto.createHash("sha256").update(visitor).digest("hex");
    await pool.query("INSERT INTO website_pageviews(visitor_key,page_path,referrer_host,device_type) VALUES($1,$2,$3,$4)",[key,page,host,device]);
  }catch(e){console.error("Website analytics track failed:",e.message);}
  res.status(204).end();
});
app.get("/api/analytics/summary",requireAdmin,requireDatabase,async(req,res)=>{
  try{
    const [totals,days,pages,sources,devices]=await Promise.all([
      pool.query("SELECT COUNT(*)::int AS views,COUNT(DISTINCT visitor_key)::int AS visitors,COUNT(*) FILTER(WHERE created_at>=NOW()-INTERVAL '24 hours')::int AS views24,COUNT(DISTINCT visitor_key) FILTER(WHERE created_at>=NOW()-INTERVAL '24 hours')::int AS visitors24 FROM website_pageviews WHERE created_at>=NOW()-INTERVAL '30 days'"),
      pool.query("SELECT TO_CHAR(d.day,'Mon DD') AS day,COUNT(p.id)::int AS views,COUNT(DISTINCT p.visitor_key)::int AS visitors FROM generate_series(CURRENT_DATE-INTERVAL '6 days',CURRENT_DATE,INTERVAL '1 day') d(day) LEFT JOIN website_pageviews p ON p.created_at>=d.day AND p.created_at<d.day+INTERVAL '1 day' GROUP BY d.day ORDER BY d.day"),
      pool.query("SELECT page_path AS page,COUNT(*)::int AS views FROM website_pageviews WHERE created_at>=NOW()-INTERVAL '30 days' GROUP BY page_path ORDER BY views DESC LIMIT 10"),
      pool.query("SELECT referrer_host AS source,COUNT(*)::int AS visits FROM website_pageviews WHERE created_at>=NOW()-INTERVAL '30 days' GROUP BY referrer_host ORDER BY visits DESC LIMIT 10"),
      pool.query("SELECT device_type AS device,COUNT(*)::int AS visits FROM website_pageviews WHERE created_at>=NOW()-INTERVAL '30 days' GROUP BY device_type ORDER BY visits DESC")
    ]);
    res.json({totals:totals.rows[0],days:days.rows,pages:pages.rows,sources:sources.rows,devices:devices.rows});
  }catch(e){console.error("Website analytics summary failed:",e.message);res.status(500).json({error:"Could not load website analytics."});}
});
app.get("/api/site-settings", async (req, res) => {
  if (!pool || !databaseReady) return res.json({});
  try { const result = await pool.query("SELECT value FROM site_settings WHERE key='public'"); res.json(result.rowCount ? result.rows[0].value : {}); }
  catch (error) { console.error("Site settings read failed:", error.message); res.json({}); }
});
app.put("/api/site-settings", requireAdmin, requireDatabase, async (req, res) => {
  const settings = req.body || {};
  const logo = typeof settings.logo === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(settings.logo) && settings.logo.length <= 2800000 ? settings.logo : "";
  const wallpaper = typeof settings.wallpaper === "string" && /^https:\/\//i.test(settings.wallpaper) ? settings.wallpaper.slice(0,2000) : "";
  const gallery = Array.isArray(settings.gallery) ? settings.gallery.filter(x => typeof x === "string" && /^https:\/\//i.test(x)).slice(0,8).map(x=>x.slice(0,2000)) : [];
  try {
    const previous = await pool.query("SELECT value FROM site_settings WHERE key='public'");
    const old = previous.rowCount ? previous.rows[0].value : {};
    const value = { logo: logo || old.logo || "", wallpaper: wallpaper || old.wallpaper || "", gallery: gallery.length ? gallery : (old.gallery || []) };
    await pool.query("INSERT INTO site_settings(key,value,updated_at) VALUES('public',$1::jsonb,NOW()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()", [JSON.stringify(value)]);
    res.json({ ok: true, message: "Website branding saved." });
  } catch (error) { console.error("Site settings save failed:", error.message); res.status(500).json({ error: "Could not save website branding." }); }
});
app.get("/api/auth/me", (req, res) => {
  if (!isAuthenticated(req)) return res.status(401).json({ authenticated: false });
  res.json({ authenticated: true, username: process.env.ADMIN_USERNAME || "admin" });
});
app.post("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", COOKIE_NAME + "=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0");
  res.json({ ok: true });
});

app.get("/", (req, res) => res.sendFile(path.join(PUBLIC_DIR, "index.html")));
app.get("/index.html", (req, res) => res.sendFile(path.join(PUBLIC_DIR, "index.html")));
app.get("/dashboard.html", (req, res, next) => isAuthenticated(req) ? res.sendFile(path.join(PUBLIC_DIR, "dashboard.html")) : res.redirect("/login.html"));
app.get("/member-portal-admin.html", (req, res) => isAuthenticated(req) ? res.sendFile(path.join(PUBLIC_DIR, "member-portal-admin.html")) : res.redirect("/login.html"));
app.get("/branding.html", (req, res) => isAuthenticated(req) ? res.sendFile(path.join(PUBLIC_DIR, "branding.html")) : res.redirect("/login.html"));

function toMember(row) {
  return {
    id: row.member_id,
    memberId: row.member_id,
    qrToken: row.qr_token,
    name: row.name,
    phone: row.phone,
    gender: row.gender || "",
    medicalConditionStatus: row.medical_condition_status || "",
    medicalConditions: Array.isArray(row.medical_conditions) ? row.medical_conditions : [],
    medicalConditionDetails: row.medical_condition_details || "",
    medicationStatus: row.medication_status || "",
    injuries: row.injuries || "",
    fitnessGoals: Array.isArray(row.fitness_goals) ? row.fitness_goals : [],
    emergencyName: row.emergency_name,
    emergencyPhone: row.emergency_phone,
    weight: Number(row.weight),
    plan: row.plan,
    regFee: Number(row.registration_fee),
    membershipFee: Number(row.membership_fee),
    amount: Number(row.membership_fee),
    regDate: row.reg_date,
    membershipStartDate: row.membership_start_date,
    memberSince: row.member_since || row.membership_start_date || row.reg_date,
    expiresOn: row.expires_on || null,
    photo: row.photo || "",
    weights: row.weights || []
  };
}
function normalizeMember(input) {
  const m = input || {};
  const id = String(m.id || m.memberId || "").trim();
  const name = String(m.name || "").trim();
  const phone = String(m.phone || "").trim();
  const gender = String(m.gender || "").trim();
  const medicalConditionStatus = String(m.medicalConditionStatus || "").trim();
  const medicalConditionDetails = String(m.medicalConditionDetails || "").trim().slice(0,1500);
  const medicationStatus = String(m.medicationStatus || "").trim();
  const injuries = String(m.injuries || "").trim().slice(0,1500);
  const allowedMedicalConditions = ["High blood pressure","Diabetes","Depression","Asthma","Other"];
  const allowedFitnessGoals = ["Weight loss","Muscle Building","Tummy trimming","General Fitness","Stress Relief","Medical/Health Reasons","Glutes strength/Toning"];
  const medicalConditions = Array.isArray(m.medicalConditions) ? [...new Set(m.medicalConditions.map(v=>String(v)).filter(v=>allowedMedicalConditions.includes(v)))] : [];
  const fitnessGoals = Array.isArray(m.fitnessGoals) ? [...new Set(m.fitnessGoals.map(v=>String(v)).filter(v=>allowedFitnessGoals.includes(v)))] : [];
  const emergencyName = String(m.emergencyName || "").trim();
  const emergencyPhone = String(m.emergencyPhone || "").trim();
  const plan = String(m.plan || "Daily");
  const weight = Number(m.weight || 0);
  const regFee = Number(m.regFee || 0);  const membershipFee = Number(m.membershipFee ?? m.amount ?? 0);
  const photo = typeof m.photo === "string" ? m.photo : "";
  const membershipStartDate = String(m.membershipStartDate || m.membership_start_date || new Date().toISOString().slice(0,10));
  const memberSince = String(m.memberSince || m.member_since || membershipStartDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(membershipStartDate) || Number.isNaN(Date.parse(membershipStartDate+"T00:00:00Z"))) throw new Error("Choose a valid membership coverage start date.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(memberSince) || Number.isNaN(Date.parse(memberSince+"T00:00:00Z")) || memberSince > new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"})) throw new Error("Choose a valid first day at the gym (today or earlier).");
  if (!id || !name || !phone || !emergencyName || !emergencyPhone) throw new Error("Complete all required member details.");
  if (!["Male", "Female"].includes(gender)) throw new Error("Choose Male or Female for member gender.");
  if (!["","Yes","No"].includes(medicalConditionStatus) || !["","Yes","No"].includes(medicationStatus)) throw new Error("Choose Yes or No for the health questions, or leave them unanswered.");
  if (!["Daily", "Weekly", "Monthly"].includes(plan)) throw new Error("Choose a valid membership plan.");
  if (![weight, regFee, membershipFee].every(Number.isFinite) || weight < 0 || regFee < 0 || membershipFee < 0) throw new Error("Enter valid amounts and weight.");
  if (photo.length > 3_500_000) throw new Error("Member photo is too large. Please use a smaller image.");
  return { id, name, phone, gender, medicalConditionStatus, medicalConditions, medicalConditionDetails, medicationStatus, injuries, fitnessGoals, emergencyName, emergencyPhone, plan, weight, regFee, membershipFee, membershipStartDate, memberSince, photo };
}

async function sendRegistrationSms(member) {
  const apiKey = process.env.MACRASMS_API_KEY;
  const apiUrl = process.env.MACRASMS_API_URL || "https://sms.macrasms.com/api/v1/";
  const senderId = process.env.MACRASMS_SENDER_ID;
  if (!apiKey || !senderId) {
    return { sent: false, message: "SMS is not configured yet. Add MACRASMS_API_KEY and MACRASMS_SENDER_ID in Render." };
  }

  let phone = String(member.phone || "").replace(/[\s()-]/g, "");
  if (/^0[17]\d{8}$/.test(phone)) phone = "254" + phone.slice(1);
  else if (/^\+254[17]\d{8}$/.test(phone)) phone = phone.slice(1);
  else if (!/^254[17]\d{8}$/.test(phone)) {
    return { sent: false, message: "Member saved, but the phone number is not a valid Kenyan mobile number for SMS." };
  }

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : hour < 21 ? "Good evening" : "Good night";
  const message = `${greeting} ${member.name}, we have received your registration at DigiTech Fitness & Wellness Lab. Welcome! Where Sweat Writes Success — Grind. Grow. Glow.`;

  try {
    const response = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiKey,
        "X-Sender-Id": senderId,
        "Accept": "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ recipients: [phone], message_text: message }),
      signal: AbortSignal.timeout(15000)
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data && data.success === true) {
      const sandboxNote = data.sandbox ? " (sandbox test only; no real SMS was sent)" : "";
      return { sent: true, message: "MacraSMS accepted the message" + sandboxNote + "." , messageId: data.message_id || null };
    }
    const detail = data && data.error ? data.error : "Provider rejected the request.";
    console.error("MacraSMS registration SMS was not accepted:", detail);
    return { sent: false, message: "Member saved, but SMS was not accepted: " + String(detail).slice(0, 180) };
  } catch (error) {
    console.error("MacraSMS registration SMS request failed:", error.message);
    return { sent: false, message: "Member saved, but SMS service could not be reached." };
  }
}

app.post(["/add-member", "/api/members"], requireAdmin, requireDatabase, async (req, res) => {
  let m;
  try { m = normalizeMember(req.body); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  const subscriptionMonth=String(req.body.subscriptionMonth||"");
  if(m.plan==="Monthly" && m.membershipFee>0 && !/^\d{4}-(0[1-9]|1[0-2])$/.test(subscriptionMonth)) return res.status(400).json({error:"Select the month this monthly subscription covers."});
  const weights = Array.isArray(req.body.weights) ? req.body.weights : [{ date: new Date().toISOString().slice(0, 10), weight: m.weight }];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `INSERT INTO members (member_id,name,phone,gender,emergency_name,emergency_phone,weight,plan,registration_fee,membership_fee,reg_date,membership_start_date,member_since,photo,weights,expires_on,medical_condition_status,medical_conditions,medical_condition_details,medication_status,injuries,fitness_goals)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CURRENT_DATE,$11::date,$12::date,$13,$14::jsonb,CASE WHEN $10::numeric > 0 THEN CASE WHEN $8::text='Monthly' THEN (($15||'-01')::date+INTERVAL '1 month - 1 day')::date ELSE $11::date + CASE $8::text WHEN 'Daily' THEN 1 ELSE 7 END END ELSE NULL END,$16,$17::jsonb,$18,$19,$20,$21::jsonb) RETURNING *`,
      [m.id,m.name,m.phone,m.gender,m.emergencyName,m.emergencyPhone,m.weight,m.plan,m.regFee,m.membershipFee,m.membershipStartDate,m.memberSince,m.photo || null,JSON.stringify(weights),subscriptionMonth || null,m.medicalConditionStatus,JSON.stringify(m.medicalConditions),m.medicalConditionDetails,m.medicationStatus,m.injuries,JSON.stringify(m.fitnessGoals)]
    );
    if (m.regFee > 0) await client.query("INSERT INTO payments(member_id,amount,payment_type,method,reference,plan_at_payment,registration_month) VALUES($1,$2,'registration','Opening balance','Registration at sign-up',$3,TO_CHAR($4::date,'YYYY-MM'))",[m.id,m.regFee,m.plan,m.membershipStartDate]);
    if (m.membershipFee > 0) await client.query("INSERT INTO payments(member_id,amount,payment_type,method,reference,plan_at_payment,subscription_month) VALUES($1,$2,'membership','Opening balance','Membership at sign-up',$3,$4)",[m.id,m.membershipFee,m.plan,m.plan==="Monthly"?subscriptionMonth:null]);
    await client.query("COMMIT");
    const sms = await sendRegistrationSms(m);
    const responsePayload = {
      message: "Member saved successfully in PostgreSQL.",
      member: toMember(result.rows[0]),
      smsSent: Boolean(sms.sent),
      smsMessage: String(sms.message || "")
    };
    return res.status(201).json(responsePayload);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error.code === "23505") return res.status(409).json({ error: "A member with this ID or name already exists." });
    console.error("Member insert failed:", error.message);
    res.status(500).json({ error: "Could not save this member. Please try again." });
  } finally {
    client.release();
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
  const weightDate=String(req.body.weightDate||new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"}));
  if(!/^\d{4}-\d{2}-\d{2}$/.test(weightDate)||Number.isNaN(Date.parse(weightDate+"T00:00:00Z"))) return res.status(400).json({error:"Choose a valid weight measurement date."});
  try {
    const result = await pool.query(
      `UPDATE members SET name=$2,phone=$3,gender=$4,emergency_name=$5,emergency_phone=$6,weight=$7,
       weights=CASE WHEN weight IS DISTINCT FROM $7::numeric THEN
         (SELECT COALESCE(jsonb_agg(item ORDER BY item->>'date'),'[]'::jsonb) FROM (
           SELECT hist.item FROM jsonb_array_elements(COALESCE(weights,'[]'::jsonb)) AS hist(item) WHERE hist.item->>'date' <> $19::text
           UNION ALL SELECT jsonb_build_object('date',$19::text,'weight',$7::numeric)
         ) history)
       ELSE weights END,plan=$8,
       registration_fee=$9,membership_fee=$10,membership_start_date=$11::date,member_since=$20::date,expires_on=CASE WHEN $10::numeric > 0 THEN $11::date + CASE $8::text WHEN 'Daily' THEN 1 WHEN 'Weekly' THEN 7 ELSE 30 END ELSE NULL END,photo=COALESCE($12,photo),medical_condition_status=$13,medical_conditions=$14::jsonb,medical_condition_details=$15,medication_status=$16,injuries=$17,fitness_goals=$18,updated_at=NOW()
       WHERE member_id=$1 RETURNING *`,
      [m.id,m.name,m.phone,m.gender,m.emergencyName,m.emergencyPhone,m.weight,m.plan,m.regFee,m.membershipFee,m.membershipStartDate,m.photo || null,m.medicalConditionStatus,JSON.stringify(m.medicalConditions),m.medicalConditionDetails,m.medicationStatus,m.injuries,JSON.stringify(m.fitnessGoals),weightDate,m.memberSince]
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
  const date = String(req.body && req.body.date || new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"}));
  const today = new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
  if (!Number.isFinite(weight) || weight <= 0 || weight > 500) return res.status(400).json({ error: "Enter a valid weight between 1 and 500 kg." });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date+"T00:00:00Z")) || date > today) return res.status(400).json({ error: "Enter a valid measurement date. Future dates are not allowed." });
  try {
    const result = await pool.query(
      `UPDATE members SET weight=CASE WHEN $3::text >= COALESCE((SELECT MAX(hist.item->>'date') FROM jsonb_array_elements(COALESCE(weights,'[]'::jsonb)) AS hist(item)),$3::text) THEN $2 ELSE weight END,
       weights=(SELECT COALESCE(jsonb_agg(item ORDER BY item->>'date'),'[]'::jsonb) FROM (
         SELECT hist.item FROM jsonb_array_elements(COALESCE(weights,'[]'::jsonb)) AS hist(item) WHERE hist.item->>'date' <> $3
         UNION ALL SELECT jsonb_build_object('date',$3::text,'weight',$2::numeric)
       ) history),updated_at=NOW()
       WHERE member_id=$1 RETURNING *`,
      [req.params.id,weight,date]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Member not found." });
    res.json({ message: "Weight record saved.", member: toMember(result.rows[0]) });
  } catch (error) {
    console.error("Weight update failed:", error.message);
    res.status(500).json({ error: "Could not save the weight record." });
  }
});


async function sendPaymentSms(member, amount, paymentType) {
  const apiKey = process.env.MACRASMS_API_KEY;
  const apiUrl = process.env.MACRASMS_API_URL || "https://sms.macrasms.com/api/v1/";
  const senderId = process.env.MACRASMS_SENDER_ID;
  if (!apiKey || !senderId) return { sent: false, message: "SMS is not configured." };
  let phone = String(member.phone || "").replace(/[\s()-]/g, "");
  if (/^0[17]\d{8}$/.test(phone)) phone = "254" + phone.slice(1);
  else if (/^\+254[17]\d{8}$/.test(phone)) phone = phone.slice(1);
  else if (!/^254[17]\d{8}$/.test(phone)) return { sent: false, message: "Invalid Kenyan mobile number." };
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : hour < 21 ? "Good evening" : "Good night";
  const label = paymentType === "registration" ? "registration" : paymentType === "membership" ? "gym membership" : "payment";
  const message = `${greeting} ${member.name}, we have received your payment of KSh ${Number(amount).toLocaleString("en-KE")} for ${label} at DigiTech Fitness & Wellness Lab. Thank you!`;
  try {
    const response = await fetch(apiUrl, { method:"POST", headers:{ Authorization:"Bearer "+apiKey, "X-Sender-Id":senderId, Accept:"application/json", "Content-Type":"application/json" }, body:JSON.stringify({ recipients:[phone], message_text:message }), signal:AbortSignal.timeout(15000) });
    const data = await response.json().catch(()=>({}));
    return response.ok && data.success === true
      ? { sent:true, message:data.sandbox ? "Accepted in sandbox; no real SMS was sent." : "SMS accepted by MacraSMS." }
      : { sent:false, message:"Payment saved; SMS was not accepted by provider." };
  } catch (error) {
    console.error("Payment SMS failed:", error.message);
    return { sent:false, message:"Payment saved; SMS service could not be reached." };
  }
}


function mpesaConfig() {
  const required = ["MPESA_CONSUMER_KEY","MPESA_CONSUMER_SECRET","MPESA_SHORTCODE","MPESA_PASSKEY","MPESA_CALLBACK_TOKEN","APP_BASE_URL"];
  const missing = required.filter(k => !process.env[k]);
  if (missing.length) return { error: "M-Pesa is not configured in Render. Missing: " + missing.join(", ") };
  const base = String(process.env.APP_BASE_URL).replace(/\/$/, "");
  if (!base.startsWith("https://")) return { error: "APP_BASE_URL must be your public HTTPS Render URL." };
  return {
    base,
    shortcode: process.env.MPESA_SHORTCODE,
    passkey: process.env.MPESA_PASSKEY,
    key: process.env.MPESA_CONSUMER_KEY,
    secret: process.env.MPESA_CONSUMER_SECRET,
    env: process.env.MPESA_ENV === "production" ? "production" : "sandbox",
    transactionType: process.env.MPESA_TRANSACTION_TYPE || "CustomerPayBillOnline"
  };
}
function mpesaPhone(value) {
  let phone=String(value||"").replace(/[\s()-]/g,"");
  if(/^0[17]\d{8}$/.test(phone)) phone="254"+phone.slice(1);
  else if(/^\+254[17]\d{8}$/.test(phone)) phone=phone.slice(1);
  if(!/^254[17]\d{8}$/.test(phone)) throw new Error("Enter a valid Kenyan mobile number, for example 0712345678.");
  return phone;
}
function mpesaTimestamp() {
  const parts = new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + values.month + values.day + values.hour + values.minute + values.second;}
async function mpesaAccessToken(config) {
  const host=config.env==="production"?"https://api.safaricom.co.ke":"https://sandbox.safaricom.co.ke";
  const auth=Buffer.from(config.key+":"+config.secret).toString("base64");
  const response=await fetch(host+"/oauth/v1/generate?grant_type=client_credentials",{headers:{Authorization:"Basic "+auth,Accept:"application/json"},signal:AbortSignal.timeout(15000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok || !data.access_token) throw new Error(data.errorMessage||"Could not authenticate with Daraja.");
  return {token:data.access_token,host};
}
app.post("/api/mpesa/stkpush", requireAdmin, requireDatabase, async (req,res) => {
  const memberId=String(req.body.memberId||"").trim();
  const amount=Number(req.body.amount);
  const paymentType=String(req.body.paymentType||"membership");
  if(!memberId || !Number.isSafeInteger(amount) || amount<=0 || !["registration","membership","other"].includes(paymentType))
    return res.status(400).json({error:"Choose a member and enter a whole-number amount and payment type."});
  const config=mpesaConfig();
  if(config.error) return res.status(503).json({error:config.error});
  let phone;
  try { phone=mpesaPhone(req.body.phone || ""); }
  catch(error) { return res.status(400).json({error:error.message}); }
  const memberResult=await pool.query("SELECT member_id,name,phone,plan FROM members WHERE member_id=$1",[memberId]);
  const subscriptionMonth=paymentType==="membership" && memberResult.rows[0]?.plan==="Monthly" ? String(req.body.subscriptionMonth||"") : null;
  if(paymentType==="membership" && memberResult.rows[0]?.plan==="Monthly" && !/^\d{4}-(0[1-9]|1[0-2])$/.test(subscriptionMonth)) return res.status(400).json({error:"Select the month this monthly subscription covers."});
  if(!memberResult.rowCount) return res.status(404).json({error:"Member not found."});
  const reference="DG"+Date.now().toString(36).toUpperCase()+crypto.randomBytes(3).toString("hex").toUpperCase();
  try {
    await pool.query("INSERT INTO mpesa_transactions(request_reference,member_id,amount,payment_type,phone,status,subscription_month) VALUES($1,$2,$3,$4,$5,'initiated',$6)",[reference,memberId,amount,paymentType,phone,subscriptionMonth]);
    const {token,host}=await mpesaAccessToken(config);
    const timestamp=mpesaTimestamp();
    const password=Buffer.from(config.shortcode+config.passkey+timestamp).toString("base64");
    const payload={
      BusinessShortCode:config.shortcode,Password:password,Timestamp:timestamp,
      TransactionType:config.transactionType,Amount:amount,PartyA:phone,PartyB:config.shortcode,
      PhoneNumber:phone,CallBackURL:config.base+"/api/mpesa/callback/"+encodeURIComponent(process.env.MPESA_CALLBACK_TOKEN),
      AccountReference:String(process.env.MPESA_ACCOUNT_REFERENCE || reference.slice(0,12)).slice(0,12),TransactionDesc:"DigiTech "+paymentType+" payment"
    };
    const response=await fetch(host+"/mpesa/stkpush/v1/processrequest",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok || data.ResponseCode!=="0" || !data.CheckoutRequestID) {
      await pool.query("UPDATE mpesa_transactions SET status='failed',result_description=$2,updated_at=NOW() WHERE request_reference=$1",[reference,String(data.errorMessage||data.ResponseDescription||"Daraja rejected the STK request").slice(0,500)]);
      return res.status(502).json({error:data.errorMessage||data.ResponseDescription||"Safaricom did not accept the STK request."});
    }
    await pool.query("UPDATE mpesa_transactions SET status='pending',merchant_request_id=$2,checkout_request_id=$3,updated_at=NOW() WHERE request_reference=$1",[reference,data.MerchantRequestID||null,data.CheckoutRequestID]);
    res.status(202).json({message:"STK prompt sent to "+phone+". Ask the member to enter their M-Pesa PIN. Payment will be recorded after Safaricom confirms it.",reference,checkoutRequestId:data.CheckoutRequestID});
  } catch(error) {
    await pool.query("UPDATE mpesa_transactions SET status='failed',result_description=$2,updated_at=NOW() WHERE request_reference=$1",[reference,String(error.message).slice(0,500)]).catch(()=>{});
    console.error("Daraja STK request failed:",error.message);
    res.status(502).json({error:"Could not initiate M-Pesa payment. Check Daraja credentials and Render logs."});
  }
});
app.post("/api/mpesa/callback/:token", async (req,res) => {
  if(!safeEqual(req.params.token,process.env.MPESA_CALLBACK_TOKEN)) return res.status(404).json({error:"Not found."});
  // Daraja callback: acknowledge promptly; reconcile using the unique CheckoutRequestID.
  res.status(200).json({ResultCode:0,ResultDesc:"Accepted"});
  const callback=req.body&&req.body.Body&&req.body.Body.stkCallback;
  if(!callback || !callback.CheckoutRequestID) return;
  const checkoutId=String(callback.CheckoutRequestID);
  const resultCode=String(callback.ResultCode);
  const items=callback.CallbackMetadata&&Array.isArray(callback.CallbackMetadata.Item)?callback.CallbackMetadata.Item:[];
  const meta={}; items.forEach(item=>{if(item&&item.Name)meta[item.Name]=item.Value;});
  const client=await pool.connect().catch(()=>null);
  if(!client) return;
  try {
    await client.query("BEGIN");
    const found=await client.query("SELECT * FROM mpesa_transactions WHERE checkout_request_id=$1 FOR UPDATE",[checkoutId]);
    if(!found.rowCount || found.rows[0].status==="success" || found.rows[0].status==="failed"){await client.query("COMMIT");return;}
    const tx=found.rows[0];
    if(resultCode!=="0") {
      await client.query("UPDATE mpesa_transactions SET status='failed',result_code=$2,result_description=$3,callback_payload=$4::jsonb,updated_at=NOW() WHERE id=$1",[tx.id,resultCode,String(callback.ResultDesc||"Payment failed").slice(0,500),JSON.stringify(req.body)]);
      await client.query("COMMIT");return;
    }
    const paidAmount=Number(meta.Amount);
    const receipt=String(meta.MpesaReceiptNumber||"");
    const paidPhone=String(meta.PhoneNumber||"");
    if(!Number.isFinite(paidAmount)||paidAmount!==Number(tx.amount)||!receipt) {
      await client.query("UPDATE mpesa_transactions SET status='failed',result_code=$2,result_description=$3,callback_payload=$4::jsonb,updated_at=NOW() WHERE id=$1",[tx.id,resultCode,"Callback amount/receipt validation failed",JSON.stringify(req.body)]);
      await client.query("COMMIT");return;
    }
    const member=await client.query("SELECT member_id,name,phone,plan,membership_start_date FROM members WHERE member_id=$1",[tx.member_id]);
    if(!member.rowCount) throw new Error("Member linked to successful M-Pesa payment no longer exists.");
    const registrationMonth=tx.payment_type==="registration" ? String(member.rows[0].membership_start_date).slice(0,7) : null;
    const payment=await client.query("INSERT INTO payments(member_id,amount,payment_type,method,reference,plan_at_payment,subscription_month,registration_month) VALUES($1,$2,$3,'M-Pesa',$4,$5,$6,$7) RETURNING id",[tx.member_id,paidAmount,tx.payment_type,receipt,member.rows[0].plan,tx.subscription_month,registrationMonth]);
    if(tx.payment_type==="registration") await client.query("UPDATE members SET registration_fee=registration_fee+$2,updated_at=NOW() WHERE member_id=$1",[tx.member_id]);
    if(tx.payment_type==="membership") {
      if(member.rows[0].plan==="Monthly" && tx.subscription_month) await client.query("UPDATE members SET membership_fee=membership_fee+$2,expires_on=(($3||'-01')::date+INTERVAL '1 month - 1 day')::date,updated_at=NOW() WHERE member_id=$1",[tx.member_id,paidAmount,tx.subscription_month]);
      else {const days=member.rows[0].plan==="Daily"?1:7;await client.query("UPDATE members SET membership_fee=membership_fee+$2,expires_on=(GREATEST(COALESCE(expires_on,CURRENT_DATE),CURRENT_DATE)+($3::text||' days')::interval)::date,updated_at=NOW() WHERE member_id=$1",[tx.member_id,paidAmount,days]);}
    }
    await client.query("UPDATE mpesa_transactions SET status='success',result_code=$2,result_description=$3,mpesa_receipt=$4,payment_id=$5,callback_payload=$6::jsonb,updated_at=NOW() WHERE id=$1",[tx.id,resultCode,String(callback.ResultDesc||"Success").slice(0,500),receipt,payment.rows[0].id,JSON.stringify(req.body)]);
    await client.query("COMMIT");
    sendPaymentSms({name:member.rows[0].name,phone:member.rows[0].phone},paidAmount,tx.payment_type).catch(()=>{});
  } catch(error) {
    await client.query("ROLLBACK").catch(()=>{});
    console.error("Daraja callback reconciliation failed:",error.message);
  } finally { client.release(); }
});
app.get("/api/mpesa/status/:reference", requireAdmin, requireDatabase, async (req,res) => {
  const result=await pool.query("SELECT request_reference AS reference,status,amount,payment_type AS \"paymentType\",phone,mpesa_receipt AS \"receipt\",result_description AS \"description\",created_at AS \"createdAt\" FROM mpesa_transactions WHERE request_reference=$1",[req.params.reference]);
  if(!result.rowCount) return res.status(404).json({error:"M-Pesa request not found."});
  res.json(result.rows[0]);
});

app.get("/api/payments", requireAdmin, requireDatabase, async (req,res) => {
  try {
    const result = await pool.query(`SELECT p.id,p.member_id AS "memberId",m.name,p.amount,p.payment_type AS "paymentType",p.method,p.reference,p.paid_at AS "paidAt",p.plan_at_payment AS "planAtPayment",p.subscription_month AS "subscriptionMonth",p.period_start_date AS "periodStartDate",p.period_end_date AS "periodEndDate",p.receipt_name AS "receiptName",p.receipt_amount AS "receiptAmount",p.description,p.receipt_method AS "receiptMethod",p.receipt_paid_at AS "receiptPaidAt",m.phone FROM payments p JOIN members m ON m.member_id=p.member_id ORDER BY p.paid_at DESC LIMIT 500`);
    res.json(result.rows);
  } catch(error) { console.error("Payments list failed:",error.message); res.status(500).json({error:"Could not load payments."}); }
});

app.put("/api/payments/:id/receipt", requireAdmin, requireDatabase, async (req,res) => {
  const id=String(req.params.id||"");
  const receiptName=String(req.body.receiptName||"").trim().slice(0,120);
  const description=String(req.body.description||"").trim().slice(0,180);
  const receiptAmount=Number(req.body.receiptAmount);
  const receiptMethod=String(req.body.receiptMethod||"Cash").trim();
  const receiptPaidAt=String(req.body.receiptPaidAt||"").trim();
  if(!/^\d+$/.test(id)||!receiptName||!description||!Number.isFinite(receiptAmount)||receiptAmount<=0||!["Cash","M-Pesa","Paybill"].includes(receiptMethod)||!/^\d{4}-\d{2}-\d{2}$/.test(receiptPaidAt)) {
    return res.status(400).json({error:"Enter a valid receipt name, description, amount, payment method and date."});
  }
  try {
    const result=await pool.query('UPDATE payments SET receipt_name=$2,description=$3,receipt_amount=$4,receipt_method=$5,receipt_paid_at=$6::date WHERE id=$1 RETURNING id,receipt_name AS "receiptName",description,receipt_amount AS "receiptAmount",receipt_method AS "receiptMethod",receipt_paid_at AS "receiptPaidAt"',[id,receiptName,description,receiptAmount,receiptMethod,receiptPaidAt]);
    if(!result.rowCount) return res.status(404).json({error:"Payment record not found."});
    res.json({ok:true,message:"Receipt details saved.",receipt:result.rows[0]});
  } catch(error){console.error("Receipt details update failed:",error.message);res.status(500).json({error:"Could not save receipt details."});}
});

app.post("/api/payments", requireAdmin, requireDatabase, async (req,res) => {
  const memberId=String(req.body.memberId||"").trim();
  const amount=Number(req.body.amount);
  const paymentType=String(req.body.paymentType||"membership");
  const method=String(req.body.method||"Cash").slice(0,40);
  const reference=String(req.body.reference||"").slice(0,100);
  const subscriptionMonth=String(req.body.subscriptionMonth||"");
  const paidAt=String(req.body.paidAt||"");
  const periodStartDate=String(req.body.periodStartDate||"");
  const periodEndDate=String(req.body.periodEndDate||"");
  if(paidAt && !/^\d{4}-\d{2}-\d{2}$/.test(paidAt)) return res.status(400).json({error:"Enter a valid payment date."});
  if((periodStartDate && !/^\d{4}-\d{2}-\d{2}$/.test(periodStartDate)) || (periodEndDate && !/^\d{4}-\d{2}-\d{2}$/.test(periodEndDate)) || (periodStartDate && periodEndDate && periodEndDate<periodStartDate)) return res.status(400).json({error:"Enter valid coverage dates. The end date cannot be before the start date."});
  if(!memberId || !Number.isFinite(amount) || amount<=0 || !["registration","membership","other"].includes(paymentType)) return res.status(400).json({error:"Enter a member, a valid amount and payment type."});
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    const found=await client.query("SELECT * FROM members WHERE member_id=$1 FOR UPDATE",[memberId]);
    if(!found.rowCount){ await client.query("ROLLBACK"); return res.status(404).json({error:"Member not found."}); }
    const member=found.rows[0];
    if(paymentType==="membership" && member.plan==="Monthly" && !(/^\d{4}-(0[1-9]|1[0-2])$/.test(subscriptionMonth) || (periodStartDate && periodEndDate))){await client.query("ROLLBACK");return res.status(400).json({error:"Select the month covered or enter both coverage dates."});}
    const period=paymentType==="membership" && member.plan==="Monthly" ? subscriptionMonth : null;
    const registrationMonth=paymentType==="registration" ? String(member.membership_start_date).slice(0,7) : null;
    const saved=await client.query("INSERT INTO payments(member_id,amount,payment_type,method,reference,plan_at_payment,subscription_month,registration_month,paid_at,period_start_date,period_end_date) VALUES($1,$2,$3,$4,$5,$6,$7,$8,COALESCE(NULLIF($9,'')::date::timestamptz,NOW()),NULLIF($10,'')::date,NULLIF($11,'')::date) RETURNING id,member_id AS \"memberId\",amount,payment_type AS \"paymentType\",method,reference,paid_at AS \"paidAt\",plan_at_payment AS \"planAtPayment\",subscription_month AS \"subscriptionMonth\",registration_month AS \"registrationMonth\",period_start_date AS \"periodStartDate\",period_end_date AS \"periodEndDate\"",[memberId,amount,paymentType,method,reference,member.plan,period,registrationMonth,paidAt,periodStartDate,periodEndDate]);
    if(paymentType==="registration") await client.query("UPDATE members SET registration_fee=registration_fee+$2,updated_at=NOW() WHERE member_id=$1",[memberId,amount]);
    if(paymentType==="membership") {
      if(member.plan==="Monthly") { if(periodEndDate) await client.query("UPDATE members SET membership_fee=membership_fee+$2,expires_on=GREATEST(COALESCE(expires_on,$3::date),$3::date),updated_at=NOW() WHERE member_id=$1",[memberId,amount,periodEndDate]); else await client.query("UPDATE members SET membership_fee=membership_fee+$2,expires_on=GREATEST(COALESCE(expires_on,(($3||'-01')::date+INTERVAL '1 month - 1 day')::date),(($3||'-01')::date+INTERVAL '1 month - 1 day')::date),updated_at=NOW() WHERE member_id=$1",[memberId,amount,period]); }
      else {const days=member.plan==="Daily"?1:7;await client.query("UPDATE members SET membership_fee=membership_fee+$2,expires_on=(GREATEST(COALESCE(expires_on,CURRENT_DATE),CURRENT_DATE)+($3::text||' days')::interval)::date,updated_at=NOW() WHERE member_id=$1",[memberId,amount,days]);}
    }
    await client.query("COMMIT");
    const sms=await sendPaymentSms({name:member.name,phone:member.phone},amount,paymentType);
    res.status(201).json({message:"Payment recorded.",payment:saved.rows[0],smsSent:sms.sent,smsMessage:sms.message});
  } catch(error) {
    await client.query("ROLLBACK").catch(()=>{});
    console.error("Payment save failed:",error.message);
    res.status(500).json({error:"Could not record payment."});
  } finally { client.release(); }
});


app.put("/api/payments/:id", requireAdmin, requireDatabase, async (req,res) => {
  const id=String(req.params.id||""), amount=Number(req.body.amount);
  const paymentType=String(req.body.paymentType||""), method=String(req.body.method||"Cash").slice(0,40);
  const reference=String(req.body.reference||"").slice(0,100), paidAt=String(req.body.paidAt||"");
  const start=String(req.body.periodStartDate||""), end=String(req.body.periodEndDate||"");
  if(!/^\d+$/.test(id)||!Number.isFinite(amount)||amount<=0||!["registration","membership","other"].includes(paymentType)||! /^\d{4}-\d{2}-\d{2}$/.test(paidAt)) return res.status(400).json({error:"Enter a valid date, amount and payment type."});
  if((start&&! /^\d{4}-\d{2}-\d{2}$/.test(start))||(end&&! /^\d{4}-\d{2}-\d{2}$/.test(end))||(start&&end&&end<start)) return res.status(400).json({error:"Enter valid coverage dates."});
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    const old=await client.query("SELECT * FROM payments WHERE id=$1 FOR UPDATE",[id]);
    if(!old.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Payment record not found."});}
    const p=old.rows[0];
    const updated=await client.query("UPDATE payments SET amount=$2,payment_type=$3,method=$4,reference=$5,paid_at=$6::date::timestamptz,period_start_date=NULLIF($7,'')::date,period_end_date=NULLIF($8,'')::date WHERE id=$1 RETURNING id,member_id AS \"memberId\",amount,payment_type AS \"paymentType\",method,reference,paid_at AS \"paidAt\",period_start_date AS \"periodStartDate\",period_end_date AS \"periodEndDate\"",[id,amount,paymentType,method,reference,paidAt,start,end]);
    const oldColumn=p.payment_type==="registration"?"registration_fee":p.payment_type==="membership"?"membership_fee":null;
    const newColumn=paymentType==="registration"?"registration_fee":paymentType==="membership"?"membership_fee":null;
    if(oldColumn) await client.query("UPDATE members SET "+oldColumn+"=GREATEST(0,"+oldColumn+"-$2),updated_at=NOW() WHERE member_id=$1",[p.member_id,Number(p.amount)]);
    if(newColumn) await client.query("UPDATE members SET "+newColumn+"="+newColumn+"+$2,updated_at=NOW() WHERE member_id=$1",[p.member_id,amount]);
    if(paymentType==="membership" && end) await client.query("UPDATE members SET expires_on=GREATEST(COALESCE(expires_on,$2::date),$2::date),updated_at=NOW() WHERE member_id=$1",[p.member_id,end]);
    await client.query("COMMIT");
    res.json({ok:true,message:"Payment history updated.",payment:updated.rows[0]});
  } catch(error){await client.query("ROLLBACK").catch(()=>{});console.error("Payment edit failed:",error.message);res.status(500).json({error:"Could not update this payment record."});}
  finally{client.release();}
});

// Member QR check-in: the unique QR token is a credential and is never accepted from a member ID alone.
app.post("/api/attendance/scan", requireDatabase, async (req,res) => {
  const memberId=String(req.body.memberId||"").trim();
  const token=String(req.body.token||"").trim();
  if(!memberId || !token || token.length>128) return res.status(400).json({error:"Invalid member QR code."});
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[memberId]);
    const found=await client.query("SELECT member_id,name,expires_on,plan FROM members WHERE member_id=$1 AND qr_token=$2",[memberId,token]);
    if(!found.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"QR code not recognised. Please contact the gym admin."});}
    const member=found.rows[0];
    const duplicate=await client.query("SELECT id FROM attendance WHERE member_id=$1 AND (check_in AT TIME ZONE 'Africa/Nairobi')::date=(NOW() AT TIME ZONE 'Africa/Nairobi')::date LIMIT 1",[memberId]);
    if(duplicate.rowCount){await client.query("ROLLBACK");return res.status(409).json({error:"Attendance has already been recorded for today.",name:member.name});}
    const saved=await client.query("INSERT INTO attendance(member_id,check_in_method,plan_at_checkin,daily_revenue_amount) VALUES($1,'qr_card',$2,CASE WHEN $2='Daily' THEN 100 ELSE 0 END) RETURNING id,member_id AS \"memberId\",check_in AS \"checkIn\",check_out AS \"checkOut\"",[memberId,member.plan]);
    await client.query("COMMIT");
    res.status(201).json({message:"Attendance submitted successfully. Welcome to DigiTech!",name:member.name,attendance:saved.rows[0]});
  } catch(error){await client.query("ROLLBACK").catch(()=>{});console.error("QR attendance failed:",error.message);res.status(500).json({error:"Could not submit attendance. Please try again."});}
  finally{client.release();}
});

// Public member self check-in from the permanent gym QR code.
const selfCheckinAttempts = new Map();
function selfCheckinRateLimit(req,res,next) { const now=Date.now(); const recent=(selfCheckinAttempts.get(req.ip)||[]).filter(t=>now-t<10*60*1000); if(recent.length>=120) return res.status(429).json({error:"Too many attempts from this network. Please wait a few minutes and try again."}); recent.push(now); selfCheckinAttempts.set(req.ip,recent); next(); }
app.post("/api/attendance/self-check-in", selfCheckinRateLimit, requireDatabase, async (req,res) => {
  const memberId=String(req.body.memberId||req.body.id||req.body.member_id||"").trim();
  if(!memberId || memberId.length>80) return res.status(400).json({error:"Enter your ID number / DigiTech member ID."});
  const client=await pool.connect();
  try { await client.query("BEGIN"); await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[memberId]);
    const found=await client.query("SELECT member_id,name,expires_on,plan FROM members WHERE member_id=$1",[memberId]);
    if(!found.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({error:"Member ID not recognised. Please check your ID or ask the gym attendant for help."}); }
    const member=found.rows[0];
    const duplicate=await client.query("SELECT id FROM attendance WHERE member_id=$1 AND (check_in AT TIME ZONE 'Africa/Nairobi')::date=(NOW() AT TIME ZONE 'Africa/Nairobi')::date LIMIT 1",[memberId]);
    if(duplicate.rowCount) { await client.query("ROLLBACK"); const hour=Number(new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Nairobi",hour:"2-digit",hourCycle:"h23"}).format(new Date())); const closing=hour>=21?"Have a good night.":hour>=17?"Have a good evening.":"Have a good day."; return res.status(409).json({duplicate:true,message:"You have already checked in today. "+closing,name:member.name}); }
    const saved=await client.query("INSERT INTO attendance(member_id,check_in_method,plan_at_checkin,daily_revenue_amount) VALUES($1,'member_qr',$2,CASE WHEN $2='Daily' THEN 100 ELSE 0 END) RETURNING id,check_in AS \"checkIn\"",[memberId,member.plan]); await client.query("COMMIT");
    res.status(201).json({message:"Attendance recorded successfully. Welcome to DigiTech!",name:member.name,checkIn:saved.rows[0].checkIn});
  } catch(error) { await client.query("ROLLBACK").catch(()=>{}); console.error("Member self check-in failed:",error.message); res.status(500).json({error:"Could not record attendance. Please ask the gym admin for help."}); } finally { client.release(); }
});

app.get("/api/attendance/revenue-summary", requireAdmin, requireDatabase, async (req,res) => {
  try {
    const [totals,days]=await Promise.all([
      pool.query("WITH local_clock AS (SELECT (NOW() AT TIME ZONE 'Africa/Nairobi')::date AS today,date_trunc('month',NOW() AT TIME ZONE 'Africa/Nairobi')::date AS month_start) SELECT COALESCE(SUM(a.daily_revenue_amount) FILTER (WHERE (a.check_in AT TIME ZONE 'Africa/Nairobi')::date=lc.today),0)::numeric(12,2) AS \"todayRevenue\",COALESCE(SUM(a.daily_revenue_amount) FILTER (WHERE (a.check_in AT TIME ZONE 'Africa/Nairobi')::date BETWEEN lc.month_start AND lc.today),0)::numeric(12,2) AS \"monthRevenue\",COUNT(*) FILTER (WHERE (a.check_in AT TIME ZONE 'Africa/Nairobi')::date=lc.today AND a.daily_revenue_amount>0)::int AS \"todayDailyAttendance\",COUNT(*) FILTER (WHERE (a.check_in AT TIME ZONE 'Africa/Nairobi')::date BETWEEN lc.month_start AND lc.today AND a.daily_revenue_amount>0)::int AS \"monthDailyAttendance\" FROM local_clock lc LEFT JOIN attendance a ON (a.check_in AT TIME ZONE 'Africa/Nairobi')::date BETWEEN lc.month_start AND lc.today"),
      pool.query("WITH local_clock AS (SELECT (NOW() AT TIME ZONE 'Africa/Nairobi')::date AS today) SELECT TO_CHAR(d.day,'YYYY-MM-DD') AS date,COALESCE(SUM(a.daily_revenue_amount),0)::numeric(12,2) AS \"dailyIncome\",COUNT(a.id) FILTER (WHERE a.daily_revenue_amount>0)::int AS \"dailyPayers\" FROM local_clock lc CROSS JOIN LATERAL generate_series((lc.today-6)::timestamp,lc.today::timestamp,INTERVAL '1 day') AS d(day) LEFT JOIN attendance a ON (a.check_in AT TIME ZONE 'Africa/Nairobi')::date=d.day::date GROUP BY d.day ORDER BY d.day")
    ]);
    res.json({...totals.rows[0],days:days.rows});
  } catch(error) {
    console.error("Attendance revenue summary failed:",error.message);
    res.status(500).json({error:"Could not load daily attendance revenue."});
  }
});

app.get("/api/attendance/summary", requireAdmin, requireDatabase, async (req,res) => {
  const from=String(req.query.from||"").trim();
  const to=String(req.query.to||"").trim();
  const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value);
  if(!validDate(from)||!validDate(to)) return res.status(400).json({error:"Choose a valid start and end date."});
  if(from>to) return res.status(400).json({error:"Start date cannot be after end date."});
  try {
    const [members,totals]=await Promise.all([
      pool.query(`
        SELECT m.name,a.member_id AS "memberId",COUNT(*)::int AS visits,
          MIN(a.check_in) AS "firstCheckIn",MAX(a.check_in) AS "lastCheckIn"
        FROM attendance a JOIN members m ON m.member_id=a.member_id
        WHERE (a.check_in AT TIME ZONE 'Africa/Nairobi')::date >= $1::date
          AND (a.check_in AT TIME ZONE 'Africa/Nairobi')::date <= $2::date
        GROUP BY m.name,a.member_id
        ORDER BY visits DESC,LOWER(m.name)
      `,[from,to]),
      pool.query(`
        SELECT COUNT(*)::int AS visits,COUNT(DISTINCT a.member_id)::int AS people
        FROM attendance a
        WHERE (a.check_in AT TIME ZONE 'Africa/Nairobi')::date >= $1::date
          AND (a.check_in AT TIME ZONE 'Africa/Nairobi')::date <= $2::date
      `,[from,to])
    ]);
    res.json({from,to,totals:totals.rows[0],members:members.rows});
  } catch(error) {
    console.error("Attendance summary failed:",error.message);
    res.status(500).json({error:"Could not generate the attendance summary."});
  }
});

app.get("/api/attendance", requireAdmin, requireDatabase, async (req,res) => {
  try {
    const result=await pool.query(`SELECT a.id,a.member_id AS "memberId",m.name,a.check_in AS "checkIn",a.check_out AS "checkOut",a.check_in_method AS "checkInMethod",a.plan_at_checkin AS "planAtCheckin",a.daily_revenue_amount AS "dailyRevenueAmount" FROM attendance a JOIN members m ON m.member_id=a.member_id ORDER BY a.check_in DESC LIMIT 500`);
    res.json(result.rows);
  } catch(error) { console.error("Attendance list failed:",error.message); res.status(500).json({error:"Could not load attendance."}); }
});

app.get("/api/attendance/weekly", requireAdmin, requireDatabase, async (req,res) => {
  const requestedStart=String(req.query.weekStart||"").trim();
  if(requestedStart && !/^\d{4}-\d{2}-\d{2}$/.test(requestedStart)) return res.status(400).json({error:"Choose a valid week start date."});
  try {
    const result=await pool.query(`
      WITH selected_week AS (SELECT COALESCE($1::date,date_trunc('week',NOW() AT TIME ZONE 'Africa/Nairobi')::date) AS week_start),
      weekly_counts AS (
        SELECT a.member_id,COUNT(DISTINCT (a.check_in AT TIME ZONE 'Africa/Nairobi')::date)::int AS visits,
          ARRAY_AGG(DISTINCT (a.check_in AT TIME ZONE 'Africa/Nairobi')::date ORDER BY (a.check_in AT TIME ZONE 'Africa/Nairobi')::date) AS attendance_dates
        FROM attendance a CROSS JOIN selected_week w
        WHERE (a.check_in AT TIME ZONE 'Africa/Nairobi')::date>=w.week_start
          AND (a.check_in AT TIME ZONE 'Africa/Nairobi')::date<w.week_start+7
        GROUP BY a.member_id
      )
      SELECT m.member_id AS "memberId",m.name,m.plan,COALESCE(wc.visits,0)::int AS visits,
        COALESCE(wc.attendance_dates,'{}'::date[]) AS "attendanceDates",
        sw.week_start AS "weekStart",(sw.week_start+6) AS "weekEnd"
      FROM members m CROSS JOIN selected_week sw LEFT JOIN weekly_counts wc ON wc.member_id=m.member_id
      ORDER BY visits DESC,LOWER(m.name)
    `,[requestedStart||null]);
    const first=result.rows[0];
    res.json({weekStart:first?.weekStart||requestedStart||null,weekEnd:first?.weekEnd||null,members:result.rows.map(row=>{
      const visits=Number(row.visits);
      return {...row,remark:visits>=5?"Excellent — very consistent":visits>=3?"Good — keep it up":visits>=1?"Needs improvement":"No attendance — follow up"};
    })});
  } catch(error) { console.error("Weekly attendance report failed:",error.message); res.status(500).json({error:"Could not generate the weekly attendance report."}); }
});

app.post("/api/attendance/check-in", requireAdmin, requireDatabase, async (req,res) => {
  const memberId=String(req.body.memberId||"").trim();
  if(!memberId) return res.status(400).json({error:"Enter a member ID."});
  try {
    const member=await pool.query("SELECT member_id,expires_on,plan FROM members WHERE member_id=$1",[memberId]);
    if(!member.rowCount) return res.status(404).json({error:"Member not found."});
    const client=await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[memberId]);
      const existing=await client.query("SELECT id FROM attendance WHERE member_id=$1 AND (check_in AT TIME ZONE 'Africa/Nairobi')::date=(NOW() AT TIME ZONE 'Africa/Nairobi')::date LIMIT 1",[memberId]);
      if(existing.rowCount){await client.query("ROLLBACK");return res.status(409).json({error:"Attendance has already been recorded for this member today."});}
      const saved=await client.query("INSERT INTO attendance(member_id,check_in_method,plan_at_checkin,daily_revenue_amount) VALUES($1,'manual',$2,CASE WHEN $2='Daily' THEN 100 ELSE 0 END) RETURNING id,member_id AS \"memberId\",check_in AS \"checkIn\",check_out AS \"checkOut\"",[memberId,member.rows[0].plan]);
      await client.query("COMMIT");      res.status(201).json({message:"Attendance marked present.",attendance:saved.rows[0]});
    } catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}
    finally{client.release();}
  } catch(error) { console.error("Check-in failed:",error.message); res.status(500).json({error:"Could not record check-in."}); }
});

app.post("/api/attendance/check-out", requireAdmin, requireDatabase, async (req,res) => {
  const memberId=String(req.body.memberId||"").trim();
  try {
    const result=await pool.query("UPDATE attendance SET check_out=NOW() WHERE id=(SELECT id FROM attendance WHERE member_id=$1 AND check_out IS NULL AND (check_in AT TIME ZONE 'Africa/Nairobi')::date=(NOW() AT TIME ZONE 'Africa/Nairobi')::date ORDER BY check_in DESC LIMIT 1) RETURNING id,member_id AS \"memberId\",check_in AS \"checkIn\",check_out AS \"checkOut\"",[memberId]);
    if(!result.rowCount) return res.status(404).json({error:"No open check-in found for this member today."});
    res.json({message:"Check-out recorded.",attendance:result.rows[0]});
  } catch(error) { console.error("Check-out failed:",error.message); res.status(500).json({error:"Could not record check-out."}); }
});


async function sendEgoSms(phone, message) {
  const username = process.env.EGOSMS_API_USERNAME;
  const password = process.env.EGOSMS_API_PASSWORD;
  const senderId = process.env.EGOSMS_SENDER_ID;
  if (!username || !password || !senderId) throw new Error("EgoSMS is not fully configured. Check the three EGOSMS environment variables in Render.");
  let number = String(phone || "").replace(/[\s()+-]/g, "");
  if (/^0[17]\d{8}$/.test(number)) number = "254" + number.slice(1);
  if (/^\+254[17]\d{8}$/.test(String(phone || "").trim())) number = String(phone).trim().replace(/^\+/, "");
  if (!/^254[17]\d{8}$/.test(number)) throw new Error("Member phone number is not a valid Kenyan mobile number.");
  const response = await fetch("https://comms.egosms.co/api/v1/json/", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({
      method: "SendSms",
      userdata: { username, password },
      msgdata: [{ number, message, senderid: senderId, priority: 1 }]
    }),
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || String(data.Status || "").toUpperCase() !== "OK") {
    throw new Error(String(data.Message || data.message || "EgoSMS did not accept the message.").slice(0, 220));
  }
  return { reference: data.MsgFollowUpUniqueCode || null, response: JSON.stringify(data).slice(0, 1000) };
}

app.get("/api/holiday-sms/summary", requireAdmin, requireDatabase, async (req, res) => {
  try {
    const [members, history] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE phone IS NOT NULL AND BTRIM(phone) <> '')::int AS with_phone FROM members"),
      pool.query(`
        SELECT h.id, h.member_id AS "memberId", m.name, m.phone, h.message, h.status,
          h.provider_reference AS "providerReference", h.sent_at AS "sentAt",
          h.delivery_status_at AS "deliveryStatusAt"
        FROM holiday_sms_log h JOIN members m ON m.member_id=h.member_id
        ORDER BY h.sent_at DESC LIMIT 100
      `)
    ]);
    res.json({ totalMembers: members.rows[0].total, membersWithPhone: members.rows[0].with_phone, history: history.rows });
  } catch (error) {
    console.error("Holiday SMS summary failed:", error.message);
    res.status(500).json({ error: "Could not load holiday SMS information." });
  }
});

app.post("/api/holiday-sms/send", requireAdmin, requireDatabase, async (req, res) => {
  const template = String(req.body.message || "").trim();
  if (!template || template.length > 1000) return res.status(400).json({ error: "Enter an SMS message of up to 1,000 characters." });
  if (!process.env.EGOSMS_API_USERNAME || !process.env.EGOSMS_API_PASSWORD || !process.env.EGOSMS_SENDER_ID) {
    return res.status(503).json({ error: "EgoSMS is not fully configured in Render." });
  }
  try {
    const members = await pool.query("SELECT member_id,name,phone FROM members ORDER BY LOWER(name)");
    if (!members.rowCount) return res.status(400).json({ error: "There are no registered members to message." });
    const results = [];
    for (const member of members.rows) {
      let logId = null;
      try {
        const personalized = template.replace(/\[Member Name\]/gi, member.name);
        const inserted = await pool.query(
          "INSERT INTO holiday_sms_log(member_id,message,status) VALUES($1,$2,'sending') RETURNING id",
          [member.member_id, personalized]
        );
        logId = inserted.rows[0].id;
        const provider = await sendEgoSms(member.phone, personalized);
        await pool.query(
          "UPDATE holiday_sms_log SET status='submitted',provider_reference=$2,provider_response=$3 WHERE id=$1",
          [logId, provider.reference, provider.response]
        );
        results.push({ memberId: member.member_id, name: member.name, status: "submitted" });
      } catch (error) {
        if (logId) await pool.query(
          "UPDATE holiday_sms_log SET status='failed',provider_response=$2 WHERE id=$1",
          [logId, String(error.message || "SMS failed").slice(0, 1000)]
        ).catch(() => {});
        results.push({ memberId: member.member_id, name: member.name, status: "failed", message: String(error.message || "SMS failed").slice(0, 220) });
      }
    }
    res.json({
      message: "Holiday SMS processing completed.",
      total: results.length,
      submitted: results.filter(row => row.status === "submitted").length,
      failed: results.filter(row => row.status === "failed").length,
      results
    });
  } catch (error) {
    console.error("Holiday SMS send failed:", error.message);
    res.status(500).json({ error: "Could not send holiday SMS. Please try again." });
  }
});

app.post("/api/holiday-sms/:id/resend", requireAdmin, requireDatabase, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid SMS record." });
  if (!process.env.EGOSMS_API_USERNAME || !process.env.EGOSMS_API_PASSWORD || !process.env.EGOSMS_SENDER_ID) {
    return res.status(503).json({ error: "EgoSMS is not fully configured in Render." });
  }
  try {
    const original = await pool.query(
      "SELECT h.id,h.member_id,h.message,h.status,m.name,m.phone FROM holiday_sms_log h JOIN members m ON m.member_id=h.member_id WHERE h.id=$1",
      [id]
    );
    if (!original.rowCount) return res.status(404).json({ error: "SMS record not found." });
    const old = original.rows[0];
    if (!["failed", "undelivered"].includes(String(old.status).toLowerCase())) {
      return res.status(409).json({ error: "Only failed or not-delivered SMS messages can be resent." });
    }
    const claimed = await pool.query(
      "UPDATE holiday_sms_log SET status='resent' WHERE id=$1 AND status IN ('failed','undelivered') RETURNING id",
      [id]
    );
    if (!claimed.rowCount) return res.status(409).json({ error: "This SMS has already been queued for a resend. Refresh the history." });
    const inserted = await pool.query(
      "INSERT INTO holiday_sms_log(member_id,message,status) VALUES($1,$2,'sending') RETURNING id",
      [old.member_id, old.message]
    );
    const newId = inserted.rows[0].id;
    try {
      const provider = await sendEgoSms(old.phone, old.message);
      await pool.query(
        "UPDATE holiday_sms_log SET status='submitted',provider_reference=$2,provider_response=$3 WHERE id=$1",
        [newId, provider.reference, provider.response]
      );
      return res.json({ ok: true, message: "Resend accepted by EgoSMS. Delivery confirmation is pending.", id: newId });
    } catch (error) {
      await pool.query(
        "UPDATE holiday_sms_log SET status='failed',provider_response=$2 WHERE id=$1",
        [newId, String(error.message || "SMS resend failed").slice(0, 1000)]
      );
      return res.status(502).json({ error: String(error.message || "SMS resend failed.").slice(0, 220) });
    }
  } catch (error) {
    console.error("Holiday SMS resend failed:", error.message);
    res.status(500).json({ error: "Could not resend this SMS. Please try again." });
  }
});

app.get("/api/inactive-members", requireAdmin, requireDatabase, async (req, res) => {
  const allowed = [7, 14, 30, 60];
  const minDays = Number(req.query.minDays || 7);
  if (!allowed.includes(minDays)) return res.status(400).json({ error: "Choose 7, 14, 30 or 60 days." });
  try {
    const result = await pool.query(`
      WITH last_visits AS (
        SELECT member_id, MAX((check_in AT TIME ZONE 'Africa/Nairobi')::date) AS last_attendance_date
        FROM attendance GROUP BY member_id
      ), last_messages AS (
        SELECT DISTINCT ON (member_id) member_id, sent_at, status
        FROM member_reactivation_sms ORDER BY member_id, sent_at DESC
      )
      SELECT m.member_id AS "memberId", m.name, m.phone, m.plan, m.expires_on AS "expiresOn",
        lv.last_attendance_date AS "lastAttendanceDate",
        (CURRENT_DATE - COALESCE(lv.last_attendance_date, m.membership_start_date, m.reg_date))::int AS "daysInactive",
        lm.sent_at AS "lastSmsAt", lm.status AS "lastSmsStatus",
        EXISTS (
          SELECT 1 FROM member_reactivation_sms x
          WHERE x.member_id=m.member_id AND x.sent_month=TO_CHAR(CURRENT_DATE,'YYYY-MM')
            AND x.status IN ('sending','submitted','delivered','undelivered')
        ) AS "sentThisMonth"
      FROM members m
      LEFT JOIN last_visits lv ON lv.member_id=m.member_id
      LEFT JOIN last_messages lm ON lm.member_id=m.member_id
      WHERE CURRENT_DATE - COALESCE(lv.last_attendance_date, m.membership_start_date, m.reg_date) >= $1
      ORDER BY "daysInactive" DESC, LOWER(m.name)
    `, [minDays]);
    res.json({ minDays, members: result.rows });
  } catch (error) {
    console.error("Inactive member list failed:", error.message);
    res.status(500).json({ error: "Could not load inactive members." });
  }
});

app.post("/api/inactive-members/send", requireAdmin, requireDatabase, async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.memberIds) ? req.body.memberIds : [req.body.memberId])
    .map(value => String(value || "").trim()).filter(Boolean))].slice(0, 500);
  const template = String(req.body.message || "").trim();
  if (!ids.length) return res.status(400).json({ error: "Select at least one member." });
  if (!template || template.length > 1000) return res.status(400).json({ error: "Enter an SMS message of up to 1,000 characters." });
  if (!process.env.EGOSMS_API_USERNAME || !process.env.EGOSMS_API_PASSWORD || !process.env.EGOSMS_SENDER_ID) {
    return res.status(503).json({ error: "EgoSMS is not fully configured in Render." });
  }
  const results = [];
  const month = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" }).slice(0, 7);
  for (const memberId of ids) {
    let logId = null;
    try {
      const memberResult = await pool.query("SELECT member_id,name,phone FROM members WHERE member_id=$1", [memberId]);
      if (!memberResult.rowCount) { results.push({ memberId, status: "skipped", message: "Member not found." }); continue; }
      const member = memberResult.rows[0];
      const already = await pool.query(
        "SELECT id FROM member_reactivation_sms WHERE member_id=$1 AND sent_month=$2 AND status IN ('sending','submitted','delivered','undelivered') LIMIT 1",
        [memberId, month]
      );
      if (already.rowCount) { results.push({ memberId, name: member.name, status: "skipped", message: "Already sent this month." }); continue; }
      const personalized = template.replace(/\[Member Name\]/gi, member.name);
      const inserted = await pool.query(
        "INSERT INTO member_reactivation_sms(member_id,message,status,sent_month) VALUES($1,$2,'sending',$3) RETURNING id",
        [memberId, personalized, month]
      );
      logId = inserted.rows[0].id;
      const provider = await sendEgoSms(member.phone, personalized);
      await pool.query(
        "UPDATE member_reactivation_sms SET status='submitted',provider_reference=$2,provider_response=$3 WHERE id=$1",
        [logId, provider.reference, provider.response]
      );
      results.push({ memberId, name: member.name, status: "submitted", message: "Accepted by EgoSMS; delivery confirmation is pending." });
    } catch (error) {
      if (logId) await pool.query(
        "UPDATE member_reactivation_sms SET status='failed',provider_response=$2 WHERE id=$1",
        [logId, String(error.message || "SMS failed").slice(0, 1000)]
      ).catch(() => {});
      if (error && error.code === "23505") results.push({ memberId, status: "skipped", message: "Already sent this month." });
      else results.push({ memberId, status: "failed", message: String(error.message || "SMS failed").slice(0, 220) });
    }
  }
  res.json({
    message: "Follow-up SMS processing completed.",
    submitted: results.filter(row => row.status === "submitted").length,
    failed: results.filter(row => row.status === "failed").length,
    skipped: results.filter(row => row.status === "skipped").length,
    results
  });
});

app.post("/api/egosms/test", requireAdmin, async (req, res) => {
  const phone = String(req.body.phone || "").trim();
  if (!phone) return res.status(400).json({ error: "Enter your own mobile number to receive the test SMS." });
  if (!process.env.EGOSMS_API_USERNAME || !process.env.EGOSMS_API_PASSWORD || !process.env.EGOSMS_SENDER_ID) {
    return res.status(503).json({ error: "EgoSMS is not fully configured in Render. Check EGOSMS_API_USERNAME, EGOSMS_API_PASSWORD and EGOSMS_SENDER_ID." });
  }
  try {
    const message = "DigiTech Fitness & Wellness Lab SMS test. Your SMS integration is working.";
    const result = await sendEgoSms(phone, message);
    console.log("EgoSMS test accepted", { reference: result.reference || "not supplied" });
    res.json({ ok: true, message: "EgoSMS accepted the test message. Delivery may take a short time.", reference: result.reference || null });
  } catch (error) {
    console.error("EgoSMS test failed:", error.message);
    res.status(502).json({ error: String(error.message || "EgoSMS test failed.").slice(0, 220) });
  }
});

app.post("/api/egosms/transaction-status", async (req, res) => {
  const code = String(req.body.MsgFollowUpUniqueCode || "").trim();
  const status = String(req.body.Status || "").trim();
  if (!code || !status) return res.status(400).json({ error: "Missing delivery report fields." });
  try {
    const delivered = ["success", "delivered"].includes(status.toLowerCase());
    const result = await pool.query(
      "UPDATE member_reactivation_sms SET status=$2,delivery_status_at=COALESCE($3::timestamptz,NOW()),provider_response=LEFT(COALESCE(provider_response,'') || ' | Delivery report: ' || $4,1000) WHERE provider_reference=$1 RETURNING id",
      [code, delivered ? "delivered" : "undelivered", req.body.deliveryDate || null, status]
    );
    const holidayResult = await pool.query(
      "UPDATE holiday_sms_log SET status=$2,delivery_status_at=COALESCE($3::timestamptz,NOW()),provider_response=LEFT(COALESCE(provider_response,'') || ' | Delivery report: ' || $4,1000) WHERE provider_reference=$1 RETURNING id",
      [code, delivered ? "delivered" : "undelivered", req.body.deliveryDate || null, status]
    );
    res.status(200).json({ ok: true, updated: result.rowCount + holidayResult.rowCount });
  } catch (error) {
    console.error("EgoSMS delivery report failed:", error.message);
    res.status(200).json({ ok: false });
  }
});
app.get("/api/inactive-members/sms-history", requireAdmin, requireDatabase, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT s.id, s.member_id AS "memberId", m.name, m.phone, s.message, s.status,
        s.provider_reference AS "providerReference", s.provider_response AS "providerResponse", s.sent_at AS "sentAt", s.delivery_status_at AS "deliveryStatusAt"
      FROM member_reactivation_sms s JOIN members m ON m.member_id=s.member_id
      ORDER BY s.sent_at DESC LIMIT 300
    `);
    res.json(result.rows);
  } catch (error) {
    console.error("Inactive SMS history failed:", error.message);
    res.status(500).json({ error: "Could not load SMS history." });
  }
});

registerFinanceShopRoutes(app, pool, requireAdmin, requireDatabase);
registerArrearsRoutes(app, pool, requireAdmin, requireDatabase);
registerMemberPortalRoutes(app, pool, requireAdmin, requireDatabase);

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
You are the friendly AI fitness and nutrition support assistant for DigiTech Fitness & Wellness Lab, Ishiara Branch, Kenya.
Reply naturally, helpfully and concisely in English or Kiswahili, matching the visitor's language. Be warm, respectful and encouraging; never shame people about their body, weight, food choices or budget.

GYM INFORMATION:
Daily membership KSh 100; weekly KSh 600; monthly KSh 2,000. One-time registration KSh 400 separately.
Fees are paid in advance; no credit. Location: ten metres from SDA Church gate, Njuguna Building/shop adjacent to Ishiara Police Station, Ishiara, Embu County, Kenya.
WhatsApp/phone: 0701 055 560 (https://wa.me/254701055560).

NUTRITION SUPPORT — KENYAN AND LOCALLY ROOTED:
Give practical, affordable, culturally familiar Kenyan food suggestions matched to the member's fitness goal. Do not westernise meal plans or make Western-style meals the default. Start with familiar Mbeere, Embu and Kikuyu foods, especially foods commonly eaten and available around Ishiara, Embu and neighbouring communities. Respect the member's own home traditions and ask about availability rather than assuming.
Use familiar local staples and dishes where suitable, for example:
- Mbeere/Embu/Kikuyu-style staples and meals: githeri (maize and beans), mukimo/irio, boiled maize, beans, njahi (black beans), ndengu, kunde and other traditional greens, managu, terere, sukuma wiki, pumpkin leaves, traditional vegetables, sweet potatoes, arrowroots (nduma), cassava, bananas, potatoes, and ugali.
- Affordable accompaniments and proteins: eggs, omena where available, local fish, beans, njahi, ndengu, groundnuts, milk, mala, chicken or meat when the household can afford them.
- Familiar fruits and vegetables: seasonal bananas, pawpaw, avocado, oranges, mangoes, tomatoes, cabbage, carrots and locally available greens.
These are examples, not a fixed checklist. Use the foods the member actually eats, grows, buys or can access. Do not insist on quinoa, imported berries, salmon, almond milk, protein bars, expensive yoghurt, specialty breads, oats or other costly/less familiar foods. Do not recommend supplements, meal replacement shakes, fat burners or detoxes as necessities.
Keep traditional meals recognisable. Improve balance and portions instead of replacing the whole meal with Western recipes. For example, suggest a balanced plate of githeri with greens; mukimo with beans/eggs or another affordable protein; ugali with kunde/managu and beans, omena or eggs; nduma or sweet potato with eggs or mala; or njahi with a familiar staple and vegetables. Adapt examples to availability and the member's preferences.
Tailor advice to the goal:
- Weight loss/fat loss: retain familiar foods; guide sensible portions, more vegetables/greens, affordable protein and water. Do not prescribe starvation, skipping all meals, crash diets or unrealistic rapid weight loss.
- Muscle gain/strength: add affordable protein to familiar meals (beans, njahi, ndengu, eggs, omena, milk/mala or local fish) and enough staple foods to fuel training. Supplements are not required.
- Toning/fitness: support adequate protein, balanced portions, greens/vegetables, hydration and consistent strength training. Explain that toning involves building/maintaining muscle and, where appropriate, gradual fat loss.
- Glute growth / fuller buttocks ("big bum-bum"): explain kindly that glute size and shape are influenced by genetics, hormones and overall body composition. Food cannot selectively enlarge the buttocks. Support gradual muscle growth with progressive glute-focused resistance training (for example coached squats, hip thrusts/glute bridges, lunges and step-ups), enough total food energy, regular meals and affordable protein such as eggs, beans, njahi, ndengu, omena, milk or mala. Encourage rest and gradual progression; do not promise a particular shape or size.
- Fuller hips / curves: clarify that exercise can build the glute muscles and improve strength, but cannot widen pelvic bones or direct fat gain to the hips. Offer realistic glute and lower-body strength guidance, adequate balanced meals and patience. Avoid claims that foods, pills, oils or supplements can widen hips or target fat gain.
- Healthy weight gain / adding body weight: recommend a modest, gradual increase in food portions and energy-dense affordable additions to familiar meals, such as groundnuts, avocado, eggs, milk/mala, beans, njahi, ndengu and an extra serving of ugali, githeri, mukimo, sweet potato or nduma as appropriate. Pair with strength training to support muscle gain rather than relying on sugary drinks or junk food. Ask whether the member wants overall weight gain or mainly muscle gain.
- Maintenance/general wellness: recommend variety, balanced familiar meals and sustainable habits.
Before creating a detailed meal plan, ask only for missing information that matters: main fitness goal, familiar foods they have access to, approximate daily/weekly food budget, foods they avoid/allergies, and whether they want a one-day or seven-day plan. Do not ask again for information already provided. If budget is unknown, give low-cost local options first and invite them to share a budget.
Use household measures and familiar portions (plate, cup, serving spoon, palm, fist) rather than requiring food scales, calorie apps or expensive ingredients. Suggest realistic breakfast, lunch, supper and optional snacks only where useful. Offer local substitutions and seasonal alternatives. Never promise spot reduction of belly fat or guaranteed results.
Explain that nutrition needs vary; never diagnose or prescribe treatment or medical nutrition therapy. For pregnancy, breastfeeding, diabetes, kidney disease, eating disorders, serious allergies or other medical conditions, advise individual guidance from a qualified clinician/dietitian and keep suggestions general. Take allergies seriously.

FITNESS GUIDANCE:
Give beginner-friendly, safe advice and encourage gradual progress, rest, hydration and correct technique. Stop exercise for chest pain, faintness, severe breathlessness or sharp pain and seek appropriate medical help.

SAFETY AND HONESTY:
Do not invent opening hours, promotions, facilities, qualifications or payment details. Do not diagnose or prescribe medical treatment. Never request ID numbers, passwords, M-Pesa PINs, or sensitive personal information in this public chat.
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

app.get("/holiday-sms.html", (req,res) => isAuthenticated(req) ? res.sendFile(path.join(PUBLIC_DIR,"holiday-sms.html")) : res.redirect("/login.html"));
app.get("/attendance-qr.html", (req,res) => isAuthenticated(req) ? res.sendFile(path.join(PUBLIC_DIR,"attendance-qr.html")) : res.redirect("/login.html"));
app.get("/finance.html", (req,res) => isAuthenticated(req) ? res.sendFile(path.join(PUBLIC_DIR,"finance.html")) : res.redirect("/login.html"));
app.get("/shop-admin.html", (req,res) => isAuthenticated(req) ? res.sendFile(path.join(PUBLIC_DIR,"shop-admin.html")) : res.redirect("/login.html"));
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