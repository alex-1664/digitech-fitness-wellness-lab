(()=>{
const $=id=>document.getElementById(id),money=n=>"KSh "+Number(n||0).toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
const api=async(url,opt={})=>{const r=await fetch(url,{credentials:"same-origin",...opt,headers:{"Content-Type":"application/json",...(opt.headers||{})}});const d=await r.json().catch(()=>({}));if(r.status===401){location.href="/login.html";throw Error("Please log in again.");}if(!r.ok)throw Error(d.error||"Request failed.");return d;};
const safe=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let products=[],uploadedImage="",posCart={};
function toast(s){$("toast").textContent=s;$("toast").style.display="block";setTimeout(()=>$("toast").style.display="none",4000);}
function fillSelect(id){$(id).innerHTML=products.filter(p=>p.active!==false).map(p=>'<option value="'+p.id+'">'+safe(p.name)+' · '+money(p.price)+' · stock '+p.stockQty+'</option>').join("")||'<option value="">Add a product first</option>';}
function render(){renderPos();$("productsBody").innerHTML=products.map(p=>'<tr><td>'+safe(p.name)+'</td><td>'+money(p.price)+'</td><td>'+money(p.costPrice)+'</td><td><b>'+p.stockQty+'</b></td><td>'+safe((p.sizes||[]).join(", "))+'</td><td>'+(p.active?'Available':'Hidden')+'</td><td><button class="secondary small" data-edit="'+p.id+'">Edit</button></td></tr>').join("")||'<tr><td colspan="7">No products added yet.</td></tr>';fillSelect("stockProduct");fillSelect("saleProduct");}

function renderPos(){
 const q=($("posSearch")?.value||"").trim().toLowerCase(),all=$("posStockFilter")?.value==="all";
 const rows=products.filter(p=>(all||Number(p.stockQty)>0)&&(!q||(p.name+" "+(p.description||"")).toLowerCase().includes(q)));
 $("posProducts").innerHTML=rows.length?rows.map(p=>'<button type="button" class="pos-product" data-pos-add="'+p.id+'" '+(Number(p.stockQty)<=0?'disabled':'')+'>'+(p.imageUrl?'<img src="'+safe(p.imageUrl)+'" alt="'+safe(p.name)+'">':'<div class="pos-product-icon">🏋️</div>')+'<span class="pos-product-info"><span class="pos-product-name">'+safe(p.name)+'</span><span class="pos-product-price">'+money(p.price)+'</span><span class="pos-product-stock">'+(Number(p.stockQty)>0?'In stock: '+Number(p.stockQty):'Out of stock')+'</span><span class="pos-product-add">'+(Number(p.stockQty)>0?'+ Add item':'Unavailable')+'</span></span></button>').join(""):'<div class="pos-empty">No products match this search.</div>';
 const entries=Object.entries(posCart).map(([id,qty])=>({p:products.find(p=>p.id===Number(id)),qty})).filter(x=>x.p);
 const count=entries.reduce((n,x)=>n+x.qty,0),total=entries.reduce((n,x)=>n+Number(x.p.price)*x.qty,0);
 $("posCartCount").textContent=count+" item"+(count===1?"":"s");$("posTotal").textContent=money(total);
 $("posCartItems").innerHTML=entries.length?entries.map(({p,qty})=>'<div class="pos-cart-row"><div><div class="pos-cart-name">'+safe(p.name)+'</div><div class="pos-cart-meta">'+money(p.price)+' each · '+money(Number(p.price)*qty)+'</div></div><div><div class="pos-qty"><button type="button" data-pos-minus="'+p.id+'">−</button><b>'+qty+'</b><button type="button" data-pos-plus="'+p.id+'">+</button></div><div class="pos-line-total">'+money(Number(p.price)*qty)+'</div></div></div>').join(""):'<div class="pos-empty">Select products to start an order.</div>';
}
function posEntries(){return Object.entries(posCart).map(([id,quantity])=>({p:products.find(p=>p.id===Number(id)),quantity})).filter(x=>x.p);}
$("posProducts").addEventListener("click",e=>{const b=e.target.closest("[data-pos-add]");if(!b)return;const p=products.find(x=>x.id===Number(b.dataset.posAdd));if(!p)return;const current=posCart[p.id]||0;if(current>=Number(p.stockQty)){toast("No more stock available for "+p.name+".");return;}posCart[p.id]=current+1;renderPos();});
$("posCartItems").addEventListener("click",e=>{const plus=e.target.closest("[data-pos-plus]"),minus=e.target.closest("[data-pos-minus]");if(plus){const id=Number(plus.dataset.posPlus),p=products.find(x=>x.id===id);if(p&&(posCart[id]||0)<Number(p.stockQty))posCart[id]++;else toast("Available stock limit reached.");}if(minus){const id=Number(minus.dataset.posMinus);posCart[id]=(posCart[id]||0)-1;if(posCart[id]<=0)delete posCart[id];}renderPos();});
$("posSearch").addEventListener("input",renderPos);$("posStockFilter").addEventListener("change",renderPos);
$("posClearCart").addEventListener("click",()=>{posCart={};renderPos();});
$("posPrintBill").addEventListener("click",()=>{
 const entries=posEntries();if(!entries.length){toast("Add at least one product before printing.");return;}
 const total=entries.reduce((n,x)=>n+Number(x.p.price)*x.quantity,0),name=$("posCustomerName").value.trim()||"Walk-in customer";
 const rows=entries.map(x=>'<tr><td>'+safe(x.p.name)+'</td><td>'+x.quantity+'</td><td>'+money(x.p.price)+'</td><td>'+money(Number(x.p.price)*x.quantity)+'</td></tr>').join("");
 const w=window.open("","_blank","width=700,height=800");if(!w){toast("Allow pop-ups to print the bill.");return;}
 w.document.write('<!doctype html><html><head><title>DigiTech Shop Bill</title><style>body{font:14px Arial;padding:28px;color:#333}h1{color:#e66d1e;margin-bottom:4px}small{color:#666}table{width:100%;border-collapse:collapse;margin-top:24px}td,th{padding:11px;border-bottom:1px solid #ddd;text-align:left}.total{text-align:right;font-size:20px;font-weight:bold;margin-top:20px}.foot{text-align:center;margin-top:40px;color:#666}</style></head><body><h1>DIGITECH FITNESS & WELLNESS LAB</h1><small>ISHIARA BRANCH · 0701 055 560</small><h2>SHOP BILL</h2><p>Customer: '+safe(name)+'<br>Date: '+new Date().toLocaleString("en-KE")+'</p><table><thead><tr><th>Product</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr></thead><tbody>'+rows+'</tbody></table><div class="total">Total: '+money(total)+'</div><p class="foot">Where Sweat Writes Success — Grind. Grow. Glow.</p><script>window.onload=()=>window.print()<\/script></body></html>');
 w.document.close();
});
$("posCompleteSale").addEventListener("click",async()=>{
 const entries=posEntries();if(!entries.length){toast("Add products to the order first.");return;}
 const btn=$("posCompleteSale");btn.disabled=true;btn.textContent="Recording sale…";
 try{
  const result=await api("/api/shop/sales",{method:"POST",body:JSON.stringify({items:entries.map(x=>({productId:x.p.id,quantity:x.quantity})),customerName:$("posCustomerName").value.trim(),customerPhone:$("posCustomerPhone").value.trim(),paymentMethod:$("posPaymentMethod").value,source:"gym",reference:$("posPaymentReference").value.trim()})});
  toast("Sale #"+result.saleId+" recorded · "+money(result.total)+". Stock updated.");
  posCart={};$("posCustomerName").value="";$("posCustomerPhone").value="";$("posPaymentReference").value="";renderPos();await load();
 }catch(err){toast(err.message);}finally{btn.disabled=false;btn.textContent="✓ Complete sale";}
});

async function load(){products=await api("/api/shop/admin/products");render();}
function showPreview(src){const img=$("imagePreview");if(src){img.src=src;img.style.display="block";}else{img.removeAttribute("src");img.style.display="none";}}
$("imageFile").addEventListener("change",()=>{const file=$("imageFile").files[0];if(!file){uploadedImage="";showPreview("");return;}if(!["image/jpeg","image/png","image/webp","image/gif"].includes(file.type)){toast("Choose a JPG, PNG, WEBP or GIF image.");$("imageFile").value="";return;}if(file.size>3*1024*1024){toast("Image is too large. Maximum size is 3 MB.");$("imageFile").value="";return;}const reader=new FileReader();reader.onload=()=>{uploadedImage=String(reader.result||"");showPreview(uploadedImage);};reader.onerror=()=>toast("Could not read the selected image.");reader.readAsDataURL(file);});
$("productsBody").addEventListener("click",e=>{const b=e.target.closest("[data-edit]");if(!b)return;const p=products.find(x=>x.id===Number(b.dataset.edit));if(!p)return;$("productId").value=p.id;$("name").value=p.name;$("price").value=p.price;$("costPrice").value=p.costPrice;$("sizes").value=(p.sizes||[]).join(", ");$("description").value=p.description||"";$("active").checked=p.active;uploadedImage=p.imageUrl||"";$("imageFile").value="";showPreview(uploadedImage);$("productHeading").textContent="Edit product";window.scrollTo({top:0,behavior:"smooth"});});
$("cancelEdit").addEventListener("click",()=>{$("productForm").reset();$("productId").value="";uploadedImage="";showPreview("");$("active").checked=true;$("productHeading").textContent="Add / update product";});
$("productForm").addEventListener("submit",async e=>{e.preventDefault();try{const id=$("productId").value,payload={name:$("name").value,price:$("price").value,costPrice:$("costPrice").value,sizes:$("sizes").value.split(",").map(x=>x.trim()).filter(Boolean),imageUrl:uploadedImage,description:$("description").value,active:$("active").checked};await api(id?"/api/shop/products/"+id:"/api/shop/products",{method:id?"PUT":"POST",body:JSON.stringify(payload)});$("cancelEdit").click();toast("Product saved with its uploaded image.");await load();}catch(e){toast(e.message);}});
$("stockForm").addEventListener("submit",async e=>{e.preventDefault();try{await api("/api/shop/stock",{method:"POST",body:JSON.stringify({productId:$("stockProduct").value,quantity:$("stockQty").value,unitCost:$("stockCost").value,paymentMethod:$("stockMethod").value,reference:$("stockReference").value})});e.target.reset();toast("Stock purchase recorded. Quantity updated.");await load();}catch(e){toast(e.message);}});
$("saleForm").addEventListener("submit",async e=>{e.preventDefault();try{const result=await api("/api/shop/sales",{method:"POST",body:JSON.stringify({items:[{productId:$("saleProduct").value,quantity:$("saleQty").value,size:$("saleSize").value}],customerName:$("customerName").value,customerPhone:$("customerPhone").value,paymentMethod:$("saleMethod").value,source:$("saleSource").value,reference:$("saleReference").value})});e.target.reset();$("saleQty").value=1;toast("Sale #"+result.saleId+" saved · "+money(result.total));await load();}catch(e){toast(e.message);}});

async function loadOrders(){
 const orders=await api("/api/shop/admin/orders");
 $("ordersBody").innerHTML=orders.length?orders.map(o=>'<tr><td>#'+o.id+'<br><span class="muted">'+new Date(o.createdAt).toLocaleString("en-KE")+'</span></td><td>'+safe(o.customerName)+'<br>'+safe(o.customerPhone)+'</td><td>'+o.items.map(i=>safe(i.name)+' × '+i.quantity).join("<br>")+'</td><td>'+money(o.total)+'</td><td>'+safe(o.fulfilment)+'<br>'+safe(o.address)+'</td><td><b>'+safe(o.status.toUpperCase())+'</b></td><td>'+(o.status==="pending"?'<button class="primary small" data-confirm-order="'+o.id+'">Confirm & reduce stock</button> <button class="secondary small" data-cancel-order="'+o.id+'">Cancel</button>':'—')+'</td></tr>').join(""):'<tr><td colspan="7">No online orders received yet.</td></tr>';
}
$("ordersBody").addEventListener("click",async e=>{
 const confirmBtn=e.target.closest("[data-confirm-order]"),cancelBtn=e.target.closest("[data-cancel-order]");
 if(!confirmBtn&&!cancelBtn)return;
 const id=(confirmBtn||cancelBtn).dataset[confirmBtn?"confirmOrder":"cancelOrder"];
 try{
  if(confirmBtn){
   if(!window.confirm("Confirm this customer order? This records a website sale and reduces shared stock."))return;
   const paymentMethod=window.prompt("Payment method (Cash, M-Pesa or Bank):","Cash");if(!paymentMethod)return;
   const reference=window.prompt("Payment reference (optional):","")||"";
   const result=await api("/api/shop/admin/orders/"+id+"/confirm",{method:"POST",body:JSON.stringify({paymentMethod,reference})});
   toast("Order #"+id+" confirmed. Sale #"+result.saleId+" recorded.");
  }else{
   if(!window.confirm("Cancel order #"+id+"? Stock will remain unchanged."))return;
   await api("/api/shop/admin/orders/"+id+"/cancel",{method:"POST",body:"{}"});toast("Order cancelled.");
  }
  await Promise.all([loadOrders(),load()]);
 }catch(err){toast(err.message);}
});

Promise.all([load(),loadOrders()]).catch(e=>toast(e.message));
})();