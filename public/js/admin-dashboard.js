(() => {
  const $ = id => document.getElementById(id);
  let members = [], payments = [], attendance = [], brandLogo = "";
  const money = n => "KSh " + Number(n || 0).toLocaleString("en-KE");
  const dateOnly = value => value ? new Date(value).toLocaleDateString("en-KE") : "—";
  const safe = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const checkedValues = name => [...document.querySelectorAll('input[name="'+name+'"]:checked')].map(el=>el.value);
  function setCheckedValues(name, values){document.querySelectorAll('input[name="'+name+'"]').forEach(el=>{el.checked=Array.isArray(values)&&values.includes(el.value);});}
  function setChoice(name, value){document.querySelectorAll('input[name="'+name+'"]').forEach(el=>{el.checked=Boolean(value)&&el.value===value;});}
  function wireExclusivePair(name, onSelect){
    const boxes=[...document.querySelectorAll('input[name="'+name+'"]')];
    boxes.forEach(box=>box.addEventListener("change",()=>{if(box.checked){boxes.forEach(other=>{if(other!==box)other.checked=false;});if(onSelect)onSelect(box.value);}}));
  }
  const toast = message => { const el=$("toast"); el.textContent=message; el.style.display="block"; setTimeout(()=>el.style.display="none",4500); };
  const api = async (url, options={}) => {
    const response=await fetch(url,{credentials:"same-origin",...options,headers:{"Content-Type":"application/json",...(options.headers||{})}});
    const data=await response.json().catch(()=>({}));
    if(response.status===401){location.replace("/login.html");throw new Error("Please log in again.");}
    if(!response.ok) throw new Error(data.error||"Request failed.");
    return data;
  };
  const today = new Date();
  $("todayLabel").textContent = today.toLocaleDateString("en-KE",{weekday:"long",year:"numeric",month:"long",day:"numeric"});
  function showPage(page){
    document.querySelectorAll(".section").forEach(el=>el.classList.toggle("active",el.id==="page-"+page));
    document.querySelectorAll("nav button").forEach(el=>el.classList.toggle("active",el.dataset.page===page));
    const titles={overview:"Dashboard overview",members:"Member directory",register:"Register a member",payments:"Payments & receipts",attendance:"Attendance register",reports:"Reports"};
    $("pageTitle").textContent=titles[page]||"Dashboard";
    if(page==="register") $("mName").focus();
  }
  document.querySelectorAll("[data-page]").forEach(btn=>btn.addEventListener("click",()=>showPage(btn.dataset.page)));
  document.querySelectorAll("[data-go]").forEach(btn=>btn.addEventListener("click",()=>showPage(btn.dataset.go)));
  $("logoutBtn").addEventListener("click",async()=>{try{await api("/api/auth/logout",{method:"POST"});}catch(_){}location.replace("/login.html");});

  function isExpired(m){return Boolean(m.expiresOn && new Date(m.expiresOn+"T00:00:00") < new Date(new Date().toISOString().slice(0,10)+"T00:00:00"));}
  function status(m){return isExpired(m)?"Expired":m.expiresOn?"Active":"Expiry not set";}
  function badge(m){return isExpired(m)?'<span class="badge expired">Expired</span>':m.expiresOn?'<span class="badge">Active</span>':'<span class="badge warn">Not set</span>';}
  let planChart = null, revenueChart = null;
  function renderCharts(){
    if(!window.Chart) return;
    const planCounts = ["Daily","Weekly","Monthly"].map(plan=>members.filter(m=>m.plan===plan).length);
    const planCanvas=$("planChart"), revenueCanvas=$("revenueChart");
    if(planCanvas){ if(planChart) planChart.destroy(); planChart=new Chart(planCanvas,{type:"doughnut",data:{labels:["Daily","Weekly","Monthly"],datasets:[{data:planCounts,backgroundColor:["#f47721","#263447","#f6bd60"],borderWidth:0}]},options:{responsive:true,plugins:{legend:{position:"bottom"}}}}); }
    if(revenueCanvas){ const totals={}; payments.forEach(p=>{const d=new Date(p.paidAt);const key=d.toLocaleDateString("en-KE",{month:"short",day:"numeric"});totals[key]=(totals[key]||0)+Number(p.amount||0);}); const labels=Object.keys(totals).slice(-7); if(revenueChart) revenueChart.destroy(); revenueChart=new Chart(revenueCanvas,{type:"bar",data:{labels,datasets:[{label:"Payments (Ksh)",data:labels.map(k=>totals[k]),backgroundColor:"#f47721",borderRadius:6}]},options:{responsive:true,plugins:{legend:{display:false}},scales:{y:{beginAtZero:true}}}}); }
  }
  function renderOverview(){
    $("totalMembers").textContent=members.length;
    $("activeMembers").textContent=members.filter(m=>!isExpired(m)).length;
    $("regTotal").textContent=money(members.reduce((n,m)=>n+Number(m.regFee||0),0));
    $("membershipTotal").textContent=money(members.reduce((n,m)=>n+Number(m.membershipFee||0),0));
    const expired=members.filter(isExpired).length, noExpiry=members.filter(m=>!m.expiresOn).length, active=members.length-expired-noExpiry;
    $("statusSummary").innerHTML='<div class="actions"><span class="badge">Active: '+active+'</span><span class="badge warn">Expiry not set: '+noExpiry+'</span><span class="badge expired">Expired: '+expired+'</span></div><p class="sub">Legacy records without an expiry date are shown separately in the member list.</p>';
    $("recentBody").innerHTML=members.slice(0,6).map(m=>'<tr><td>'+safe(m.name)+'</td><td>'+safe(m.id)+'</td><td>'+safe(m.phone)+'</td><td>'+safe(m.gender||"Not recorded")+'</td><td>'+safe(m.plan)+'</td><td>'+dateOnly(m.regDate)+'</td></tr>').join("")||'<tr><td colspan="5" class="empty">No members registered yet.</td></tr>';
    $("rMembers").textContent=members.length;
    $("rReg").textContent=money(members.reduce((n,m)=>n+Number(m.regFee||0),0));
    $("rMembership").textContent=money(members.reduce((n,m)=>n+Number(m.membershipFee||0),0));
    $("rPayments").textContent=money(payments.reduce((n,p)=>n+Number(p.amount||0),0));
    renderCharts();
  }
  function renderMembers(){
    const q=$("memberSearch").value.trim().toLowerCase(), filter=$("statusFilter").value;
    const rows=members.filter(m=>{
      const match=[m.name,m.id,m.phone].some(v=>String(v||"").toLowerCase().includes(q));
      return match && (!filter || (filter==="expired"?isExpired(m):!isExpired(m)));
    });
    $("membersBody").innerHTML=rows.map(m=>'<tr><td>'+safe(m.name)+'</td><td>'+safe(m.id)+'</td><td>'+safe(m.phone)+'</td><td>'+safe(m.gender||"Not recorded")+'</td><td>'+safe(m.plan)+'</td><td>'+safe(m.weight)+' kg</td><td>'+dateOnly(m.expiresOn)+'</td><td>'+badge(m)+'</td><td><div class="actions"><button class="secondary edit-member" data-id="'+safe(m.id)+'">Edit</button><button class="danger delete-member" data-id="'+safe(m.id)+'">Delete</button></div></td></tr>').join("")||'<tr><td colspan="9" class="empty">No matching members.</td></tr>';
    $("membersBody").querySelectorAll(".edit-member").forEach(b=>b.addEventListener("click",()=>openEdit(b.dataset.id)));
    $("membersBody").querySelectorAll(".delete-member").forEach(b=>b.addEventListener("click",()=>deleteMember(b.dataset.id)));
  }
  function populateMemberSelects(){
    const opts='<option value="">Select member</option>'+members.map(m=>'<option value="'+safe(m.id)+'">'+safe(m.name)+' — '+safe(m.id)+'</option>').join("");
    $("pMember").innerHTML=opts;$("aMember").innerHTML=opts;
  }
  function renderPayments(){
    $("paymentTotal").textContent=money(payments.reduce((n,p)=>n+Number(p.amount||0),0));
    $("paymentCount").textContent=payments.length+" transactions";
    $("paymentsBody").innerHTML=payments.map(p=>'<tr><td>'+dateOnly(p.paidAt)+'</td><td>'+safe(p.name)+'</td><td>'+safe(p.paymentType==="membership"?"Session Charges":p.paymentType)+'</td><td>'+(p.periodStartDate&&p.periodEndDate?dateOnly(p.periodStartDate)+" – "+dateOnly(p.periodEndDate):safe(p.subscriptionMonth||"—"))+'</td><td>'+safe(p.method)+'</td><td>'+money(p.amount)+'</td><td>'+safe(p.reference||"—")+'</td><td><button class="secondary download-receipt" data-id="'+safe(p.id)+'">Download</button> <button class="secondary edit-payment" data-id="'+safe(p.id)+'">Edit</button></td></tr>').join("")||'<tr><td colspan="8" class="empty">No payments recorded yet.</td></tr>';
    $("paymentsBody").querySelectorAll(".edit-payment").forEach(b=>b.addEventListener("click",()=>editPayment(b.dataset.id)));
    $("paymentsBody").querySelectorAll(".download-receipt").forEach(b=>b.addEventListener("click",()=>{const p=payments.find(x=>String(x.id)===b.dataset.id);if(p)downloadReceipt(p);}));
  }
  function renderAttendance(){
    const todayKey=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
    const todayRows=attendance.filter(a=>new Date(a.checkIn).toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"})===todayKey);
    const present=new Set(todayRows.map(a=>a.memberId));
    $("todayAttendance").textContent=todayRows.length;
    $("attendanceBody").innerHTML=attendance.map(a=>'<tr><td>'+dateOnly(a.checkIn)+'</td><td>'+safe(a.name)+'</td><td>'+safe(a.memberId)+'</td><td>'+new Date(a.checkIn).toLocaleTimeString("en-KE",{timeZone:"Africa/Nairobi",hour:"2-digit",minute:"2-digit"})+'</td><td>'+(a.checkOut?new Date(a.checkOut).toLocaleTimeString("en-KE",{timeZone:"Africa/Nairobi",hour:"2-digit",minute:"2-digit"}):'<span class="badge warn">Still in</span>')+'</td></tr>').join("")||'<tr><td colspan="5" class="empty">No attendance records yet.</td></tr>';
    const q=($("attendanceSearch")?.value||"").trim().toLowerCase();
    const visible=members.filter(m=>[m.name,m.id].some(v=>String(v||"").toLowerCase().includes(q)));
    $("attendanceChecklistBody").innerHTML=visible.map(m=>'<tr><td><input type="checkbox" class="attendance-pick" value="'+safe(m.id)+'" '+(present.has(m.id)?'disabled':'')+'></td><td>'+safe(m.name)+'</td><td>'+safe(m.id)+'</td><td>'+safe(m.plan)+'</td><td>'+(present.has(m.id)?'<span class="badge">Present</span>':'<span class="badge warn">Not marked</span>')+'</td></tr>').join("")||'<tr><td colspan="5" class="empty">No matching members.</td></tr>';
  }
  function amountInWords(value){
    const n=Math.round(Number(value||0)*100)/100, whole=Math.floor(n), cents=Math.round((n-whole)*100);
    const ones=["Zero","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"], tens=["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
    function part(v){let a=[];if(v>=100){a.push(ones[Math.floor(v/100)]+" Hundred");v%=100;}if(v>=20){a.push(tens[Math.floor(v/10)]+(v%10?" "+ones[v%10]:""));}else if(v>0)a.push(ones[v]);return a.join(" ");}
    function words(v){if(!v)return "Zero";let a=[];for(const [size,label] of [[1000000000,"Billion"],[1000000,"Million"],[1000,"Thousand"],[1,""]])if(v>=size){const q=Math.floor(v/size);a.push(part(q)+(label?" "+label:""));v%=size;}return a.join(" ");}
    return "Kenya Shillings "+words(whole)+(cents?" and "+words(cents)+" Cents":"")+" Only";
  }
  function receiptDescription(p){
    if(p.description)return String(p.description);
    if(p.paymentType==="registration")return "Gym registration fee";
    if(p.paymentType==="membership"&&p.subscriptionMonth){const d=new Date(p.subscriptionMonth+"-01T00:00:00");return "Gym subscription for the month of "+d.toLocaleDateString("en-KE",{month:"long",year:"numeric"});}
    if(p.paymentType==="membership"&&p.periodStartDate&&p.periodEndDate)return "Gym subscription from "+dateOnly(p.periodStartDate)+" to "+dateOnly(p.periodEndDate);
    return p.paymentType==="membership"?"Gym subscription":"Other gym payment";
  }
  async function downloadReceipt(p){
    if(!window.jspdf||!window.jspdf.jsPDF){toast("Receipt PDF tool is still loading. Refresh and try again.");return;}
    const {jsPDF}=window.jspdf,doc=new jsPDF({unit:"mm",format:"a6",orientation:"portrait"});
    const orange=[239,91,28],green=[24,77,48],ink=[25,31,28],muted=[95,100,96],line=[190,197,190];
    const W=105,H=148,method=String(p.method||"Cash");
    const fmtDate=v=>v?new Date(v).toLocaleDateString("en-KE",{timeZone:"Africa/Nairobi",day:"2-digit",month:"short",year:"numeric"}):"—";
    const today=fmtDate(new Date());
    doc.setDrawColor(...green);doc.setLineWidth(.8);doc.rect(3,3,W-6,H-6);
    doc.setDrawColor(...orange);doc.setLineWidth(.35);doc.rect(5,5,W-10,H-10);
    if(brandLogo){try{let logo=brandLogo,format=logo.startsWith("data:image/jpeg")?"JPEG":"PNG";if(logo.startsWith("data:image/webp")){const im=new Image();im.src=logo;await new Promise((ok,no)=>{im.onload=ok;im.onerror=no;});const c=document.createElement("canvas");c.width=im.naturalWidth;c.height=im.naturalHeight;c.getContext("2d").drawImage(im,0,0);logo=c.toDataURL("image/png");format="PNG";}doc.addImage(logo,format,39,6,27,19);}catch(e){}}
    doc.setTextColor(...green);doc.setFont("helvetica","bold");doc.setFontSize(11);doc.text("DIGITECH FITNESS & WELLNESS LAB",52.5,29,{align:"center"});
    doc.setTextColor(...ink);doc.setFont("helvetica","normal");doc.setFontSize(7);doc.text("Ishiara Branch, Embu County, Kenya",52.5,33,{align:"center"});
    doc.text("Phone: 0701 055 560",52.5,37,{align:"center"});
    doc.setFont("helvetica","italic");doc.text("Where Sweat Writes Success — Grind. Grow. Glow.",52.5,41,{align:"center"});
    doc.setFillColor(...orange);doc.rect(7,44,91,7,"F");doc.setTextColor(255,255,255);doc.setFont("helvetica","bold");doc.setFontSize(10);doc.text("OFFICIAL CASH RECEIPT",52.5,48.8,{align:"center"});
    doc.setTextColor(...ink);doc.setFontSize(7.5);doc.text("Receipt No:",8,57);doc.setFont("helvetica","bold");doc.text("DG-"+String(p.id).padStart(6,"0"),27,57);
    doc.setFont("helvetica","normal");doc.text("Date:",67,57);doc.setFont("helvetica","bold");doc.text(fmtDate(p.paidAt),78,57);
    doc.setFont("helvetica","normal");doc.text("Received From:",8,64);doc.setFont("helvetica","bold");doc.text(String(p.name||"—").slice(0,47),29,64);
    doc.setFont("helvetica","normal");doc.text("Payment Mode:",8,71);
    const modes=["Cash","M-Pesa","Paybill"];let mx=34;
    for(const label of modes){doc.setDrawColor(...ink);doc.rect(mx,67.5,3.5,3.5);const yes=label==="Cash"?/^cash$/i.test(method):label==="M-Pesa"?/m-?pesa/i.test(method):/paybill/i.test(method);if(yes){doc.setDrawColor(...orange);doc.setLineWidth(.7);doc.line(mx+.5,69.2,mx+1.4,70.3);doc.line(mx+1.4,70.3,mx+3,68.1);}doc.setTextColor(...ink);doc.setFont("helvetica","normal");doc.setFontSize(7);doc.text(label,mx+4.5,70.5);mx+=22;}
    doc.setTextColor(30,125,75);doc.setFont("helvetica","bold");doc.setFontSize(6);doc.text("M-PESA PAYBILL: 507900   ACCOUNT: 2050329",52.5,77,{align:"center"});
    doc.setFillColor(...orange);doc.rect(7,80,91,7,"F");doc.setTextColor(255,255,255);doc.setFont("helvetica","bold");doc.setFontSize(7);doc.text("QTY",9,84.8);doc.text("DESCRIPTION",23,84.8);doc.text("AMOUNT (KES)",96,84.8,{align:"right"});
    doc.setDrawColor(...line);doc.rect(7,87,91,25);doc.line(20,80,20,112);doc.line(78,80,78,112);
    const desc=p.description|| (p.paymentType==="registration"?"Gym registration fee":p.paymentType==="membership"&&p.subscriptionMonth?"Gym subscription for "+new Date(p.subscriptionMonth+"-01T00:00:00").toLocaleDateString("en-KE",{month:"long",year:"numeric"}):"Gym subscription");
    doc.setTextColor(...ink);doc.setFont("helvetica","normal");doc.setFontSize(7);doc.text("1",13.5,92,{align:"center"});doc.text(doc.splitTextToSize(String(desc),54).slice(0,3),22,92);doc.setFont("helvetica","bold");doc.text(Number(p.amount||0).toLocaleString("en-KE"),96,92,{align:"right"});
    doc.setFont("helvetica","normal");doc.setFontSize(7);doc.text("SUBTOTAL:",77,118,{align:"right"});doc.setFont("helvetica","bold");doc.text("KSh "+Number(p.amount||0).toLocaleString("en-KE"),96,118,{align:"right"});
    doc.setDrawColor(...orange);doc.setLineWidth(.7);doc.rect(7,121,91,8);doc.setTextColor(...orange);doc.setFont("helvetica","bold");doc.setFontSize(8);doc.text("TOTAL PAID (KES):  "+Number(p.amount||0).toLocaleString("en-KE"),10,126.5);
    doc.setTextColor(...ink);doc.setFont("helvetica","bold");doc.setFontSize(6.5);doc.text("AMOUNT IN WORDS:",8,134);
    doc.setFont("helvetica","normal");doc.setFontSize(6);doc.text(amountInWords(p.amount),35,134,{maxWidth:61});
    doc.setDrawColor(...green);doc.setLineWidth(.7);doc.roundedRect(38,137,30,7,2,2);doc.setTextColor(...orange);doc.setFont("helvetica","bold");doc.setFontSize(8);doc.text("PAID",53,142,{align:"center"});doc.setFontSize(5.5);doc.text("STAMP DATE: "+today,53,146,{align:"center"});
    doc.save("DigiTech-A6-Receipt-DG-"+String(p.id).padStart(6,"0")+".pdf");
  }
  async function loadReceiptBranding(){try{const r=await fetch("/api/site-settings");if(r.ok){const s=await r.json();brandLogo=s.logo||"";}}catch(e){}}
  async function refresh(){
    const results=await Promise.all([api("/api/members"),api("/api/payments"),api("/api/attendance")]);
    members=results[0];payments=results[1];attendance=results[2];
    renderOverview();renderMembers();populateMemberSelects();renderPayments();renderAttendance();
  }
  document.querySelectorAll('input[name="paymentMode"]').forEach(r=>r.addEventListener("change",()=>{if(r.checked) $("pMethod").value=r.value;}));
  $("memberSearch").addEventListener("input",renderMembers);
  $("statusFilter").addEventListener("change",renderMembers);
  wireExclusivePair("mMedicalConditionStatus",value=>{if(value==="No"){setCheckedValues("mMedicalConditions",[]);$("mMedicalConditionDetails").value="";}});
  wireExclusivePair("mMedicationStatus");
  wireExclusivePair("eMedicalConditionStatus",value=>{if(value==="No"){setCheckedValues("eMedicalConditions",[]);$("eMedicalConditionDetails").value="";}});
  wireExclusivePair("eMedicationStatus");
  ["m","e"].forEach(prefix=>document.querySelectorAll('input[name="'+prefix+'MedicalConditions"]').forEach(box=>box.addEventListener("change",()=>{if(box.checked)setChoice(prefix+"MedicalConditionStatus","Yes");})));
  $("mMembershipStartDate").value=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
  $("mPlan").addEventListener("change",()=>{$("mMembershipFee").value=({Daily:100,Weekly:600,Monthly:2000})[$("mPlan").value];toggleRegistrationMonth();});
  const thisMonth=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"}).slice(0,7);
  $("mSubscriptionMonth").value=thisMonth;$("pSubscriptionMonth").value=thisMonth;
  function toggleRegistrationMonth(){$("mMonthWrap").classList.toggle("hidden",!($("mPlan").value==="Monthly"&&Number($("mMembershipFee").value)>0));}
  $("mMembershipFee").addEventListener("input",toggleRegistrationMonth);toggleRegistrationMonth();
  function toggleSubscriptionMonth(){const m=members.find(x=>x.id===$("pMember").value);$("pMonthWrap").classList.toggle("hidden",!($("pType").value==="membership"&&m&&m.plan==="Monthly"));}
  $("pMember").addEventListener("change",toggleSubscriptionMonth);$("pType").addEventListener("change",toggleSubscriptionMonth);
  $("memberForm").addEventListener("submit",async e=>{
    e.preventDefault();const btn=$("saveMemberBtn");btn.disabled=true;btn.textContent="Saving…";
    const medicalStatus=checkedValues("mMedicalConditionStatus")[0]||"";
    const medicationStatus=checkedValues("mMedicationStatus")[0]||"";
    if(!medicalStatus||!medicationStatus){btn.disabled=false;btn.textContent="Save member";toast("Please answer both health questions: medical condition and current medication.");return;}
    const member={name:$("mName").value.trim(),id:$("mId").value.trim(),phone:$("mPhone").value.trim(),gender:$("mGender").value,medicalConditionStatus:medicalStatus,medicalConditions:checkedValues("mMedicalConditions"),medicalConditionDetails:$("mMedicalConditionDetails").value.trim(),medicationStatus,injuries:$("mInjuries").value.trim(),fitnessGoals:checkedValues("mFitnessGoals"),weight:Number($("mWeight").value),emergencyName:$("mEmergencyName").value.trim(),emergencyPhone:$("mEmergencyPhone").value.trim(),plan:$("mPlan").value,regFee:Number($("mRegFee").value||0),membershipFee:Number($("mMembershipFee").value||0),membershipStartDate:$("mMembershipStartDate").value,subscriptionMonth:$("mSubscriptionMonth").value};
    try{const result=await api("/add-member",{method:"POST",body:JSON.stringify(member)});toast(result.message+" "+(result.smsMessage||""));$("memberForm").reset();$("mRegFee").value=400;$("mMembershipFee").value=100;$("mMembershipStartDate").value=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});$("mSubscriptionMonth").value=thisMonth;toggleRegistrationMonth();await refresh();showPage("members");}
    catch(err){toast(err.message);}finally{btn.disabled=false;btn.textContent="Save member";}
  });
  function openEdit(id){
    const m=members.find(x=>x.id===id);if(!m)return;
    $("eId").value=m.id;$("eName").value=m.name;$("ePhone").value=m.phone;$("eGender").value=m.gender||"";$("eEmergencyName").value=m.emergencyName||"";$("eEmergencyPhone").value=m.emergencyPhone||"";$("eWeight").value=m.weight;$("ePlan").value=m.plan;$("eRegFee").value=m.regFee;$("eMembershipStartDate").value=String(m.membershipStartDate||m.regDate||"").slice(0,10);$("eMembershipFee").value=m.membershipFee;setChoice("eMedicalConditionStatus",m.medicalConditionStatus||"");setCheckedValues("eMedicalConditions",m.medicalConditions||[]);$("eMedicalConditionDetails").value=m.medicalConditionDetails||"";setChoice("eMedicationStatus",m.medicationStatus||"");$("eInjuries").value=m.injuries||"";setCheckedValues("eFitnessGoals",m.fitnessGoals||[]);$("editModal").classList.remove("hidden");
  }
  $("closeEdit").addEventListener("click",()=>$("editModal").classList.add("hidden"));
  $("editForm").addEventListener("submit",async e=>{
    e.preventDefault();const id=$("eId").value;
    const data={name:$("eName").value.trim(),phone:$("ePhone").value.trim(),gender:$("eGender").value,medicalConditionStatus:checkedValues("eMedicalConditionStatus")[0]||"",medicalConditions:checkedValues("eMedicalConditions"),medicalConditionDetails:$("eMedicalConditionDetails").value.trim(),medicationStatus:checkedValues("eMedicationStatus")[0]||"",injuries:$("eInjuries").value.trim(),fitnessGoals:checkedValues("eFitnessGoals"),emergencyName:$("eEmergencyName").value.trim(),emergencyPhone:$("eEmergencyPhone").value.trim(),weight:Number($("eWeight").value),plan:$("ePlan").value,regFee:Number($("eRegFee").value||0),membershipFee:Number($("eMembershipFee").value||0),membershipStartDate:$("eMembershipStartDate").value};
    try{await api("/update-member/"+encodeURIComponent(id),{method:"PUT",body:JSON.stringify(data)});$("editModal").classList.add("hidden");await refresh();toast("Member updated.");}catch(err){toast(err.message);}
  });
  async function deleteMember(id){
    const m=members.find(x=>x.id===id);if(!m||!confirm("Delete "+m.name+" and their linked payment and attendance records? This cannot be undone."))return;
    try{await api("/delete-member/"+encodeURIComponent(id),{method:"DELETE"});await refresh();toast("Member deleted.");}catch(err){toast(err.message);}
  }
  async function editPayment(id){
    const p=payments.find(x=>String(x.id)===String(id));if(!p)return;
    const amount=prompt("Correct amount (KSh):",String(p.amount));if(amount===null)return;
    const paidAt=prompt("Date payment was received (YYYY-MM-DD):",String(p.paidAt||"").slice(0,10));if(paidAt===null)return;
    const start=prompt("Coverage start date (YYYY-MM-DD), blank if not applicable:",p.periodStartDate||"");if(start===null)return;
    const end=prompt("Coverage end date (YYYY-MM-DD), blank if not applicable:",p.periodEndDate||"");if(end===null)return;
    const method=prompt("Payment method:",p.method||"Cash");if(method===null)return;
    const reference=prompt("Receipt / transaction reference:",p.reference||"");if(reference===null)return;
    try{await api("/api/payments/"+encodeURIComponent(id),{method:"PUT",body:JSON.stringify({amount:Number(amount),paymentType:p.paymentType,method,reference,paidAt,periodStartDate:start,periodEndDate:end})});await refresh();toast("Payment history corrected.");}catch(err){toast(err.message);}
  }
  $("paymentForm").addEventListener("submit",async e=>{
    e.preventDefault();
    try{
      const memberId=$("pMember").value, amount=Number($("pAmount").value), paymentType=$("pType").value, method=$("pMethod").value, member=members.find(m=>m.id===memberId), subscriptionMonth=$("pSubscriptionMonth").value;
      if(paymentType==="membership"&&member?.plan==="Monthly"&&!subscriptionMonth&&(!$("pPeriodStart").value||!$("pPeriodEnd").value))throw new Error("Select the month covered or enter both coverage dates.");
      if(method==="M-Pesa"){
        if(!member) throw new Error("Select a member first.");
        const result=await api("/api/mpesa/stkpush",{method:"POST",body:JSON.stringify({memberId,amount,paymentType,phone:member.phone,subscriptionMonth})});
        toast(result.message);
        $("pReference").value=result.reference;
        for(let attempt=0;attempt<12;attempt++){
          await new Promise(resolve=>setTimeout(resolve,5000));
          const status=await api("/api/mpesa/status/"+encodeURIComponent(result.reference));
          if(status.status==="success"){await refresh();toast("M-Pesa payment confirmed. Receipt: "+(status.receipt||"saved"));return;}
          if(status.status==="failed"){toast("M-Pesa payment failed: "+(status.description||"Please try again."));return;}
        }
        toast("Payment is still pending. Check the transaction reference in the payment screen shortly.");
        return;
      }
      const result=await api("/api/payments",{method:"POST",body:JSON.stringify({memberId,amount,paymentType,method,reference:$("pReference").value.trim(),subscriptionMonth,paidAt:$("pPaidAt").value,periodStartDate:$("pPeriodStart").value,periodEndDate:$("pPeriodEnd").value})});
      $("paymentForm").reset();$("pPaidAt").value=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});await refresh();toast(result.message+" "+(result.smsMessage||""));
    }catch(err){toast(err.message);}
  });
  async function attendanceAction(action){
    try{const result=await api("/api/attendance/"+action,{method:"POST",body:JSON.stringify({memberId:$("aMember").value})});await refresh();toast(result.message);}
    catch(err){toast(err.message);}
  }
  $("attendanceForm").addEventListener("submit",e=>{e.preventDefault();attendanceAction("check-in");});
  $("checkoutBtn").addEventListener("click",()=>attendanceAction("check-out"));
  let attendanceScanner=null, scanBusy=false;
  $("startAttendanceScanner").addEventListener("click",async()=>{
    if(!window.Html5Qrcode){toast("QR scanner library could not load. Refresh the page.");return;}
    if(attendanceScanner)return;
    attendanceScanner=new Html5Qrcode("attendanceQrReader");
    try{
      await attendanceScanner.start({facingMode:"environment"},{fps:10,qrbox:{width:230,height:230}},async decoded=>{
        if(scanBusy)return;scanBusy=true;
        try{
          const qr=JSON.parse(decoded);
          if(!qr.memberId||!qr.token)throw new Error("This is not a DigiTech member QR card.");
          const result=await api("/api/attendance/scan",{method:"POST",body:JSON.stringify({memberId:qr.memberId,token:qr.token})});
          $("qrScanStatus").textContent="✓ "+result.name+" — attendance submitted successfully.";
          toast(result.message);await refresh();
        }catch(err){$("qrScanStatus").textContent=err.message;toast(err.message);}
        finally{setTimeout(()=>{scanBusy=false;},1800);}
      });
      $("qrScanStatus").textContent="Camera active. Hold a member QR card in front of the camera.";
    }catch(err){attendanceScanner=null;$("qrScanStatus").textContent="Camera could not start: "+err.message;toast("Allow camera access and use the secure HTTPS website.");}
  });
  $("stopAttendanceScanner").addEventListener("click",async()=>{
    if(attendanceScanner){try{await attendanceScanner.stop();await attendanceScanner.clear();}catch(_){}attendanceScanner=null;}
    $("qrScanStatus").textContent="Scanner stopped.";
  });
  $("attendanceSearch").addEventListener("input",renderAttendance);
  $("markSelectedPresent").addEventListener("click",async()=>{
    const ids=[...document.querySelectorAll(".attendance-pick:checked")].map(el=>el.value);
    if(!ids.length){toast("Tick at least one member first.");return;}
    let saved=0,failed=[];
    for(const memberId of ids){try{await api("/api/attendance/check-in",{method:"POST",body:JSON.stringify({memberId})});saved++;}catch(err){failed.push(memberId+": "+err.message);}}
    await refresh();
    toast(saved+" member(s) marked present."+ (failed.length?" "+failed.join(" | "):""));
  });
  $("exportAttendance").addEventListener("click",()=>downloadCSV("digitech-attendance.csv",[["Date","Member","Member ID","Check-in","Check-out"],...attendance.map(a=>[a.checkIn,a.name,a.memberId,a.checkIn,a.checkOut||"Still in"])]));
  function downloadCSV(name,rows){
    const csv=rows.map(row=>row.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\n");
    const blob=new Blob(["\uFEFF"+csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);
  }
  $("exportMembers").addEventListener("click",()=>downloadCSV("digitech-members.csv",[["Name","Member ID","Phone","Emergency Contact","Emergency Phone","Weight kg","Plan","Registration Fee","Membership Fee","Registration Date","Expiry"],...members.map(m=>[m.name,m.id,m.phone,m.emergencyName,m.emergencyPhone,m.weight,m.plan,m.regFee,m.membershipFee,m.regDate,m.expiresOn])]));
  $("exportPayments").addEventListener("click",()=>downloadCSV("digitech-payments.csv",[["Date","Member","Member ID","Amount","Type","Method","Reference"],...payments.map(p=>[p.paidAt,p.name,p.memberId,p.amount,p.paymentType,p.method,p.reference])]));
  $("pPaidAt").value=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
  loadReceiptBranding();
  refresh().catch(err=>{toast(err.message);$("statusSummary").textContent="Dashboard data could not load. Check database connection and refresh.";});
})();