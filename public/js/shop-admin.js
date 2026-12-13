(()=>{
const $=id=>document.getElementById(id),money=n=>"KSh "+Number(n||0).toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
const api=async(url,opt={})=>{const r=await fetch(url,{credentials:"same-origin",...opt,headers:{"Content-Type":"application/json",...(opt.headers||{})}});const d=await r.json().catch(()=>({}));if(r.status===401){location.href="/login.html";throw Error("Please log in again.");}if(!r.ok)throw Error(d.error||"Request failed.");return d;};
const safe=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let products=[],uploadedImage="";
function toast(s){$("toast").textContent=s;$("toast").style.display="block";setTimeout(()=>$("toast").style.display="none",4000);}
function fillSelect(id){$(id).innerHTML=products.filter(p=>p.active!==false).map(p=>'<option value="'+p.id+'">'+safe(p.name)+' · '+money(p.price)+' · stock '+p.stockQty+'</option>').join("")||'<option value="">Add a product first</option>';}
function render(){$("productsBody").innerHTML=products.map(p=>'<tr><td>'+safe(p.name)+'</td><td>'+money(p.price)+'</td><td>'+money(p.costPrice)+'</td><td><b>'+p.stockQty+'</b></td><td>'+safe((p.sizes||[]).join(", "))+'</td><td>'+(p.active?'Available':'Hidden')+'</td><td><button class="secondary small" data-edit="'+p.id+'">Edit</button></td></tr>').join("")||'<tr><td colspan="7">No products added yet.</td></tr>';fillSelect("stockProduct");fillSelect("saleProduct");}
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