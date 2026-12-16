"use strict";

function validDate(value) { return /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")); }
function validMonth(value) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || "")); }
function validAmount(value) { const n=Number(value); return Number.isFinite(n)&&n>0&&n<=100000000?n:null; }

async function initializeArrears(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS member_arrears (
      id BIGSERIAL PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES members(member_id) ON DELETE CASCADE,
      arrears_date DATE NOT NULL,
      arrears_month TEXT NOT NULL CHECK (arrears_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
      amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
      paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0 AND paid_amount <= amount),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(member_id, arrears_month)
    )
  `);
  await pool.query("ALTER TABLE member_arrears ADD COLUMN IF NOT EXISTS arrears_from_date DATE");
  await pool.query("ALTER TABLE member_arrears ADD COLUMN IF NOT EXISTS arrears_to_date DATE");
  await pool.query("CREATE INDEX IF NOT EXISTS member_arrears_member_idx ON member_arrears(member_id,arrears_month)");
}

function registerArrearsRoutes(app,pool,requireAdmin,requireDatabase) {
  app.get("/api/finance/arrears/members",requireAdmin,requireDatabase,async(req,res)=>{
    try {
      const r=await pool.query("SELECT member_id AS \"memberId\",name,phone FROM members ORDER BY name");
      res.json(r.rows);
    } catch(e) { console.error("Arrears member list failed:",e.message);res.status(500).json({error:"Could not load members."}); }
  });

  app.get("/api/finance/arrears",requireAdmin,requireDatabase,async(req,res)=>{
    try {
      const r=await pool.query(`SELECT a.id,a.member_id AS "memberId",m.name AS "memberName",a.arrears_date::text AS "arrearsDate",COALESCE(a.arrears_from_date,a.arrears_date)::text AS "fromDate",COALESCE(a.arrears_to_date,a.arrears_date)::text AS "toDate",
        a.arrears_month AS "arrearsMonth",a.amount,a.paid_amount AS "paidAmount",
        (a.amount-a.paid_amount)::numeric(12,2) AS balance
        FROM member_arrears a JOIN members m ON m.member_id=a.member_id
        WHERE a.paid_amount<a.amount ORDER BY a.arrears_month,a.arrears_date,m.name`);
      res.json(r.rows);
    } catch(e) { console.error("Arrears list failed:",e.message);res.status(500).json({error:"Could not load outstanding arrears."}); }
  });

  app.post("/api/finance/arrears",requireAdmin,requireDatabase,async(req,res)=>{
    const memberIds=Array.isArray(req.body.memberIds)?[...new Set(req.body.memberIds.map(x=>String(x||"").trim()).filter(Boolean))]:[];
    const month=String(req.body.month||"");
    const fromDate=String(req.body.fromDate||"");
    const toDate=String(req.body.toDate||"");
    const amount=validAmount(req.body.amount);
    if(!memberIds.length||memberIds.length>500||!validMonth(month)||!validDate(fromDate)||!validDate(toDate)||fromDate>toDate||!amount)
      return res.status(400).json({error:"Select members and enter a valid month, From date, To date and amount. The To date must not be earlier than the From date."});
    const client=await pool.connect();
    try {
      await client.query("BEGIN");
      const existing=await client.query("SELECT member_id FROM member_arrears WHERE member_id=ANY($1::text[]) AND arrears_month=$2",[memberIds,month]);
      if(existing.rowCount) { await client.query("ROLLBACK");return res.status(409).json({error:"Arrears already exist for "+existing.rows.map(x=>x.member_id).join(", ")+" in "+month+". Update the existing record instead of duplicating it."}); }
      const valid=await client.query("SELECT member_id FROM members WHERE member_id=ANY($1::text[])",[memberIds]);
      if(valid.rowCount!==memberIds.length) { await client.query("ROLLBACK");return res.status(400).json({error:"One or more selected members could not be found."}); }
      for(const id of memberIds) await client.query("INSERT INTO member_arrears(member_id,arrears_date,arrears_month,amount,arrears_from_date,arrears_to_date) VALUES($1,$2::date,$3,$4,$2::date,$5::date)",[id,fromDate,month,amount,toDate]);
      await client.query("COMMIT");
      res.status(201).json({ok:true,created:memberIds.length,message:"Arrears saved for "+memberIds.length+" member(s)."});
    } catch(e) { await client.query("ROLLBACK").catch(()=>{});console.error("Arrears creation failed:",e.message);res.status(500).json({error:"Could not save arrears."}); }
    finally { client.release(); }
  });

  app.post("/api/finance/arrears/payments",requireAdmin,requireDatabase,async(req,res)=>{
    const items=Array.isArray(req.body.items)?req.body.items:[];
    const date=String(req.body.paidDate||"");
    const method=String(req.body.method||"Cash").trim().slice(0,40);
    const reference=String(req.body.reference||"").trim().slice(0,100);
    if(!items.length||items.length>500||!validDate(date))return res.status(400).json({error:"Select arrears records and enter a valid payment date."});
    const client=await pool.connect();
    try {
      await client.query("BEGIN");
      let updated=0,total=0;
      for(const item of items) {
        const id=Number(item.id),paid=validAmount(item.amountPaid);
        if(!Number.isInteger(id)||id<=0||!paid)throw new Error("Enter a valid amount paid for every selected arrears record.");
        const row=await client.query("UPDATE member_arrears SET paid_amount=paid_amount+$2,updated_at=NOW() WHERE id=$1 AND paid_amount+$2<=amount RETURNING member_id,arrears_month",[id,paid]);
        if(!row.rowCount)throw new Error("A selected amount exceeds the outstanding balance, or the arrears record no longer exists. Refresh and try again.");
        await client.query("INSERT INTO payments(member_id,amount,payment_type,method,reference,description,receipt_paid_at) VALUES($1,$2,'other',$3,$4,$5,$6::date)",
          [row.rows[0].member_id,paid,method,reference,"Arrears payment · "+row.rows[0].arrears_month,date]);
        updated++;total+=paid;
      }
      await client.query("COMMIT");
      res.json({ok:true,updated,total,message:"Arrears payments recorded successfully."});
    } catch(e) { await client.query("ROLLBACK").catch(()=>{});console.error("Arrears payment update failed:",e.message);res.status(400).json({error:e.message||"Could not update arrears payments."}); }
    finally { client.release(); }
  });
}
module.exports={initializeArrears,registerArrearsRoutes};
