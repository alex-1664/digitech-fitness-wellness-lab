const money=n=>"KSh "+Number(n||0).toLocaleString("en-KE",{maximumFractionDigits:2});
const date=v=>v?new Date(v).toLocaleDateString("en-KE",{day:"2-digit",month:"short",year:"numeric"}):"Not set";
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function api(url){const r=await fetch(url);const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Could not load information.");return d;}
async function load(){
 try{
  const me=await api("/api/member-auth/me");
  if(me.member.mustChangePassword){document.getElementById("welcome").textContent="Welcome, "+me.member.name;document.getElementById("passwordModal").classList.remove("hidden");return;}
  const [dash,payments,attendance,workouts,announcements]=await Promise.all([api("/api/member/dashboard"),api("/api/member/payments"),api("/api/member/attendance"),api("/api/member/workouts"),api("/api/member/announcements")]);
  const m=dash.member;document.getElementById("welcome").textContent="Hello, "+m.name;
  document.getElementById("plan").textContent=m.plan||"—";document.getElementById("expiry").textContent=date(m.expiresOn);
  document.getElementById("visits").textContent=dash.attendance.total;document.getElementById("paid").textContent=money(dash.payments.total);
  document.getElementById("membershipInfo").innerHTML="<p><b>Member ID:</b> "+esc(m.memberId)+"</p><p><b>Phone:</b> "+esc(m.phone)+"</p><p><b>Start date:</b> "+date(m.membershipStartDate)+"</p><p><b>Current weight:</b> "+Number(m.weight||0).toFixed(2)+" kg</p><span class='pill'>Personal account</span>";
  document.getElementById("activity").innerHTML="<p><b>Last payment:</b> "+date(dash.payments.lastPaid)+"</p><p><b>Last gym visit:</b> "+date(dash.attendance.lastVisit)+"</p><p><b>Total visits:</b> "+dash.attendance.total+"</p>";
  document.getElementById("payments").innerHTML=payments.length?"<table><thead><tr><th>Date</th><th>Type</th><th>Method</th><th>Amount</th></tr></thead><tbody>"+payments.map(p=>"<tr><td>"+date(p.paidAt)+"</td><td>"+esc(p.paymentType)+"</td><td>"+esc(p.method)+"</td><td>"+money(p.amount)+"</td></tr>").join("")+"</tbody></table>":"<div class='empty'>No payment transactions recorded yet.</div>";
  document.getElementById("attendance").innerHTML=attendance.length?"<table><thead><tr><th>Date</th><th>Check-in</th><th>Check-out</th></tr></thead><tbody>"+attendance.map(a=>"<tr><td>"+date(a.checkIn)+"</td><td>"+(a.checkIn?new Date(a.checkIn).toLocaleTimeString("en-KE"):"—")+"</td><td>"+(a.checkOut?new Date(a.checkOut).toLocaleTimeString("en-KE"):"—")+"</td></tr>").join("")+"</tbody></table>":"<div class='empty'>No attendance records yet.</div>";
  document.getElementById("workouts").innerHTML=workouts.length?workouts.map(w=>"<div class='item'><b>"+esc(w.title)+"</b><p class='muted'>"+esc(w.schedule)+"</p><p>"+esc(w.details)+"</p></div>").join(""):"No workout plan has been assigned yet.";
  document.getElementById("announcements").innerHTML=announcements.length?announcements.map(a=>"<div class='item'><b>"+esc(a.title)+"</b><p>"+esc(a.body)+"</p></div>").join(""):"No current announcements.";
  const weights=Array.isArray(dash.weights)?dash.weights:[];
  document.getElementById("progress").innerHTML=weights.length?"<div class='scroll'><table><thead><tr><th>Date</th><th>Weight</th></tr></thead><tbody>"+weights.slice().reverse().map(w=>"<tr><td>"+date(w.date)+"</td><td>"+Number(w.weight).toFixed(2)+" kg</td></tr>").join("")+"</tbody></table></div>":"No weight records yet.";
  if(m.mustChangePassword)document.getElementById("passwordModal").classList.remove("hidden");
 }catch(e){if(e.message.includes("sign in"))location.replace("/member-login.html");else document.querySelector("main").insertAdjacentHTML("afterbegin","<p class='error'>"+esc(e.message)+"</p>");}
}
document.getElementById("logoutBtn").addEventListener("click",async()=>{await fetch("/api/member-auth/logout",{method:"POST"});location.replace("/member-login.html");});
document.getElementById("passwordForm").addEventListener("submit",async e=>{e.preventDefault();const msg=document.getElementById("passwordMessage");const next=document.getElementById("newPassword").value;if(next!==document.getElementById("confirmPassword").value){msg.textContent="Passwords do not match.";return;}try{const r=await fetch("/api/member-auth/change-password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({currentPassword:document.getElementById("currentPassword").value,newPassword:next})});const d=await r.json();if(!r.ok)throw new Error(d.error);msg.textContent=d.message;msg.style.color="#24733b";setTimeout(()=>document.getElementById("passwordModal").classList.add("hidden"),900);}catch(e){msg.textContent=e.message;}});
let installPrompt;window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installPrompt=e;const b=document.getElementById("installBtn");b.hidden=false;b.onclick=async()=>{installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;b.hidden=true;};});
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js").catch(()=>{}));
load();