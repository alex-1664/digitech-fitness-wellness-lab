const crypto = require("crypto");
const { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } = require("@simplewebauthn/server");

const MEMBER_COOKIE = "digitech_member";
const MEMBER_TTL = 7 * 24 * 60 * 60;
const memberLoginAttempts = new Map();
const otpRequestAttempts = new Map();

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function passwordHash(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + crypto.scryptSync(String(password), salt, 64).toString("hex");
}
function verifyPassword(password, saved) {
  const parts = String(saved || "").split(":");
  if (parts.length !== 2) return false;
  return safeEqual(crypto.scryptSync(String(password), parts[0], 64).toString("hex"), parts[1]);
}
function signMember(payload) {
  if (!process.env.SESSION_SECRET) throw new Error("Member login is not configured.");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(body).digest("base64url");
  return body + "." + sig;
}
function readMemberCookie(req) {
  const header = req.headers.cookie || "";
  const item = header.split(";").map(v => v.trim()).find(v => v.startsWith(MEMBER_COOKIE + "="));
  return item ? decodeURIComponent(item.slice(MEMBER_COOKIE.length + 1)) : "";
}
function memberSession(req) {
  if (!process.env.SESSION_SECRET) return null;
  const parts = readMemberCookie(req).split(".");
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(parts[0]).digest("base64url");
  if (!safeEqual(parts[1], expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (!payload.memberId || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (_) { return null; }
}

async function initializeMemberPortal(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_accounts (
      member_id TEXT PRIMARY KEY REFERENCES members(member_id) ON DELETE CASCADE,
      password_hash TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_login_at TIMESTAMPTZ
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_workout_plans (
      id BIGSERIAL PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES members(member_id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      schedule TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_password_otps (
      member_id TEXT PRIMARY KEY REFERENCES member_accounts(member_id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_passkeys (
      credential_id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES member_accounts(member_id) ON DELETE CASCADE,
      public_key TEXT NOT NULL,
      counter BIGINT NOT NULL DEFAULT 0,
      transports JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_goal_photos (
      id BIGSERIAL PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES members(member_id) ON DELETE CASCADE,
      image_data TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      photo_date DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_auth_challenges (
      member_id TEXT NOT NULL REFERENCES member_accounts(member_id) ON DELETE CASCADE,
      purpose TEXT NOT NULL,
      challenge TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY(member_id,purpose)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gym_announcements (
      id BIGSERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      starts_at DATE NOT NULL DEFAULT CURRENT_DATE,
      expires_at DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

function registerMemberPortalRoutes(app, pool, requireAdmin, requireDatabase) {
  const requireMember = async (req, res, next) => {
    const session = memberSession(req);
    if (!session) return res.status(401).json({ error: "Please sign in to your member account." });
    try {
      const result = await pool.query(
        "SELECT a.member_id,a.active,a.must_change_password,m.name,m.phone,m.plan,m.membership_start_date,m.expires_on,m.weight,m.weights,m.qr_token FROM member_accounts a JOIN members m ON m.member_id=a.member_id WHERE a.member_id=$1",
        [session.memberId]
      );
      if (!result.rowCount || !result.rows[0].active) return res.status(401).json({ error: "Your member account is inactive. Please contact DigiTech administration." });
      if (result.rows[0].must_change_password && req.path !== "/api/member-auth/me" && req.path !== "/api/member-auth/change-password") return res.status(403).json({ error: "Change your temporary password before using the member portal.", mustChangePassword: true });
      req.memberAccount = result.rows[0];
      req.memberSession = session;
      next();
    } catch (error) {
      console.error("Member session lookup failed:", error.message);
      res.status(503).json({ error: "Member portal is temporarily unavailable." });
    }
  };

  app.post("/api/member-auth/login", requireDatabase, async (req, res) => {
    const memberId = String(req.body.memberId || "").trim();
    const password = String(req.body.password || "");
    if (!memberId || !password || memberId.length > 80 || password.length > 200) return res.status(400).json({ error: "Enter your member ID and password." });
    const attemptKey = String(req.ip || "unknown") + ":" + memberId;
    const now = Date.now();
    const recent = (memberLoginAttempts.get(attemptKey) || []).filter(t => now - t < 15 * 60 * 1000);
    if (recent.length >= 8) return res.status(429).json({ error: "Too many sign-in attempts. Wait 15 minutes and try again." });
    if (!process.env.SESSION_SECRET) return res.status(503).json({ error: "Member login is not configured by the site administrator." });
    try {
      const found = await pool.query("SELECT a.password_hash,a.active,a.must_change_password,m.member_id,m.name FROM member_accounts a JOIN members m ON m.member_id=a.member_id WHERE a.member_id=$1", [memberId]);
      if (!found.rowCount || !found.rows[0].active || !verifyPassword(password, found.rows[0].password_hash)) { recent.push(now); memberLoginAttempts.set(attemptKey, recent); return res.status(401).json({ error: "Member ID or password is incorrect." }); }
      memberLoginAttempts.delete(attemptKey);
      const row = found.rows[0];
      await pool.query("UPDATE member_accounts SET last_login_at=NOW() WHERE member_id=$1", [memberId]);
      const token = signMember({ memberId: row.member_id, exp: Math.floor(Date.now() / 1000) + MEMBER_TTL });
      res.setHeader("Set-Cookie", MEMBER_COOKIE + "=" + encodeURIComponent(token) + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=" + MEMBER_TTL);
      res.json({ ok: true, name: row.name, mustChangePassword: row.must_change_password, redirect: "/member.html" });
    } catch (error) {
      console.error("Member login failed:", error.message);
      res.status(503).json({ error: "Member sign-in is temporarily unavailable." });
    }
  });


  function normalizeKenyanPhone(value) {
    let phone = String(value || "").replace(/[\s()-]/g, "");
    if (/^0[17]\d{8}$/.test(phone)) phone = "254" + phone.slice(1);
    else if (/^\+254[17]\d{8}$/.test(phone)) phone = phone.slice(1);
    return /^254[17]\d{8}$/.test(phone) ? phone : "";
  }
  function maskPhone(phone) { return phone ? phone.slice(0, 6) + "•••" + phone.slice(-2) : ""; }
  function otpHash(memberId, code) {
    return crypto.createHmac("sha256", process.env.SESSION_SECRET || "digitech-otp-unconfigured").update(memberId + ":" + code).digest("hex");
  }
  async function sendMemberOtp(phone, code) {
    const apiKey = process.env.MACRASMS_API_KEY;
    const apiUrl = process.env.MACRASMS_API_URL || "https://sms.macrasms.com/api/v1/";
    const senderId = process.env.MACRASMS_SENDER_ID;
    if (!apiKey || !senderId) throw new Error("SMS is not configured. The administrator must add MACRASMS_API_KEY and MACRASMS_SENDER_ID in Render.");
    const response = await fetch(apiUrl, { method:"POST", headers:{ Authorization:"Bearer "+apiKey, "X-Sender-Id":senderId, Accept:"application/json", "Content-Type":"application/json" }, body:JSON.stringify({ recipients:[phone], message_text:"Your DigiTech Fitness password reset code is "+code+". It expires in 5 minutes. Do not share this code." }), signal:AbortSignal.timeout(15000) });
    const data = await response.json().catch(()=>({}));
    if (!response.ok || data.success !== true) throw new Error("SMS provider did not accept the OTP message.");
  }

  app.post("/api/member-auth/forgot-password/request", requireDatabase, async (req,res) => {
    const ip = String(req.ip || "unknown");
    const now = Date.now();
    const recentRequests = (otpRequestAttempts.get(ip) || []).filter(t => now - t < 30 * 60 * 1000);
    if (recentRequests.length >= 5) return res.status(429).json({error:"Too many password reset requests from this connection. Try again in 30 minutes."});
    const memberId = String(req.body.memberId || "").trim();
    if (!memberId || memberId.length > 80) return res.status(400).json({error:"Enter your member ID."});
    try {
      const found = await pool.query("SELECT a.member_id,a.active,m.phone FROM member_accounts a JOIN members m ON m.member_id=a.member_id WHERE a.member_id=$1",[memberId]);
      if (!found.rowCount || !found.rows[0].active) return res.status(404).json({error:"No active member account was found. Please contact DigiTech administration."});
      const phone = normalizeKenyanPhone(found.rows[0].phone);
      if (!phone) return res.status(400).json({error:"The phone number registered with DigiTech is not a valid Kenyan mobile number. Please ask the admin to update it."});
      const old = await pool.query("SELECT last_sent_at FROM member_password_otps WHERE member_id=$1",[memberId]);
      if (old.rowCount && Date.now() - new Date(old.rows[0].last_sent_at).getTime() < 60000) return res.status(429).json({error:"Please wait one minute before requesting another OTP."});
      if (!process.env.MACRASMS_API_KEY || !process.env.MACRASMS_SENDER_ID) return res.status(503).json({error:"SMS delivery is not configured yet. DigiTech admin must configure the SMS provider in Render."});
      recentRequests.push(now);
      otpRequestAttempts.set(ip, recentRequests);
      const code = String(crypto.randomInt(100000,1000000));
      await pool.query("INSERT INTO member_password_otps(member_id,code_hash,expires_at,attempts,last_sent_at) VALUES($1,$2,NOW()+INTERVAL '5 minutes',0,NOW()) ON CONFLICT(member_id) DO UPDATE SET code_hash=EXCLUDED.code_hash,expires_at=EXCLUDED.expires_at,attempts=0,last_sent_at=NOW()",[memberId,otpHash(memberId,code)]);
      try { await sendMemberOtp(phone,code); }
      catch(error) { await pool.query("DELETE FROM member_password_otps WHERE member_id=$1",[memberId]); console.error("Member OTP SMS failed:",error.message); return res.status(502).json({error:"Could not send the OTP SMS. Please try again later."}); }
      res.json({ok:true,message:"A 6-digit OTP has been sent to your registered phone number.",phone:maskPhone(phone)});
    } catch(error) { console.error("OTP request failed:",error.message); res.status(500).json({error:"Could not request a password reset. Please try again."}); }
  });

  app.post("/api/member-auth/forgot-password/verify", requireDatabase, async (req,res) => {
    const memberId=String(req.body.memberId||"").trim(), code=String(req.body.otp||"").trim(), next=String(req.body.newPassword||"");
    if(!memberId || !/^\d{6}$/.test(code)) return res.status(400).json({error:"Enter your member ID and the 6-digit OTP."});
    if(next.length<10 || next.length>200) return res.status(400).json({error:"Your new password must contain at least 10 characters."});
    try {
      const result=await pool.query("SELECT code_hash,expires_at,attempts FROM member_password_otps WHERE member_id=$1",[memberId]);
      if(!result.rowCount) return res.status(400).json({error:"OTP is missing or expired. Request a new code."});
      const otp=result.rows[0];
      if(new Date(otp.expires_at).getTime()<Date.now()) { await pool.query("DELETE FROM member_password_otps WHERE member_id=$1",[memberId]); return res.status(400).json({error:"OTP has expired. Request a new code."}); }
      if(Number(otp.attempts)>=5) { await pool.query("DELETE FROM member_password_otps WHERE member_id=$1",[memberId]); return res.status(429).json({error:"Too many incorrect OTP attempts. Request a new code."}); }
      if(!safeEqual(otpHash(memberId,code),otp.code_hash)) { await pool.query("UPDATE member_password_otps SET attempts=attempts+1 WHERE member_id=$1",[memberId]); return res.status(401).json({error:"The OTP is incorrect."}); }
      const updated=await pool.query("UPDATE member_accounts SET password_hash=$2,must_change_password=FALSE,updated_at=NOW() WHERE member_id=$1 AND active=TRUE RETURNING member_id",[memberId,passwordHash(next)]);
      await pool.query("DELETE FROM member_password_otps WHERE member_id=$1",[memberId]);
      if(!updated.rowCount) return res.status(404).json({error:"Member account not found or inactive."});
      res.json({ok:true,message:"Password reset successfully. You can now sign in."});
    } catch(error) { console.error("OTP verification failed:",error.message); res.status(500).json({error:"Could not reset your password. Please try again."}); }
  });

  function webAuthnConfig(req) {
    const origin = process.env.APP_BASE_URL || (req.protocol + "://" + req.get("host"));
    const url = new URL(origin);
    return { rpName:"DigiTech Fitness & Wellness Gym", rpID:url.hostname, origin:url.origin };
  }
  async function saveChallenge(memberId,purpose,challenge) {
    await pool.query("INSERT INTO member_auth_challenges(member_id,purpose,challenge,expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '5 minutes') ON CONFLICT(member_id,purpose) DO UPDATE SET challenge=EXCLUDED.challenge,expires_at=EXCLUDED.expires_at",[memberId,purpose,challenge]);
  }
  async function takeChallenge(memberId,purpose) {
    const result=await pool.query("DELETE FROM member_auth_challenges WHERE member_id=$1 AND purpose=$2 AND expires_at>NOW() RETURNING challenge",[memberId,purpose]);
    return result.rowCount?result.rows[0].challenge:null;
  }
  app.post("/api/member-auth/passkey/register-options",requireDatabase,requireMember,async(req,res)=>{
    try {
      const cfg=webAuthnConfig(req), account=req.memberAccount;
      const existing=await pool.query("SELECT credential_id,transports FROM member_passkeys WHERE member_id=$1",[account.member_id]);
      const options=await generateRegistrationOptions({rpName:cfg.rpName,rpID:cfg.rpID,userName:account.member_id,userDisplayName:account.name,attestationType:"none",authenticatorSelection:{residentKey:"preferred",userVerification:"required",authenticatorAttachment:"platform"},excludeCredentials:existing.rows.map(x=>({id:x.credential_id,transports:x.transports}))});
      await saveChallenge(account.member_id,"register",options.challenge);
      res.json(options);
    } catch(error){console.error("Passkey registration options failed:",error.message);res.status(500).json({error:"Could not start fingerprint/passkey setup."});}
  });
  app.post("/api/member-auth/passkey/register-verify",requireDatabase,requireMember,async(req,res)=>{
    try {
      const cfg=webAuthnConfig(req),challenge=await takeChallenge(req.memberAccount.member_id,"register");
      if(!challenge)return res.status(400).json({error:"Passkey setup expired. Please try again."});
      const verification=await verifyRegistrationResponse({response:req.body.credential,expectedChallenge:challenge,expectedOrigin:cfg.origin,expectedRPID:cfg.rpID,requireUserVerification:true});
      if(!verification.verified || !verification.registrationInfo)return res.status(400).json({error:"Fingerprint/passkey verification failed."});
      const cred=verification.registrationInfo.credential;
      await pool.query("INSERT INTO member_passkeys(credential_id,member_id,public_key,counter,transports) VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT(credential_id) DO NOTHING",[cred.id,req.memberAccount.member_id,Buffer.from(cred.publicKey).toString("base64"),cred.counter,JSON.stringify(cred.transports||[])]);
      res.json({ok:true,message:"Fingerprint/passkey sign-in has been enabled on this device."});
    } catch(error){console.error("Passkey registration verify failed:",error.message);res.status(400).json({error:"Could not verify this device. Try again or use your password."});}
  });
  app.post("/api/member-auth/passkey/login-options",requireDatabase,async(req,res)=>{
    const memberId=String(req.body.memberId||"").trim();
    if(!memberId)return res.status(400).json({error:"Enter your member ID first."});
    try {
      const account=await pool.query("SELECT a.active,m.name FROM member_accounts a JOIN members m ON m.member_id=a.member_id WHERE a.member_id=$1",[memberId]);
      const creds=await pool.query("SELECT credential_id,transports FROM member_passkeys WHERE member_id=$1",[memberId]);
      if(!account.rowCount || !account.rows[0].active || !creds.rowCount)return res.status(404).json({error:"No passkey is registered for this member on a device."});
      const cfg=webAuthnConfig(req);
      const options=await generateAuthenticationOptions({rpID:cfg.rpID,userVerification:"required",allowCredentials:creds.rows.map(x=>({id:x.credential_id,transports:x.transports}))});
      await saveChallenge(memberId,"authenticate",options.challenge);
      res.json(options);
    }catch(error){console.error("Passkey login options failed:",error.message);res.status(500).json({error:"Could not start fingerprint sign-in."});}
  });
  app.post("/api/member-auth/passkey/login-verify",requireDatabase,async(req,res)=>{
    const memberId=String(req.body.memberId||"").trim();
    try {
      const cfg=webAuthnConfig(req),challenge=await takeChallenge(memberId,"authenticate");
      if(!challenge)return res.status(400).json({error:"Fingerprint sign-in expired. Try again."});
      const saved=await pool.query("SELECT c.credential_id,c.public_key,c.counter,c.transports,a.active,a.must_change_password,m.name FROM member_passkeys c JOIN member_accounts a ON a.member_id=c.member_id JOIN members m ON m.member_id=a.member_id WHERE c.member_id=$1 AND c.credential_id=$2",[memberId,String(req.body.credential&&req.body.credential.id||"")]);
      if(!saved.rowCount || !saved.rows[0].active)return res.status(401).json({error:"This member device is not authorised."});
      const row=saved.rows[0];
      const verification=await verifyAuthenticationResponse({response:req.body.credential,expectedChallenge:challenge,expectedOrigin:cfg.origin,expectedRPID:cfg.rpID,credential:{id:row.credential_id,publicKey:Buffer.from(row.public_key,"base64"),counter:Number(row.counter),transports:row.transports},requireUserVerification:true});
      if(!verification.verified)return res.status(401).json({error:"Fingerprint/passkey check failed."});
      await pool.query("UPDATE member_passkeys SET counter=$2 WHERE credential_id=$1",[row.credential_id,verification.authenticationInfo.newCounter]);
      await pool.query("UPDATE member_accounts SET last_login_at=NOW() WHERE member_id=$1",[memberId]);
      const token=signMember({memberId,exp:Math.floor(Date.now()/1000)+MEMBER_TTL});
      res.setHeader("Set-Cookie",MEMBER_COOKIE+"="+encodeURIComponent(token)+"; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age="+MEMBER_TTL);
      res.json({ok:true,mustChangePassword:row.must_change_password,redirect:"/member.html"});
    }catch(error){console.error("Passkey login failed:",error.message);res.status(401).json({error:"Could not sign in with this device. Use your password or reset it with OTP."});}
  });

  app.post("/api/member-auth/logout", (req, res) => {
    res.setHeader("Set-Cookie", MEMBER_COOKIE + "=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0");
    res.json({ ok: true });
  });

  app.get("/api/member-auth/me", requireDatabase, requireMember, (req, res) => {
    const m = req.memberAccount;
    res.json({ authenticated: true, member: { memberId: m.member_id, name: m.name, phone: m.phone, plan: m.plan, membershipStartDate: m.membership_start_date, expiresOn: m.expires_on, weight: Number(m.weight), qrToken: m.qr_token, mustChangePassword: m.must_change_password } });
  });

  app.post("/api/member-auth/change-password", requireDatabase, requireMember, async (req, res) => {
    const current = String(req.body.currentPassword || "");
    const next = String(req.body.newPassword || "");
    if (next.length < 10 || next.length > 200) return res.status(400).json({ error: "Your new password must contain at least 10 characters." });
    try {
      const saved = await pool.query("SELECT password_hash FROM member_accounts WHERE member_id=$1", [req.memberAccount.member_id]);
      if (!verifyPassword(current, saved.rows[0].password_hash)) return res.status(401).json({ error: "Current password is incorrect." });
      await pool.query("UPDATE member_accounts SET password_hash=$2,must_change_password=FALSE,updated_at=NOW() WHERE member_id=$1", [req.memberAccount.member_id, passwordHash(next)]);
      res.json({ ok: true, message: "Password updated successfully." });
    } catch (error) {
      console.error("Member password change failed:", error.message);
      res.status(500).json({ error: "Could not update your password. Please try again." });
    }
  });

  app.get("/api/member/dashboard", requireDatabase, requireMember, async (req, res) => {
    const id = req.memberAccount.member_id;
    try {
      const [payments, attendance, monthlyAttendance, weights] = await Promise.all([
        pool.query("SELECT COALESCE(SUM(amount),0) AS total,COUNT(*) AS count,MAX(paid_at) AS last_paid FROM payments WHERE member_id=$1", [id]),
        pool.query("SELECT COUNT(*) AS total,MAX(check_in) AS last_visit FROM attendance WHERE member_id=$1", [id]),
        pool.query("SELECT TO_CHAR(DATE_TRUNC('month', check_in AT TIME ZONE 'Africa/Nairobi'), 'YYYY-MM') AS month, COUNT(*)::int AS sessions FROM attendance WHERE member_id=$1 GROUP BY DATE_TRUNC('month', check_in AT TIME ZONE 'Africa/Nairobi') ORDER BY DATE_TRUNC('month', check_in AT TIME ZONE 'Africa/Nairobi') DESC", [id]),
        pool.query("SELECT weight,weights FROM members WHERE member_id=$1", [id])
      ]);
      const m = req.memberAccount;
      res.json({
        member: { memberId: m.member_id, name: m.name, phone: m.phone, plan: m.plan, membershipStartDate: m.membership_start_date, expiresOn: m.expires_on, weight: Number(m.weight), qrToken: m.qr_token },
        payments: { total: Number(payments.rows[0].total), count: Number(payments.rows[0].count), lastPaid: payments.rows[0].last_paid },
        attendance: { total: Number(attendance.rows[0].total), lastVisit: attendance.rows[0].last_visit },
        monthlyAttendance: monthlyAttendance.rows.map(row => ({ month: row.month, sessions: Number(row.sessions) })),
        weights: Array.isArray(weights.rows[0].weights) ? weights.rows[0].weights : []
      });
    } catch (error) {
      console.error("Member dashboard failed:", error.message);
      res.status(500).json({ error: "Could not load your dashboard." });
    }
  });

  app.post("/api/member/weight", requireDatabase, requireMember, async (req, res) => {
    const weight=Number(req.body.weight), date=String(req.body.date||new Date().toISOString().slice(0,10));
    if(!Number.isFinite(weight)||weight<20||weight>350)return res.status(400).json({error:"Enter a valid weight between 20 and 350 kg."});
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return res.status(400).json({error:"Choose a valid date."});
    try{
      const id=req.memberAccount.member_id;
      const saved=await pool.query("UPDATE members SET weight=$2,weights=COALESCE(weights,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('date',$3::text,'weight',$2::numeric)),updated_at=NOW() WHERE member_id=$1 RETURNING weight,weights",[id,weight,date]);
      res.json({ok:true,weight:Number(saved.rows[0].weight),weights:saved.rows[0].weights,message:"Your weight entry has been saved."});
    }catch(error){console.error("Member self weight update failed:",error.message);res.status(500).json({error:"Could not save your weight entry."});}
  });

  app.get("/api/member/goal-photos", requireDatabase, requireMember, async (req,res)=>{
    try {
      const result=await pool.query("SELECT id,image_data AS \"imageData\",caption,photo_date AS \"photoDate\",created_at AS \"createdAt\" FROM member_goal_photos WHERE member_id=$1 ORDER BY photo_date DESC,created_at DESC LIMIT 60",[req.memberAccount.member_id]);
      res.json(result.rows);
    } catch(error){console.error("Member goal photos load failed:",error.message);res.status(500).json({error:"Could not load your challenge photos."});}
  });

  app.post("/api/member/goal-photos", requireDatabase, requireMember, async (req,res)=>{
    const imageData=String(req.body.imageData||"");
    const caption=String(req.body.caption||"").trim().slice(0,300);
    const photoDate=String(req.body.photoDate||"");
    if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(imageData))return res.status(400).json({error:"Please upload a valid JPG photo."});
    if(imageData.length>2_800_000)return res.status(413).json({error:"Photo is too large. Please choose a smaller image."});
    if(photoDate&&!/^\d{4}-\d{2}-\d{2}$/.test(photoDate))return res.status(400).json({error:"Choose a valid photo date."});
    try{
      const result=await pool.query("INSERT INTO member_goal_photos(member_id,image_data,caption,photo_date) VALUES($1,$2,$3,COALESCE(NULLIF($4,'')::date,CURRENT_DATE)) RETURNING id,image_data AS \"imageData\",caption,photo_date AS \"photoDate\",created_at AS \"createdAt\"",[req.memberAccount.member_id,imageData,caption,photoDate]);
      res.status(201).json({ok:true,message:"Your progress photo has been saved privately.",photo:result.rows[0]});
    }catch(error){console.error("Member goal photo upload failed:",error.message);res.status(500).json({error:"Could not save your photo. Please try again."});}
  });

  app.delete("/api/member/goal-photos/:id", requireDatabase, requireMember, async (req,res)=>{
    const id=Number(req.params.id);
    if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Invalid photo."});
    try{
      const result=await pool.query("DELETE FROM member_goal_photos WHERE id=$1 AND member_id=$2 RETURNING id",[id,req.memberAccount.member_id]);
      if(!result.rowCount)return res.status(404).json({error:"Photo not found in your account."});
      const photos=await pool.query("SELECT id,image_data AS \"imageData\",caption,photo_date AS \"photoDate\",created_at AS \"createdAt\" FROM member_goal_photos WHERE member_id=$1 ORDER BY photo_date DESC,created_at DESC LIMIT 60",[req.memberAccount.member_id]);
      res.json({ok:true,photos:photos.rows});
    }catch(error){console.error("Member goal photo delete failed:",error.message);res.status(500).json({error:"Could not delete this photo."});}
  });

  app.get("/api/member/arrears", requireDatabase, requireMember, async (req,res)=>{
    try {
      const result=await pool.query(`SELECT id,arrears_date AS "arrearsDate",COALESCE(arrears_from_date,arrears_date) AS "fromDate",COALESCE(arrears_to_date,arrears_date) AS "toDate",arrears_month AS "arrearsMonth",amount,paid_amount AS "paidAmount",(amount-paid_amount)::numeric(12,2) AS balance FROM member_arrears WHERE member_id=$1 AND paid_amount<amount ORDER BY arrears_month DESC`,[req.memberAccount.member_id]);
      res.json(result.rows);
    } catch(error) { console.error("Member arrears failed:",error.message);res.status(500).json({error:"Could not load your outstanding months."}); }
  });

  app.get("/api/member/payments", requireDatabase, requireMember, async (req, res) => {
    try {
      const result = await pool.query("SELECT id,amount,payment_type AS \"paymentType\",method,reference,paid_at AS \"paidAt\",subscription_month AS \"subscriptionMonth\",registration_month AS \"registrationMonth\",period_start_date AS \"periodStartDate\",period_end_date AS \"periodEndDate\" FROM payments WHERE member_id=$1 ORDER BY paid_at DESC LIMIT 100", [req.memberAccount.member_id]);
      res.json(result.rows);
    } catch (error) {
      console.error("Member payments failed:", error.message);
      res.status(500).json({ error: "Could not load your payment history." });
    }
  });

  app.post("/api/member/attendance/check-in", requireDatabase, requireMember, async (req, res) => {
    const memberId = req.memberAccount.member_id;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [memberId]);
      const duplicate = await client.query(
        "SELECT id FROM attendance WHERE member_id=$1 AND (check_in AT TIME ZONE 'Africa/Nairobi')::date=(NOW() AT TIME ZONE 'Africa/Nairobi')::date LIMIT 1",
        [memberId]
      );
      if (duplicate.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({ duplicate: true, message: "You have already checked in today." });
      }
      const saved = await client.query(
        "INSERT INTO attendance(member_id,check_in_method,plan_at_checkin,daily_revenue_amount) SELECT member_id,'member_portal',plan,CASE WHEN plan='Daily' THEN 100 ELSE 0 END FROM members WHERE member_id=$1 RETURNING check_in AS \"checkIn\",check_out AS \"checkOut\"",
        [memberId]
      );
      await client.query("COMMIT");
      res.status(201).json({
        ok: true,
        message: "Attendance recorded successfully. Welcome to DigiTech!",
        attendance: saved.rows[0]
      });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("Member portal check-in failed:", error.message);
      res.status(500).json({ error: "Could not record your attendance. Please try again." });
    } finally {
      client.release();
    }
  });

  app.get("/api/member/attendance", requireDatabase, requireMember, async (req, res) => {
    try {
      const result = await pool.query("SELECT check_in AS \"checkIn\",check_out AS \"checkOut\" FROM attendance WHERE member_id=$1 ORDER BY check_in DESC LIMIT 100", [req.memberAccount.member_id]);
      res.json(result.rows);
    } catch (error) {
      console.error("Member attendance failed:", error.message);
      res.status(500).json({ error: "Could not load your attendance history." });
    }
  });

  app.get("/api/member/workouts", requireDatabase, requireMember, async (req, res) => {
    try {
      const result = await pool.query("SELECT id,title,details,schedule,created_at AS \"createdAt\" FROM member_workout_plans WHERE member_id=$1 AND active=TRUE ORDER BY created_at DESC", [req.memberAccount.member_id]);
      res.json(result.rows);
    } catch (error) {
      console.error("Member workouts failed:", error.message);
      res.status(500).json({ error: "Could not load workout plans." });
    }
  });

  app.get("/api/member/announcements", requireDatabase, requireMember, async (req, res) => {
    try {
      const result = await pool.query("SELECT id,title,body,starts_at AS \"startsAt\",expires_at AS \"expiresAt\" FROM gym_announcements WHERE starts_at<=CURRENT_DATE AND (expires_at IS NULL OR expires_at>=CURRENT_DATE) ORDER BY created_at DESC LIMIT 30");
      res.json(result.rows);
    } catch (error) {
      console.error("Member announcements failed:", error.message);
      res.status(500).json({ error: "Could not load gym announcements." });
    }
  });

  app.get("/api/admin/member-accounts", requireAdmin, requireDatabase, async (req, res) => {
    try {
      const result = await pool.query("SELECT m.member_id AS \"memberId\",m.name,m.phone,m.plan,a.active,a.must_change_password AS \"mustChangePassword\",a.created_at AS \"createdAt\",a.last_login_at AS \"lastLoginAt\" FROM members m LEFT JOIN member_accounts a ON a.member_id=m.member_id ORDER BY m.name");
      res.json(result.rows);
    } catch (error) {
      console.error("Member account list failed:", error.message);
      res.status(500).json({ error: "Could not load member accounts." });
    }
  });

  app.post("/api/admin/member-accounts", requireAdmin, requireDatabase, async (req, res) => {
    const memberId = String(req.body.memberId || "").trim();
    const temporaryPassword = String(req.body.temporaryPassword || "");
    if (!memberId || temporaryPassword.length < 10 || temporaryPassword.length > 200) return res.status(400).json({ error: "Choose a member and enter a temporary password of at least 10 characters." });
    try {
      const member = await pool.query("SELECT member_id,name FROM members WHERE member_id=$1", [memberId]);
      if (!member.rowCount) return res.status(404).json({ error: "Member not found. Register the member first." });
      const result = await pool.query("INSERT INTO member_accounts(member_id,password_hash,active,must_change_password) VALUES($1,$2,TRUE,TRUE) ON CONFLICT(member_id) DO NOTHING RETURNING member_id", [memberId, passwordHash(temporaryPassword)]);
      if (!result.rowCount) return res.status(409).json({ error: "This member already has a portal account. Use Reset password or activate the existing account." });
      res.status(201).json({ ok: true, message: "Member account created. Share the temporary password privately; the member must change it after signing in.", member: member.rows[0] });
    } catch (error) {
      console.error("Member account creation failed:", error.message);
      res.status(500).json({ error: "Could not create the member account." });
    }
  });

  app.post("/api/admin/member-accounts/:id/reset-password", requireAdmin, requireDatabase, async (req, res) => {
    const temporaryPassword = String(req.body.temporaryPassword || "");
    if (temporaryPassword.length < 10 || temporaryPassword.length > 200) return res.status(400).json({ error: "Temporary password must contain at least 10 characters." });
    try {
      const result = await pool.query("UPDATE member_accounts SET password_hash=$2,must_change_password=TRUE,active=TRUE,updated_at=NOW() WHERE member_id=$1 RETURNING member_id", [req.params.id, passwordHash(temporaryPassword)]);
      if (!result.rowCount) return res.status(404).json({ error: "Member portal account not found." });
      res.json({ ok: true, message: "Temporary password reset. The member must change it after signing in." });
    } catch (error) {
      console.error("Member password reset failed:", error.message);
      res.status(500).json({ error: "Could not reset the member password." });
    }
  });

  app.patch("/api/admin/member-accounts/:id/status", requireAdmin, requireDatabase, async (req, res) => {
    const active = req.body.active;
    if (typeof active !== "boolean") return res.status(400).json({ error: "Choose whether the account should be active." });
    try {
      const result = await pool.query("UPDATE member_accounts SET active=$2,updated_at=NOW() WHERE member_id=$1 RETURNING member_id,active", [req.params.id, active]);
      if (!result.rowCount) return res.status(404).json({ error: "Member portal account not found." });
      res.json({ ok: true, account: result.rows[0] });
    } catch (error) {
      console.error("Member account status update failed:", error.message);
      res.status(500).json({ error: "Could not update member account status." });
    }
  });

  app.post("/api/admin/member-workouts", requireAdmin, requireDatabase, async (req, res) => {
    const memberId = String(req.body.memberId || "").trim();
    const title = String(req.body.title || "").trim().slice(0,120);
    const details = String(req.body.details || "").trim().slice(0,4000);
    const schedule = String(req.body.schedule || "").trim().slice(0,500);
    if (!memberId || !title) return res.status(400).json({ error: "Choose a member and enter a workout title." });
    try {
      const result = await pool.query("INSERT INTO member_workout_plans(member_id,title,details,schedule) SELECT member_id,$2,$3,$4 FROM members WHERE member_id=$1 RETURNING id,title", [memberId,title,details,schedule]);
      if (!result.rowCount) return res.status(404).json({ error: "Member not found." });
      res.status(201).json({ ok: true, workout: result.rows[0] });
    } catch (error) {
      console.error("Workout assignment failed:", error.message);
      res.status(500).json({ error: "Could not assign the workout plan." });
    }
  });

  app.post("/api/admin/announcements", requireAdmin, requireDatabase, async (req, res) => {
    const title = String(req.body.title || "").trim().slice(0,120);
    const body = String(req.body.body || "").trim().slice(0,3000);
    const startsAt = String(req.body.startsAt || "");
    const expiresAt = String(req.body.expiresAt || "");
    if (!title || !body) return res.status(400).json({ error: "Enter an announcement title and message." });
    if (startsAt && !/^\d{4}-\d{2}-\d{2}$/.test(startsAt)) return res.status(400).json({ error: "Enter a valid start date." });
    if (expiresAt && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) return res.status(400).json({ error: "Enter a valid expiry date." });
    try {
      const result = await pool.query("INSERT INTO gym_announcements(title,body,starts_at,expires_at) VALUES($1,$2,COALESCE(NULLIF($3,'')::date,CURRENT_DATE),NULLIF($4,'')::date) RETURNING id,title", [title,body,startsAt,expiresAt]);
      res.status(201).json({ ok: true, announcement: result.rows[0] });
    } catch (error) {
      console.error("Announcement publish failed:", error.message);
      res.status(500).json({ error: "Could not publish the announcement." });
    }
  });
}

module.exports = { initializeMemberPortal, registerMemberPortalRoutes };
