const express = require("express");
const path = require("path");
const helmet = require("helmet");
const session = require("express-session");
const pgSession = require("connect-pg-simple")(session);
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const { rateLimit } = require("express-rate-limit");

const app = express();
const PORT = process.env.PORT || 3000;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined
});

app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));
app.use(session({
  store: new pgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60 * 1000 }
}));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const money = value => Number(value || 0);
const validPlan = plan => ["Daily", "Weekly", "Monthly"].includes(plan);
function addCalendarDays(date, days) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function addPlanDays(startDate, plan) {
  const duration = plan === "Daily" ? 1 : plan === "Weekly" ? 7 : 30;
  return addCalendarDays(startDate, duration - 1);
}
function kenyaGreeting() {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  if (hour >= 5 && hour < 12) return { greeting: "Good morning", closing: "Have a blessed day." };
  if (hour >= 12 && hour < 17) return { greeting: "Good afternoon", closing: "Have a productive afternoon." };
  if (hour >= 17 && hour < 20) return { greeting: "Good evening", closing: "Enjoy your evening." };
  return { greeting: "Good night", closing: "Rest well and have a peaceful night." };
}
function normalizeKenyanPhone(input) {
  let phone = String(input || "").replace(/[\s()-]/g, "");
  if (phone.startsWith("0")) phone = "+254" + phone.slice(1);
  else if (phone.startsWith("254")) phone = "+" + phone;
  if (!/^\+254[17]\d{8}$/.test(phone)) throw new Error("Member phone must be a valid Kenyan mobile number.");
  return phone;
}
async function sendPaymentSms({ paymentId, member, amount, paymentType }) {
  let phone;
  try { phone = normalizeKenyanPhone(member.phone); } catch (error) { return { status: "failed", message: "Payment saved, but the member phone number is invalid." }; }
  const time = kenyaGreeting();
  const kind = paymentType === "registration" ? "registration fee" : "session charges";
  const message = `${time.greeting} ${member.full_name}, I have received your payment of KSh ${Number(amount).toLocaleString("en-KE")} for ${kind} at DigiTech Fitness & Wellness Lab, Ishiara Branch. ${time.closing}`;
  const logged = await pool.query(
    "INSERT INTO sms_logs(payment_id,member_id,phone,message,status) VALUES($1,$2,$3,$4,'pending') RETURNING id",
    [paymentId, member.id, phone, message]
  );
  const logId = logged.rows[0].id;
  const username = process.env.AT_USERNAME;
  const apiKey = process.env.AT_API_KEY;
  if (!username || !apiKey) {
    await pool.query("UPDATE sms_logs SET status='not_configured', error_message=$1 WHERE id=$2", ["Africa's Talking credentials are not configured.", logId]);
    return { status: "not_configured", message: "Payment saved; SMS gateway is not configured yet." };
  }
  try {
    const body = new URLSearchParams({ username, to: phone, message });
    if (process.env.AT_SENDER_ID) body.set("from", process.env.AT_SENDER_ID);
    const response = await fetch("https://api.africastalking.com/version1/messaging", {
      method: "POST",
      headers: { "apiKey": apiKey, "Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.SMSMessageData?.Message || data?.message || `SMS gateway returned HTTP ${response.status}`);
    const recipient = data?.SMSMessageData?.Recipients?.[0];
    const code = String(recipient?.statusCode || "");
    if (recipient && !["100", "101", "102"].includes(code)) throw new Error(recipient.status || "SMS was not accepted by the gateway.");
    await pool.query("UPDATE sms_logs SET status='sent', gateway_message_id=$1, sent_at=NOW() WHERE id=$2", [recipient?.messageId || null, logId]);
    return { status: "sent", message: "Payment saved and SMS accepted by the gateway." };
  } catch (error) {
    await pool.query("UPDATE sms_logs SET status='failed', error_message=$1 WHERE id=$2", [String(error.message).slice(0, 500), logId]);
    return { status: "failed", message: "Payment saved, but SMS could not be sent." };
  }
}
function requireAdmin(req, res, next) {
  if (req.session && req.session.adminId) return next();
  return res.status(401).json({ error: "Please log in." });
}
function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

async function initializeDatabase() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is missing.");
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    throw new Error("Set SESSION_SECRET in Render to a random value of at least 32 characters.");
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admins (
      id BIGSERIAL PRIMARY KEY,
      username VARCHAR(80) NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS members (
      id BIGSERIAL PRIMARY KEY,
      member_code VARCHAR(30) NOT NULL UNIQUE,
      full_name VARCHAR(160) NOT NULL,
      national_id VARCHAR(40) NOT NULL UNIQUE,
      phone VARCHAR(30) NOT NULL,
      emergency_name VARCHAR(160),
      emergency_phone VARCHAR(30),
      weight_kg NUMERIC(6,2),
      plan VARCHAR(20) NOT NULL CHECK (plan IN ('Daily','Weekly','Monthly')),
      registered_at DATE NOT NULL DEFAULT CURRENT_DATE,
      membership_start DATE,
      membership_end DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS payments (
      id BIGSERIAL PRIMARY KEY,
      member_id BIGINT NOT NULL REFERENCES members(id),
      payment_type VARCHAR(20) NOT NULL CHECK (payment_type IN ('registration','membership')),
      amount NUMERIC(10,2) NOT NULL CHECK (amount > 0),
      method VARCHAR(20) NOT NULL CHECK (method IN ('cash','mpesa')),
      reference VARCHAR(100),
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS attendance (
      id BIGSERIAL PRIMARY KEY,
      member_id BIGINT NOT NULL REFERENCES members(id),
      check_in TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      check_out TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS sms_logs (
      id BIGSERIAL PRIMARY KEY,
      payment_id BIGINT REFERENCES payments(id),
      member_id BIGINT NOT NULL REFERENCES members(id),
      phone VARCHAR(30) NOT NULL,
      message TEXT NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'pending',
      gateway_message_id VARCHAR(120),
      error_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      sent_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_members_name ON members (full_name);
    CREATE INDEX IF NOT EXISTS idx_payments_received ON payments (received_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_one_open_visit ON attendance(member_id) WHERE check_out IS NULL;
  `);

  await pool.query(`
    ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_payment_type_check;
    UPDATE payments SET payment_type='session' WHERE payment_type='membership';
    ALTER TABLE payments ADD CONSTRAINT payments_payment_type_check CHECK (payment_type IN ('registration','session'));
  `);

  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  const count = await pool.query("SELECT COUNT(*)::int AS count FROM admins");
  if (count.rows[0].count === 0) {
    if (!username || !password || password.length < 12) {
      console.warn("No admin account exists. Set ADMIN_USERNAME and ADMIN_PASSWORD (at least 12 characters) in Render to create the first admin.");
    } else {
      const hash = await bcrypt.hash(password, 12);
      await pool.query("INSERT INTO admins(username, password_hash) VALUES($1,$2)", [username, hash]);
      console.log("Initial admin account created from Render environment settings.");
    }
  }
}

app.get("/api/health", (req, res) => res.json({ ok: true, service: "DigiTech Fitness & Wellness Lab" }));
app.get("/api/setup-status", asyncRoute(async (req, res) => {
  const result = await pool.query("SELECT COUNT(*)::int AS count FROM admins");
  res.json({ adminConfigured: result.rows[0].count > 0 });
}));
app.post("/api/login", loginLimiter, asyncRoute(async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: "Enter username and password." });
  const result = await pool.query("SELECT id, username, password_hash FROM admins WHERE username=$1", [String(username).trim()]);
  const admin = result.rows[0];
  if (!admin || !(await bcrypt.compare(String(password), admin.password_hash))) {
    return res.status(401).json({ error: "Incorrect username or password." });
  }
  req.session.adminId = admin.id;
  req.session.username = admin.username;
  res.json({ success: true, username: admin.username });
}));
app.post("/api/logout", (req, res) => req.session.destroy(() => res.json({ success: true })));
app.get("/api/me", (req, res) => {
  if (!req.session.adminId) return res.status(401).json({ authenticated: false });
  res.json({ authenticated: true, username: req.session.username });
});

app.get("/api/dashboard", requireAdmin, asyncRoute(async (req, res) => {
  const [members, revenue, attendance, expiring] = await Promise.all([
    pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE membership_end >= CURRENT_DATE)::int AS active FROM members"),
    pool.query("SELECT COALESCE(SUM(amount),0)::numeric(12,2) AS total FROM payments WHERE received_at >= date_trunc('month', CURRENT_DATE)"),
    pool.query("SELECT COUNT(*)::int AS total FROM attendance WHERE check_in::date = CURRENT_DATE"),
    pool.query("SELECT COUNT(*)::int AS total FROM members WHERE membership_end BETWEEN CURRENT_DATE AND CURRENT_DATE + 7")
  ]);
  res.json({ totalMembers: members.rows[0].total, activeMembers: members.rows[0].active, monthlyRevenue: money(revenue.rows[0].total), todayAttendance: attendance.rows[0].total, expiringSoon: expiring.rows[0].total });
}));

app.get("/api/members", requireAdmin, asyncRoute(async (req, res) => {
  const q = String(req.query.q || "").trim();
  const result = await pool.query(`
    SELECT m.*, m.plan AS session_package, m.membership_end AS session_end, COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.member_id=m.id),0)::numeric(12,2) AS total_paid,
    CASE WHEN m.membership_end >= CURRENT_DATE THEN 'Active' ELSE 'Expired' END AS status
    FROM members m
    WHERE ($1 = '' OR m.full_name ILIKE '%' || $1 || '%' OR m.national_id ILIKE '%' || $1 || '%' OR m.phone ILIKE '%' || $1 || '%' OR m.member_code ILIKE '%' || $1 || '%')
    ORDER BY m.created_at DESC LIMIT 500
  `, [q]);
  res.json(result.rows);
}));

app.post("/api/members", requireAdmin, asyncRoute(async (req, res) => {
  const b = req.body || {};
  const fullName = String(b.fullName || "").trim();
  const nationalId = String(b.nationalId || "").trim();
  const phone = String(b.phone || "").trim();
  const plan = String(b.plan || "");
  const regFee = money(b.registrationFee);
  const sessionCharge = money(b.sessionCharge);
  const method = b.method === "mpesa" ? "mpesa" : "cash";
  if (!fullName || !nationalId || !phone || !validPlan(plan)) return res.status(400).json({ error: "Name, ID number, phone and a valid plan are required." });
  if (regFee < 0 || sessionCharge < 0) return res.status(400).json({ error: "Amounts cannot be negative." });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const code = "DGF-" + Date.now().toString().slice(-8);
    const start = sessionCharge > 0 ? today() : null;
    const end = sessionCharge > 0 ? addPlanDays(today(), plan) : null;
    const inserted = await client.query(`
      INSERT INTO members(member_code,full_name,national_id,phone,emergency_name,emergency_phone,weight_kg,plan,membership_start,membership_end)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *
    `, [code, fullName, nationalId, phone, b.emergencyName || null, b.emergencyPhone || null, b.weightKg ? Number(b.weightKg) : null, plan, start, end]);
    const member = inserted.rows[0];
    const newPayments = [];
    if (regFee > 0) {
      const p = await client.query("INSERT INTO payments(member_id,payment_type,amount,method) VALUES($1,'registration',$2,$3) RETURNING id", [member.id, regFee, method]);
      newPayments.push({ id: p.rows[0].id, payment_type: "registration", amount: regFee });
    }
    if (sessionCharge > 0) {
      const p = await client.query("INSERT INTO payments(member_id,payment_type,amount,method) VALUES($1,'session',$2,$3) RETURNING id", [member.id, sessionCharge, method]);
      newPayments.push({ id: p.rows[0].id, payment_type: "session", amount: sessionCharge });
    }
    await client.query("COMMIT");
    const sms = [];
    for (const payment of newPayments) {
      try { sms.push(await sendPaymentSms({ paymentId: payment.id, member, amount: payment.amount, paymentType: payment.payment_type })); }
      catch (smsError) { console.error("Payment SMS failed:", smsError.message); sms.push({ status: "failed", message: "Payment saved; SMS could not be sent." }); }
    }
    res.status(201).json({ success: true, member: { ...member, session_package: member.plan, session_end: member.membership_end }, sms });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") return res.status(409).json({ error: "A member with that ID number is already registered." });
    throw err;
  } finally { client.release(); }
}));

app.post("/api/members/:id/payments", requireAdmin, asyncRoute(async (req, res) => {
  const memberId = Number(req.params.id);
  const { paymentType, amount, method, reference, plan } = req.body || {};
  const value = money(amount);
  if (!Number.isInteger(memberId) || value <= 0 || !["registration","session"].includes(paymentType) || !["cash","mpesa"].includes(method)) {
    return res.status(400).json({ error: "Check payment type, amount and method." });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query("SELECT * FROM members WHERE id=$1 FOR UPDATE", [memberId]);
    if (!found.rows.length) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Member not found." }); }
    const member = found.rows[0];
    const paymentResult = await client.query("INSERT INTO payments(member_id,payment_type,amount,method,reference) VALUES($1,$2,$3,$4,$5) RETURNING id", [memberId,paymentType,value,method,reference || null]);
    if (paymentType === "session") {
      const chosenPlan = plan && validPlan(plan) ? plan : member.plan;
      const startFrom = member.membership_end && member.membership_end >= today() ? addCalendarDays(member.membership_end, 1) : today();
      const end = addPlanDays(startFrom, chosenPlan);
      await client.query("UPDATE members SET plan=$1,membership_start=COALESCE(membership_start,CURRENT_DATE),membership_end=$2 WHERE id=$3", [chosenPlan,end,memberId]);
    }
    await client.query("COMMIT");
    let sms;
    try { sms = await sendPaymentSms({ paymentId: paymentResult.rows[0].id, member, amount: value, paymentType }); }
    catch (smsError) { console.error("Payment SMS failed:", smsError.message); sms = { status: "failed", message: "Payment saved; SMS could not be sent." }; }
    res.json({ success: true, message: "Payment recorded.", sms });
  } catch (err) { await client.query("ROLLBACK"); throw err; }
  finally { client.release(); }
}));

app.get("/api/members/:id/payments", requireAdmin, asyncRoute(async (req,res) => {
  const result = await pool.query("SELECT * FROM payments WHERE member_id=$1 ORDER BY received_at DESC", [Number(req.params.id)]);
  res.json(result.rows);
}));

app.post("/api/attendance/check-in", requireAdmin, asyncRoute(async (req,res) => {
  const code = String(req.body.memberCode || "").trim();
  if (!code) return res.status(400).json({ error: "Enter member code." });
  const found = await pool.query("SELECT id,full_name,membership_end AS session_end FROM members WHERE member_code=$1", [code]);
  if (!found.rows.length) return res.status(404).json({ error: "Member not found." });
  if (!found.rows[0].session_end || found.rows[0].session_end < today()) return res.status(403).json({ error: "Session package expired. Please renew before check-in." });
  try {
    await pool.query("INSERT INTO attendance(member_id) VALUES($1)", [found.rows[0].id]);
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "This member is already checked in." });
    throw err;
  }
  res.json({ success: true, member: found.rows[0] });
}));
app.post("/api/attendance/:id/check-out", requireAdmin, asyncRoute(async (req,res) => {
  const result = await pool.query("UPDATE attendance SET check_out=NOW() WHERE id=$1 AND check_out IS NULL RETURNING id", [Number(req.params.id)]);
  if (!result.rows.length) return res.status(404).json({ error: "Open attendance record not found." });
  res.json({ success: true });
}));
app.get("/api/attendance/open", requireAdmin, asyncRoute(async (req,res) => {
  const result = await pool.query("SELECT a.id,a.check_in,m.member_code,m.full_name FROM attendance a JOIN members m ON m.id=a.member_id WHERE a.check_out IS NULL ORDER BY a.check_in DESC");
  res.json(result.rows);
}));

app.use(express.static(path.join(__dirname, "public")));
app.get("/", (req,res) => res.sendFile(path.join(__dirname, "public", "login.html")));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

initializeDatabase().then(() => {
  app.listen(PORT, () => console.log("DigiTech server listening on port " + PORT));
}).catch(err => {
  console.error("Startup failed:", err.message);
  process.exit(1);
});
