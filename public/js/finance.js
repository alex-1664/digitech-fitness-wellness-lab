(()=>{
const $=id=>document.getElementById(id),money=n=>"KSh "+Number(n||0).toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
const localDate=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const api=async(url,options={})=>{const r=await fetch(url,{credentials:"same-origin",...options,headers:{"Content-Type":"application/json",...(options.headers||{})}});const d=await r.json().catch(()=>({}));if(r.status===401){location.href="/login.html";throw Error("Please log in again.");}if(!r.ok)throw Error(d.error||"Request failed.");return d;};
const safe=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let report=null;
function toast(s){$("toast").textContent=s;$("toast").style.display="block";setTimeout(()=>$("toast").style.display="none",4000);}
function render(r){report=r;const v=r.income;["daily","weekly","monthly","registration","shop","expenses","shopCost","profit"].forEach(id=>$(id).textContent=money(({daily:v.daily,weekly:v.weekly,monthly:v.monthly,registration:v.registration,shop:v.shop,expenses:r.expenseTotal,shopCost:r.shop.cost,profit:r.profit})[id]));
$("dailyBody").innerHTML=r.attendance.map(x=>'<tr><td>'+safe(x.date)+'</td><td>'+x.attendance+'</td><td>'+x.dailyPayers+'</td><td>'+money(x.dailyIncome)+'</td></tr>').join("")||'<tr><td colspan="4">No attendance recorded this month.</td></tr>';
$("registrationBody").innerHTML=r.registrationEntries.map(x=>'<tr><td>'+safe(x.registrationMonth||r.month)+'</td><td>'+safe(String(x.date).slice(0,10))+'</td><td>'+safe(x.memberName)+'</td><td>'+safe(x.memberId)+'</td><td>'+safe(x.method)+'</td><td>'+safe(x.reference)+'</td><td>'+money(x.amount)+'</td></tr>').join("")||'<tr><td colspan="7">No registration fees allocated to this month.</td></tr>';
$("expenseBody").innerHTML=r.expenseEntries.map(x=>'<tr><td>'+safe(String(x.expenseDate).slice(0,10))+'</td><td>'+safe(x.category)+'</td><td>'+safe(x.description)+'</td><td>'+safe(x.paymentMethod)+'</td><td>'+money(x.amount)+'</td></tr>').join("")||'<tr><td colspan="5">No expenses recorded.</td></tr>';
const rows=[["Daily attendance revenue",v.daily],["Weekly membership",v.weekly],["Monthly membership",v.monthly],["Registration fees",v.registration],["Other payments",v.other],["Gym shop sales",v.shop],["Total revenue",v.total],["Operating expenses",-r.expenseTotal],["Shop cost of goods sold (information only)",r.shop.cost],["Operating profit",r.profit],["Stock purchases (cash outflow)",r.stockPurchases],["Net cash movement",r.cashflow]];
$("incomeBody").innerHTML=rows.map(x=>'<tr><td>'+safe(x[0])+'</td><td>'+money(x[1])+'</td></tr>').join("");
}
let arrearsMembers=[];
async function loadArrearsMembers(){
 const members=await api("/api/finance/arrears/members");arrearsMembers=members;
 renderArrearsMembers();
}
function renderArrearsMembers(){
 const q=$("arrearsMemberSearch").value.trim().toLowerCase();
 const filtered=arrearsMembers.filter(m=>(m.name+" "+m.memberId).toLowerCase().includes(q));
 $("arrearsMemberList").innerHTML=filtered.map(m=>'<label class="arrears-member-option"><input type="checkbox" class="arrears-member-check" value="'+safe(m.memberId)+'"><span>'+safe(m.name)+' · '+safe(m.memberId)+'</span></label>').join("")||'<span class="muted">No matching members.</span>';
}
async function loadOutstandingArrears(){
 const rows=await api("/api/finance/arrears");
 $("arrearsPaidBody").innerHTML=rows.map(x=>'<tr><td><input class="arrears-paid-check" type="checkbox" value="'+x.id+'"></td><td>'+safe(x.memberName)+'<br><small>'+safe(x.memberId)+'</small></td><td>'+safe(x.arrearsMonth)+'</td><td>'+safe(x.arrearsDate)+'</td><td>'+money(x.amount)+'</td><td>'+money(x.paidAmount)+'</td><td>'+money(x.balance)+'</td><td><input class="arrears-amount-input" type="number" min="0.01" max="'+Number(x.balance)+'" step="0.01" value="'+Number(x.balance).toFixed(2)+'" data-arrears-id="'+x.id+'"></td></tr>').join("")||'<tr><td colspan="8">No outstanding arrears. All balances are clear.</td></tr>';
}
$("craftArrearsBtn").addEventListener("click",async()=>{$("craftArrearsSection").hidden=false;$("arrearsPaidSection").hidden=true;try{await loadArrearsMembers();}catch(e){toast(e.message);}});
$("arrearsPaidBtn").addEventListener("click",async()=>{$("craftArrearsSection").hidden=true;$("arrearsPaidSection").hidden=false;try{await loadOutstandingArrears();}catch(e){toast(e.message);}});
$("arrearsMemberSearch").addEventListener("input",renderArrearsMembers);
$("arrearsFromDate").value=localDate();$("arrearsToDate").value=localDate();$("arrearsPaidDate").value=localDate();$("arrearsMonth").value=localDate().slice(0,7);
$("craftArrearsForm").addEventListener("submit",async e=>{e.preventDefault();const memberIds=[...document.querySelectorAll(".arrears-member-check:checked")].map(x=>x.value);if(!memberIds.length){toast("Select at least one member.");return;}try{const r=await api("/api/finance/arrears",{method:"POST",body:JSON.stringify({memberIds,fromDate:$("arrearsFromDate").value,toDate:$("arrearsToDate").value,month:$("arrearsMonth").value,amount:$("arrearsAmount").value})});toast("Successfully submitted! "+r.message);e.target.reset();document.querySelectorAll(".arrears-member-check").forEach(x=>x.checked=false);$("arrearsFromDate").value=localDate();$("arrearsToDate").value=localDate();$("arrearsMonth").value=localDate().slice(0,7);await loadOutstandingArrears();}catch(err){toast(err.message);}});
$("submitArrearsPaid").addEventListener("click",async()=>{const selected=[...document.querySelectorAll(".arrears-paid-check:checked")];if(!selected.length){toast("Select at least one arrears record.");return;}const items=selected.map(c=>({id:Number(c.value),amountPaid:document.querySelector('[data-arrears-id="'+c.value+'"]').value}));try{const r=await api("/api/finance/arrears/payments",{method:"POST",body:JSON.stringify({items,paidDate:$("arrearsPaidDate").value,method:$("arrearsPaidMethod").value,reference:$("arrearsPaidReference").value})});toast("Successfully submitted! "+r.message+" Total: "+money(r.total));await loadOutstandingArrears();await load();}catch(e){toast(e.message);}});
async function load(){const month=$("month").value;try{const r=await api("/api/finance/report?month="+encodeURIComponent(month));render(r);}catch(e){toast(e.message);}}
$("month").value=localDate().slice(0,7);$("expenseDate").value=localDate();$("refresh").addEventListener("click",load);$("month").addEventListener("change",load);
$("expenseForm").addEventListener("submit",async e=>{e.preventDefault();try{const payload={category:$("category").value,amount:$("amount").value,description:$("description").value,expenseDate:$("expenseDate").value,paymentMethod:$("paymentMethod").value,reference:$("reference").value};await api("/api/finance/expenses",{method:"POST",body:JSON.stringify(payload)});e.target.reset();$("expenseDate").value=localDate();toast("Expense saved successfully.");await load();}catch(err){toast(err.message);}});
$("pdfExport").addEventListener("click",()=>window.print());
$("export").addEventListener("click",async()=>{if(!report)return;try{
const sales=await api("/api/shop/sales?month="+encodeURIComponent(report.month));
const pnl=[["DigiTech monthly financial report",report.month],["Category","Amount"],["Daily attendance revenue",report.income.daily],["Weekly membership",report.income.weekly],["Monthly membership",report.income.monthly],["Registration fees",report.income.registration],["Other payments",report.income.other],["Gym shop sales",report.income.shop],["Total revenue",report.income.total],["Expenses including stock purchases",-report.expenseTotal],["Shop cost of goods sold (information only)",report.shop.cost],["Profit / loss",report.profit],["Stock purchases",report.stockPurchases],["Net cash movement",report.cashflow]];
const wb=XLSX.utils.book_new();
const add=(name,data)=>XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(data),name);
add("Profit and Loss",pnl);
add("Daily Attendance",[["Date","Attendance","Daily payers","Daily income"],...report.attendance.map(x=>[x.date,x.attendance,x.dailyPayers,x.dailyIncome])]);
add("Registration Fees",[["Started month","Payment date","Member","Member ID","Amount","Method","Reference"],...report.registrationEntries.map(x=>[x.registrationMonth,x.date,x.memberName,x.memberId,x.amount,x.method,x.reference])]);
add("Expenses",[["Date","Category","Description","Payment method","Reference","Amount"],...report.expenseEntries.map(x=>[x.expenseDate,x.category,x.description,x.paymentMethod,x.reference,x.amount])]);
add("Shop Sales",[["Sale ID","Customer","Phone","Amount","Payment method","Channel","Date"],...sales.map(x=>[x.id,x.customerName,x.customerPhone,x.total,x.paymentMethod,x.source,x.soldAt])]);
XLSX.writeFile(wb,"digitech-financial-report-"+report.month+".xlsx");
}catch(e){toast("Excel export failed: "+e.message);}});

load();
})();