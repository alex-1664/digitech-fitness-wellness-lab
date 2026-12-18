"use strict";

function monthBounds(value) {
  const fallback = new Intl.DateTimeFormat("en-CA", {timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit"}).format(new Date());
  const month = /^\d{4}-\d{2}$/.test(String(value || "")) ? String(value) : fallback;
  const [year, mon] = month.split("-").map(Number);
  if (mon < 1 || mon > 12) throw new Error("Choose a valid month.");
  return {month, start:year+"-"+String(mon).padStart(2,"0")+"-01", end:new Date(Date.UTC(year,mon,1)).toISOString().slice(0,10)};
}
function validAmount(value) { const n=Number(value); return Number.isFinite(n)&&n>0&&n<=100000000?n:null; }
function safeText(value,max=160) { return String(value||"").trim().slice(0,max); }
function validProductImage(value) { const image=String(value||""); return image.length<=4200000 && (!image || /^https:\/\//i.test(image) || /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(image)); }

async function initializeFinanceShop(pool) {
  await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS plan_at_payment TEXT");
  await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS subscription_month TEXT");
  await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS registration_month TEXT");
  await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS period_start_date DATE");
  await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS period_end_date DATE");
  await pool.query("UPDATE payments SET period_start_date=(subscription_month||'-01')::date,period_end_date=((subscription_month||'-01')::date+INTERVAL '1 month - 1 day')::date WHERE payment_type='membership' AND subscription_month IS NOT NULL AND period_start_date IS NULL AND period_end_date IS NULL");
  await pool.query("ALTER TABLE mpesa_transactions ADD COLUMN IF NOT EXISTS subscription_month TEXT");
  await pool.query("UPDATE payments p SET registration_month=TO_CHAR(m.membership_start_date,'YYYY-MM') FROM members m WHERE p.member_id=m.member_id AND p.payment_type='registration' AND p.registration_month IS NULL");
  await pool.query("UPDATE payments p SET plan_at_payment=m.plan FROM members m WHERE p.member_id=m.member_id AND p.payment_type='membership' AND p.plan_at_payment IS NULL");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gym_expenses (
      id BIGSERIAL PRIMARY KEY, category TEXT NOT NULL, description TEXT NOT NULL,
      amount NUMERIC(12,2) NOT NULL CHECK(amount>0), payment_method TEXT NOT NULL DEFAULT 'Cash',
      reference TEXT NOT NULL DEFAULT '', expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_products (
      id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '', price NUMERIC(12,2) NOT NULL CHECK(price>=0),
      cost_price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK(cost_price>=0),
      stock_qty INTEGER NOT NULL DEFAULT 0 CHECK(stock_qty>=0), sizes JSONB NOT NULL DEFAULT '[]'::jsonb,
      active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_sales (
      id BIGSERIAL PRIMARY KEY, customer_name TEXT NOT NULL DEFAULT '', customer_phone TEXT NOT NULL DEFAULT '',
      total_amount NUMERIC(12,2) NOT NULL CHECK(total_amount>=0), total_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'Cash', reference TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'gym' CHECK(source IN ('gym','website')), sold_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_sale_items (
      id BIGSERIAL PRIMARY KEY, sale_id BIGINT NOT NULL REFERENCES shop_sales(id) ON DELETE CASCADE,
      product_id BIGINT NOT NULL REFERENCES shop_products(id) ON DELETE RESTRICT,
      product_name TEXT NOT NULL, size TEXT NOT NULL DEFAULT '', quantity INTEGER NOT NULL CHECK(quantity>0),
      unit_price NUMERIC(12,2) NOT NULL, unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_stock_movements (
      id BIGSERIAL PRIMARY KEY, product_id BIGINT NOT NULL REFERENCES shop_products(id) ON DELETE RESTRICT,
      movement_type TEXT NOT NULL CHECK(movement_type IN ('purchase','sale','adjustment')),
      quantity INTEGER NOT NULL CHECK(quantity>0), unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
      total_cost NUMERIC(12,2) NOT NULL DEFAULT 0, reference TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'Cash', moved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query("CREATE INDEX IF NOT EXISTS gym_expenses_date_idx ON gym_expenses(expense_date)");
  await pool.query("CREATE INDEX IF NOT EXISTS shop_sales_date_idx ON shop_sales(sold_at)");
  await pool.query("CREATE INDEX IF NOT EXISTS shop_stock_product_idx ON shop_stock_movements(product_id,moved_at)");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_orders (
      id BIGSERIAL PRIMARY KEY, customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL,
      fulfilment TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
      total_amount NUMERIC(12,2) NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending','confirmed','cancelled')),
      sale_id BIGINT UNIQUE REFERENCES shop_sales(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_order_items (
      id BIGSERIAL PRIMARY KEY, order_id BIGINT NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
      product_id BIGINT NOT NULL REFERENCES shop_products(id) ON DELETE RESTRICT,
      product_name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0),
      unit_price NUMERIC(12,2) NOT NULL
    )`);
  await pool.query("CREATE INDEX IF NOT EXISTS shop_orders_status_created_idx ON shop_orders(status,created_at DESC)");


  await pool.query("ALTER TABLE gym_expenses ADD COLUMN IF NOT EXISTS stock_movement_id BIGINT UNIQUE REFERENCES shop_stock_movements(id)");
  await pool.query("INSERT INTO gym_expenses(category,description,amount,payment_method,reference,expense_date,stock_movement_id) SELECT 'Stock purchases','Stock purchase: '||p.name||' ('||m.quantity||' units)',m.total_cost,m.payment_method,m.reference,(m.moved_at AT TIME ZONE 'Africa/Nairobi')::date,m.id FROM shop_stock_movements m JOIN shop_products p ON p.id=m.product_id WHERE m.movement_type='purchase' AND NOT EXISTS (SELECT 1 FROM gym_expenses e WHERE e.stock_movement_id=m.id)");

}

function registerFinanceShopRoutes(app,pool,requireAdmin,requireDatabase) {
  app.get("/api/finance/report",requireAdmin,requireDatabase,async(req,res)=>{
    let range; try{range=monthBounds(req.query.month);}catch(e){return res.status(400).json({error:e.message});}
    try{
      // Dates below come only from monthBounds(), which validates YYYY-MM.
      // Using typed SQL date literals avoids PostgreSQL's ambiguous prepared-parameter
      // inference in the report's date-series query.
      const startDate = `'${range.start}'::date`;
      const endDate = `'${range.end}'::date`;
      const reportMonth = `'${range.month}'::text`;
      const [income,attendance,expenses,expenseEntries,registrationEntries,shop,stock]=await Promise.all([
        pool.query(`SELECT payment_type AS "paymentType",COALESCE(plan_at_payment,'Unknown') AS plan,COUNT(*)::int AS transactions,COALESCE(SUM(amount),0)::numeric(12,2) AS total
          FROM payments WHERE ((payment_type='membership' AND plan_at_payment='Monthly' AND COALESCE(subscription_month,TO_CHAR(paid_at AT TIME ZONE 'Africa/Nairobi','YYYY-MM'))=${reportMonth})
          OR (payment_type='registration' AND COALESCE(registration_month,TO_CHAR(paid_at AT TIME ZONE 'Africa/Nairobi','YYYY-MM'))=${reportMonth})
          OR (payment_type<>'registration' AND (payment_type<>'membership' OR plan_at_payment<>'Monthly')
          AND (paid_at AT TIME ZONE 'Africa/Nairobi')::date >= ${startDate} AND (paid_at AT TIME ZONE 'Africa/Nairobi')::date < ${endDate}))
          GROUP BY payment_type,plan_at_payment ORDER BY payment_type,plan_at_payment`),
        pool.query(`
          SELECT d.calendar_date::date::text AS date,COALESCE(a.people,0)::int AS attendance,
            COALESCE(p.daily_income,0)::numeric(12,2) AS "dailyIncome",COALESCE(p.payers,0)::int AS "dailyPayers"
          FROM generate_series(${startDate}::timestamp,(${endDate}::timestamp-INTERVAL '1 day'),INTERVAL '1 day') AS d(calendar_date)
          LEFT JOIN (SELECT (check_in AT TIME ZONE 'Africa/Nairobi')::date AS attendance_date,COUNT(*)::int people FROM attendance
            WHERE (check_in AT TIME ZONE 'Africa/Nairobi')::date >= ${startDate} AND (check_in AT TIME ZONE 'Africa/Nairobi')::date < ${endDate} GROUP BY 1) a ON a.attendance_date=d.calendar_date::date
          LEFT JOIN (SELECT (check_in AT TIME ZONE 'Africa/Nairobi')::date AS payment_date,SUM(daily_revenue_amount) daily_income,COUNT(*) FILTER (WHERE daily_revenue_amount>0)::int payers FROM attendance
            WHERE plan_at_checkin='Daily' AND daily_revenue_amount>0
            AND (check_in AT TIME ZONE 'Africa/Nairobi')::date >= ${startDate} AND (check_in AT TIME ZONE 'Africa/Nairobi')::date < ${endDate} GROUP BY 1) p ON p.payment_date=d.calendar_date::date
          ORDER BY d.calendar_date
        `),
        pool.query(`SELECT category,COUNT(*)::int AS entries,SUM(amount)::numeric(12,2) AS total FROM gym_expenses WHERE expense_date >= ${startDate} AND expense_date < ${endDate} GROUP BY category ORDER BY category`),
        pool.query(`SELECT id,category,description,amount,payment_method AS "paymentMethod",reference,expense_date AS "expenseDate" FROM gym_expenses WHERE expense_date >= ${startDate} AND expense_date < ${endDate} ORDER BY expense_date DESC,id DESC`),
        pool.query(`SELECT p.id,p.member_id AS "memberId",m.name AS "memberName",p.amount,p.method,p.reference,(p.paid_at AT TIME ZONE 'Africa/Nairobi')::date::text AS date,COALESCE(p.registration_month,TO_CHAR(m.membership_start_date,'YYYY-MM')) AS "registrationMonth"
          FROM payments p JOIN members m ON m.member_id=p.member_id WHERE p.payment_type='registration'
          AND COALESCE(p.registration_month,TO_CHAR(m.membership_start_date,'YYYY-MM'))=${reportMonth} ORDER BY p.paid_at DESC,p.id DESC`),
        pool.query(`SELECT COUNT(*)::int AS sales,COALESCE(SUM(total_amount),0)::numeric(12,2) AS revenue,COALESCE(SUM(total_cost),0)::numeric(12,2) AS cost FROM shop_sales
          WHERE (sold_at AT TIME ZONE 'Africa/Nairobi')::date >= ${startDate} AND (sold_at AT TIME ZONE 'Africa/Nairobi')::date < ${endDate}`),
        pool.query(`SELECT COALESCE(SUM(total_cost),0)::numeric(12,2) AS total FROM shop_stock_movements WHERE movement_type='purchase'
          AND (moved_at AT TIME ZONE 'Africa/Nairobi')::date >= ${startDate} AND (moved_at AT TIME ZONE 'Africa/Nairobi')::date < ${endDate}`)
      ]);
      const sum=rows=>rows.reduce((n,r)=>n+Number(r.total||0),0);
      const daily=attendance.rows.reduce((total,row)=>total+Number(row.dailyIncome||0),0);
      const weekly=sum(income.rows.filter(r=>r.paymentType==="membership"&&r.plan==="Weekly"));
      const monthly=sum(income.rows.filter(r=>r.paymentType==="membership"&&r.plan==="Monthly"));
      const registration=sum(income.rows.filter(r=>r.paymentType==="registration"));
      const other=sum(income.rows.filter(r=>r.paymentType==="other"));
      const shopRevenue=Number(shop.rows[0].revenue||0),shopCost=Number(shop.rows[0].cost||0);
      const expenseTotal=sum(expenses.rows),stockPurchases=Number(stock.rows[0].total||0);
      const memberRevenue=daily+weekly+monthly+registration+other,revenue=memberRevenue+shopRevenue;
      res.json({month:range.month,income:{daily,weekly,monthly,registration,other,shop:shopRevenue,total:revenue},
        attendance:attendance.rows,expenses:expenses.rows,expenseEntries:expenseEntries.rows,registrationEntries:registrationEntries.rows,expenseTotal,
        shop:{sales:Number(shop.rows[0].sales),revenue:shopRevenue,cost:shopCost,profit:shopRevenue-shopCost},
        stockPurchases,profit:revenue-expenseTotal,cashflow:revenue-expenseTotal});
    }catch(e){console.error("Finance report failed:",e.message);res.status(500).json({error:"Could not generate the financial report."});}
  });

  app.post("/api/finance/expenses",requireAdmin,requireDatabase,async(req,res)=>{
    const category=safeText(req.body.category,80),description=safeText(req.body.description,220);
    const amount=validAmount(req.body.amount),method=safeText(req.body.paymentMethod||"Cash",40),date=String(req.body.expenseDate||"");
    if(!category||!description||!amount||! /^\d{4}-\d{2}-\d{2}$/.test(date))return res.status(400).json({error:"Enter category, description, valid amount and expense date."});
    try{const saved=await pool.query("INSERT INTO gym_expenses(category,description,amount,payment_method,reference,expense_date) VALUES($1,$2,$3,$4,$5,$6::date) RETURNING id,category,description,amount,payment_method AS \"paymentMethod\",reference,expense_date AS \"expenseDate\"",
      [category,description,amount,method,safeText(req.body.reference,100),date]);res.status(201).json({message:"Expense saved.",expense:saved.rows[0]});}
    catch(e){console.error("Expense save failed:",e.message);res.status(500).json({error:"Could not save expense."});}
  });

  app.get("/api/shop/products",requireDatabase,async(req,res)=>{
    try{const r=await pool.query("SELECT id,name,description,image_url AS \"imageUrl\",price,stock_qty AS \"stockQty\",sizes FROM shop_products WHERE active=TRUE ORDER BY created_at DESC");res.json(r.rows);}
    catch(e){console.error("Public shop products failed:",e.message);res.status(500).json({error:"Could not load shop products."});}
  });

  app.post("/api/shop/orders",requireDatabase,async(req,res)=>{
    const items=Array.isArray(req.body.items)?req.body.items:[];
    const name=safeText(req.body.customerName,100),phone=safeText(req.body.customerPhone,25);
    if(!name||!phone||!items.length||items.length>30)return res.status(400).json({error:"Enter your name, phone number and at least one product."});
    const c=await pool.connect();
    try{
      await c.query("BEGIN");let total=0;const chosen=[];
      for(const item of items){
        const id=Number(item.productId),quantity=Number(item.quantity);
        if(!Number.isInteger(id)||id<1||!Number.isInteger(quantity)||quantity<1||quantity>100)throw new Error("Check the product quantities.");
        const p=await c.query("SELECT id,name,price,stock_qty FROM shop_products WHERE id=$1 AND active=TRUE FOR UPDATE",[id]);
        if(!p.rowCount||Number(p.rows[0].stock_qty)<quantity)throw new Error("A product is unavailable or the requested quantity exceeds current stock.");
        chosen.push({id,name:p.rows[0].name,price:Number(p.rows[0].price),quantity});total+=Number(p.rows[0].price)*quantity;
      }
      const o=await c.query("INSERT INTO shop_orders(customer_name,customer_phone,fulfilment,address,total_amount) VALUES($1,$2,$3,$4,$5) RETURNING id",
        [name,phone,safeText(req.body.fulfilment,80),safeText(req.body.address,300),total]);
      for(const x of chosen)await c.query("INSERT INTO shop_order_items(order_id,product_id,product_name,quantity,unit_price) VALUES($1,$2,$3,$4,$5)",[o.rows[0].id,x.id,x.name,x.quantity,x.price]);
      await c.query("COMMIT");res.status(201).json({message:"Order received. DigiTech will confirm availability and payment.",orderId:o.rows[0].id,total});
    }catch(e){await c.query("ROLLBACK").catch(()=>{});res.status(400).json({error:e.message||"Could not submit order."});}finally{c.release();}
  });
  app.get("/api/shop/admin/orders",requireAdmin,requireDatabase,async(req,res)=>{
    try{
      const r=await pool.query(`SELECT o.id,o.customer_name AS "customerName",o.customer_phone AS "customerPhone",
        o.fulfilment,o.address,o.total_amount AS total,o.status,o.created_at AS "createdAt",
        COALESCE(json_agg(json_build_object('productId',i.product_id,'name',i.product_name,'quantity',i.quantity,'price',i.unit_price))
          FILTER(WHERE i.id IS NOT NULL),'[]'::json) AS items
        FROM shop_orders o LEFT JOIN shop_order_items i ON i.order_id=o.id
        GROUP BY o.id ORDER BY o.created_at DESC LIMIT 100`);
      res.json(r.rows);
    }catch(e){console.error("Shop orders list failed:",e.message);res.status(500).json({error:"Could not load online orders."});}
  });
  app.post("/api/shop/admin/orders/:id/confirm",requireAdmin,requireDatabase,async(req,res)=>{
    const id=Number(req.params.id),method=safeText(req.body.paymentMethod||"Cash",40),reference=safeText(req.body.reference,100);
    if(!Number.isInteger(id)||id<1)return res.status(400).json({error:"Invalid order."});
    const c=await pool.connect();
    try{
      await c.query("BEGIN");
      const order=await c.query("SELECT * FROM shop_orders WHERE id=$1 FOR UPDATE",[id]);
      if(!order.rowCount)throw new Error("Order not found.");
      if(order.rows[0].status!=="pending")throw new Error("This order has already been processed.");
      const lines=await c.query("SELECT * FROM shop_order_items WHERE order_id=$1 ORDER BY id",[id]);
      let total=0,cost=0;const chosen=[];
      for(const line of lines.rows){
        const p=await c.query("SELECT * FROM shop_products WHERE id=$1 AND active=TRUE FOR UPDATE",[line.product_id]);
        if(!p.rowCount||Number(p.rows[0].stock_qty)<Number(line.quantity))throw new Error("Insufficient stock for "+line.product_name+". Update stock before confirming.");
        const price=Number(line.unit_price),unitCost=Number(p.rows[0].cost_price),qty=Number(line.quantity);
        total+=price*qty;cost+=unitCost*qty;chosen.push({p:p.rows[0],qty,price,unitCost});
      }
      const sale=await c.query("INSERT INTO shop_sales(customer_name,customer_phone,total_amount,total_cost,payment_method,reference,source) VALUES($1,$2,$3,$4,$5,$6,'website') RETURNING id",
        [order.rows[0].customer_name,order.rows[0].customer_phone,total,cost,method,reference||("Online order #"+id)]);
      for(const x of chosen){
        await c.query("INSERT INTO shop_sale_items(sale_id,product_id,product_name,size,quantity,unit_price,unit_cost) VALUES($1,$2,$3,'',$4,$5,$6)",
          [sale.rows[0].id,x.p.id,x.p.name,x.qty,x.price,x.unitCost]);
        await c.query("UPDATE shop_products SET stock_qty=stock_qty-$2,updated_at=NOW() WHERE id=$1",[x.p.id,x.qty]);
        await c.query("INSERT INTO shop_stock_movements(product_id,movement_type,quantity,unit_cost,total_cost,reference,payment_method) VALUES($1,'sale',$2,$3,$4,$5,$6)",
          [x.p.id,x.qty,x.unitCost,x.unitCost*x.qty,"Online order #"+id,method]);
      }
      await c.query("UPDATE shop_orders SET status='confirmed',sale_id=$2,updated_at=NOW() WHERE id=$1",[id,sale.rows[0].id]);
      await c.query("COMMIT");res.json({message:"Order confirmed, sale recorded and shared stock reduced.",saleId:sale.rows[0].id,total});
    }catch(e){await c.query("ROLLBACK").catch(()=>{});res.status(400).json({error:e.message||"Could not confirm order."});}finally{c.release();}
  });
  app.post("/api/shop/admin/orders/:id/cancel",requireAdmin,requireDatabase,async(req,res)=>{
    const id=Number(req.params.id);
    try{const r=await pool.query("UPDATE shop_orders SET status='cancelled',updated_at=NOW() WHERE id=$1 AND status='pending' RETURNING id",[id]);
      if(!r.rowCount)return res.status(404).json({error:"Pending order not found."});res.json({message:"Order cancelled. Stock was not changed."});}
    catch(e){console.error("Order cancellation failed:",e.message);res.status(500).json({error:"Could not cancel order."});}
  });
  app.get("/api/shop/admin/products",requireAdmin,requireDatabase,async(req,res)=>{
    try{const r=await pool.query("SELECT id,name,description,image_url AS \"imageUrl\",price,cost_price AS \"costPrice\",stock_qty AS \"stockQty\",sizes,active FROM shop_products ORDER BY created_at DESC");res.json(r.rows);}
    catch(e){console.error("Admin products failed:",e.message);res.status(500).json({error:"Could not load products."});}
  });
  app.post("/api/shop/products",requireAdmin,requireDatabase,async(req,res)=>{
    const name=safeText(req.body.name,100),description=safeText(req.body.description,500),price=Number(req.body.price),cost=Number(req.body.costPrice||0),image=safeText(req.body.imageUrl,4200000);
    const sizes=Array.isArray(req.body.sizes)?req.body.sizes.map(x=>safeText(x,12)).filter(Boolean).slice(0,12):[];
    if(!name||!Number.isFinite(price)||price<0||!Number.isFinite(cost)||cost<0||!validProductImage(image))return res.status(400).json({error:"Enter a name, valid prices and a supported image upload or HTTPS image URL."});
    try{const r=await pool.query("INSERT INTO shop_products(name,description,image_url,price,cost_price,sizes) VALUES($1,$2,$3,$4,$5,$6::jsonb) RETURNING id,name,price,cost_price AS \"costPrice\",stock_qty AS \"stockQty\",sizes,active",
      [name,description,image,price,cost,JSON.stringify(sizes)]);res.status(201).json({message:"Product added.",product:r.rows[0]});}
    catch(e){console.error("Product create failed:",e.message);res.status(500).json({error:"Could not add product."});}
  });
  app.put("/api/shop/products/:id",requireAdmin,requireDatabase,async(req,res)=>{
    const id=Number(req.params.id),name=safeText(req.body.name,100),description=safeText(req.body.description,500),price=Number(req.body.price),cost=Number(req.body.costPrice||0),image=safeText(req.body.imageUrl,4200000);
    const sizes=Array.isArray(req.body.sizes)?req.body.sizes.map(x=>safeText(x,12)).filter(Boolean).slice(0,12):[];
    if(!Number.isInteger(id)||id<1||!name||!Number.isFinite(price)||price<0||!Number.isFinite(cost)||cost<0||!validProductImage(image))return res.status(400).json({error:"Enter valid product details and a supported image upload or HTTPS image URL."});
    try{const r=await pool.query("UPDATE shop_products SET name=$2,description=$3,image_url=$4,price=$5,cost_price=$6,sizes=$7::jsonb,active=$8,updated_at=NOW() WHERE id=$1 RETURNING id,name,price,cost_price AS \"costPrice\",stock_qty AS \"stockQty\",sizes,active",
      [id,name,description,image,price,cost,JSON.stringify(sizes),req.body.active!==false]);if(!r.rowCount)return res.status(404).json({error:"Product not found."});res.json({message:"Product updated.",product:r.rows[0]});}
    catch(e){console.error("Product update failed:",e.message);res.status(500).json({error:"Could not update product."});}
  });
  app.post("/api/shop/stock",requireAdmin,requireDatabase,async(req,res)=>{
    const id=Number(req.body.productId),quantity=Number(req.body.quantity),unitCost=Number(req.body.unitCost);
    if(!Number.isInteger(id)||id<1||!Number.isInteger(quantity)||quantity<1||quantity>100000||!Number.isFinite(unitCost)||unitCost<0)return res.status(400).json({error:"Enter product, whole-number quantity and valid unit cost."});
    const c=await pool.connect();try{await c.query("BEGIN");const p=await c.query("SELECT id FROM shop_products WHERE id=$1 FOR UPDATE",[id]);
      if(!p.rowCount){await c.query("ROLLBACK");return res.status(404).json({error:"Product not found."});}
      await c.query("UPDATE shop_products SET stock_qty=stock_qty+$2,cost_price=$3,updated_at=NOW() WHERE id=$1",[id,quantity,unitCost]);
      const movement=await c.query("INSERT INTO shop_stock_movements(product_id,movement_type,quantity,unit_cost,total_cost,reference,payment_method) VALUES($1,'purchase',$2,$3,$4,$5,$6) RETURNING id",
        [id,quantity,unitCost,quantity*unitCost,safeText(req.body.reference,100),safeText(req.body.paymentMethod||"Cash",40)]);
      const productName=(await c.query("SELECT name FROM shop_products WHERE id=$1",[id])).rows[0].name;
      await c.query("INSERT INTO gym_expenses(category,description,amount,payment_method,reference,expense_date,stock_movement_id) VALUES('Stock purchases',$1,$2,$3,$4,(NOW() AT TIME ZONE 'Africa/Nairobi')::date,$5)",
        ["Stock purchase: "+productName+" ("+quantity+" units)",quantity*unitCost,safeText(req.body.paymentMethod||"Cash",40),safeText(req.body.reference,100),movement.rows[0].id]);
      await c.query("COMMIT");res.status(201).json({message:"Stock purchase recorded and stock updated."});
    }catch(e){await c.query("ROLLBACK").catch(()=>{});console.error("Stock purchase failed:",e.message);res.status(500).json({error:"Could not record stock purchase."});}finally{c.release();}
  });
  app.post("/api/shop/sales",requireAdmin,requireDatabase,async(req,res)=>{
    const items=Array.isArray(req.body.items)?req.body.items:[];if(!items.length||items.length>30)return res.status(400).json({error:"Add at least one product to the sale."});
    const c=await pool.connect();try{await c.query("BEGIN");let total=0,cost=0;const chosen=[];
      for(const item of items){const id=Number(item.productId),quantity=Number(item.quantity),size=safeText(item.size,12);
        if(!Number.isInteger(id)||id<1||!Number.isInteger(quantity)||quantity<1||quantity>1000)throw new Error("Check product quantities.");
        const p=await c.query("SELECT * FROM shop_products WHERE id=$1 AND active=TRUE FOR UPDATE",[id]);
        if(!p.rowCount)throw new Error("A selected product is unavailable.");const product=p.rows[0];
        if(Number(product.stock_qty)<quantity)throw new Error("Not enough stock for "+product.name+".");
        const unitPrice=Number(product.price),unitCost=Number(product.cost_price);total+=unitPrice*quantity;cost+=unitCost*quantity;
        chosen.push({id,name:product.name,size,quantity,unitPrice,unitCost});
      }
      const sale=await c.query("INSERT INTO shop_sales(customer_name,customer_phone,total_amount,total_cost,payment_method,reference,source) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        [safeText(req.body.customerName,120),safeText(req.body.customerPhone,30),total,cost,safeText(req.body.paymentMethod||"Cash",40),safeText(req.body.reference,100),req.body.source==="website"?"website":"gym"]);
      for(const item of chosen){await c.query("INSERT INTO shop_sale_items(sale_id,product_id,product_name,size,quantity,unit_price,unit_cost) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [sale.rows[0].id,item.id,item.name,item.size,item.quantity,item.unitPrice,item.unitCost]);
        await c.query("UPDATE shop_products SET stock_qty=stock_qty-$2,updated_at=NOW() WHERE id=$1",[item.id,item.quantity]);
        await c.query("INSERT INTO shop_stock_movements(product_id,movement_type,quantity,unit_cost,total_cost,reference,payment_method) VALUES($1,'sale',$2,$3,$4,$5,$6)",
          [item.id,item.quantity,item.unitCost,item.unitCost*item.quantity,"Sale #"+sale.rows[0].id,safeText(req.body.paymentMethod||"Cash",40)]);
      }
      await c.query("COMMIT");res.status(201).json({message:"Sale recorded and stock reduced.",saleId:sale.rows[0].id,total});
    }catch(e){await c.query("ROLLBACK").catch(()=>{});console.error("Shop sale failed:",e.message);res.status(400).json({error:e.message||"Could not record sale."});}finally{c.release();}
  });
  app.get("/api/shop/sales",requireAdmin,requireDatabase,async(req,res)=>{
    try{const range=monthBounds(req.query.month);const r=await pool.query("SELECT id,customer_name AS \"customerName\",customer_phone AS \"customerPhone\",total_amount AS total,payment_method AS \"paymentMethod\",source,sold_at AS \"soldAt\" FROM shop_sales WHERE (sold_at AT TIME ZONE 'Africa/Nairobi')::date >= $1::date AND (sold_at AT TIME ZONE 'Africa/Nairobi')::date < $2::date ORDER BY sold_at DESC LIMIT 300",[range.start,range.end]);res.json(r.rows);}
    catch(e){console.error("Shop sales list failed:",e.message);res.status(500).json({error:"Could not load shop sales."});}
  });
}
module.exports={initializeFinanceShop,registerFinanceShopRoutes};
