const money=n=>"KSh "+Number(n||0).toLocaleString("en-KE",{maximumFractionDigits:2});
const date=v=>v?new Date(v).toLocaleDateString("en-KE",{day:"2-digit",month:"short",year:"numeric"}):"Not set";
const monthLabel=v=>{if(!/^\d{4}-\d{2}$/.test(String(v||"")))return String(v||"");const [y,m]=v.split("-").map(Number);return new Date(y,m-1,1).toLocaleDateString("en-KE",{month:"long",year:"numeric"});};
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function api(url){const r=await fetch(url);const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Could not load information.");return d;}
function renderGoalPhotos(items){
 const root=document.getElementById("goalPhotoGallery");if(!root)return;
 if(!Array.isArray(items)||!items.length){root.innerHTML='<p class="empty">Your photo journey starts here. Add your first progress photo above.</p>';return;}
 root.innerHTML='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px;margin-top:14px">'+items.map(p=>'<article style="border:1px solid #f0dce6;border-radius:12px;overflow:hidden;background:#fff8fb"><img src="'+p.imageData+'" alt="Your private goals challenge progress photo" loading="lazy" style="width:100%;aspect-ratio:1/1;object-fit:cover;display:block"><div style="padding:10px"><b style="font-size:12px;color:#C04483">'+esc(date(p.photoDate))+'</b><p style="font-size:12px;margin:6px 0;overflow-wrap:anywhere">'+esc(p.caption||"Progress photo")+'</p><button type="button" class="dark goal-photo-delete" data-id="'+Number(p.id)+'" style="font-size:11px;padding:7px 9px">Delete photo</button></div></article>').join("")+'</div>';
 root.querySelectorAll(".goal-photo-delete").forEach(button=>button.addEventListener("click",async()=>{if(!confirm("Delete this progress photo?"))return;button.disabled=true;try{const response=await fetch("/api/member/goal-photos/"+button.dataset.id,{method:"DELETE",credentials:"same-origin"});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Could not delete photo.");renderGoalPhotos(data.photos||await api("/api/member/goal-photos"));}catch(error){alert(error.message);button.disabled=false;}}));
}
const goalPhotoForm=document.getElementById("goalPhotoForm");
if(goalPhotoForm){
 const fileInput=document.getElementById("goalPhotoFile"),preview=document.getElementById("goalPhotoPreview"),message=document.getElementById("goalPhotoMessage");
 fileInput.addEventListener("change",()=>{preview.innerHTML="";const file=fileInput.files&&fileInput.files[0];if(!file)return;if(!/^image\/(jpeg|png|webp)$/.test(file.type)){message.textContent="Please choose a JPG, PNG or WebP image.";fileInput.value="";return;}const url=URL.createObjectURL(file);const img=document.createElement("img");img.src=url;img.alt="Selected progress photo preview";img.style.cssText="width:120px;height:120px;object-fit:cover;border-radius:10px";preview.appendChild(img);});
 goalPhotoForm.addEventListener("submit",async event=>{event.preventDefault();const file=fileInput.files&&fileInput.files[0];if(!file){message.textContent="Choose a photo first.";return;}const button=document.getElementById("goalPhotoSubmit");button.disabled=true;button.textContent="Preparing photo…";message.textContent="";try{
  const imageData=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error("Could not read this photo."));reader.readAsDataURL(file);});
  const compressed=await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>{const scale=Math.min(1,1400/Math.max(img.width,img.height));const canvas=document.createElement("canvas");canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0,canvas.width,canvas.height);resolve(canvas.toDataURL("image/jpeg",0.78));};img.onerror=()=>reject(new Error("This image could not be opened."));img.src=imageData;});
  if(compressed.length>2_800_000)throw new Error("This photo is still too large. Please choose a smaller image.");
  button.textContent="Uploading…";const response=await fetch("/api/member/goal-photos",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({imageData:compressed,caption:document.getElementById("goalPhotoCaption").value.trim(),photoDate:new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"})})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Could not upload your photo.");renderGoalPhotos(data.photos||await api("/api/member/goal-photos"));goalPhotoForm.reset();preview.innerHTML="";message.textContent="Your progress photo has been added to your private Goals Challenge gallery.";message.style.color="#167344";
 }catch(error){message.textContent=error.message;message.style.color="#b42318";}finally{button.disabled=false;button.textContent="Upload my photo";}
 });
}

function playMemberCheckinClick(){
 try{
  const AudioCtx=window.AudioContext||window.webkitAudioContext;
  if(!AudioCtx)return;
  const ctx=new AudioCtx(),osc=ctx.createOscillator(),gain=ctx.createGain();
  osc.type="square";osc.frequency.setValueAtTime(1150,ctx.currentTime);
  gain.gain.setValueAtTime(0.0001,ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.10,ctx.currentTime+0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001,ctx.currentTime+0.055);
  osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+0.06);
  osc.onended=()=>ctx.close().catch(()=>{});
 }catch(_e){}
}
let memberQrStream=null,memberQrFrame=0,memberQrBusy=false;
function stopMemberQrScanner(){
 if(memberQrFrame)cancelAnimationFrame(memberQrFrame);
 memberQrFrame=0;
 if(memberQrStream)memberQrStream.getTracks().forEach(track=>track.stop());
 memberQrStream=null;
 const video=document.getElementById("memberQrVideo");
 if(video){video.pause();video.srcObject=null;}
 document.getElementById("memberScannerWrap").classList.add("hidden");
}
async function submitScannedGymQr(rawValue){
 let scanned;
 try{scanned=new URL(String(rawValue));}catch(_e){throw new Error("Please scan the permanent DigiTech attendance QR code displayed on the gym wall.");}
 if(scanned.origin!==location.origin||(scanned.pathname.endsWith("/")?scanned.pathname.slice(0,-1):scanned.pathname)!=="/member-check-in.html"){
  throw new Error("Please scan the permanent DigiTech attendance QR code displayed on the gym wall.");
 }
 stopMemberQrScanner();
 const button=document.getElementById("memberCheckinBtn"),message=document.getElementById("memberCheckinStatus");
 button.disabled=true;button.textContent="Recording…";message.textContent="QR code recognised. Recording your attendance…";message.style.color="#667085";
 try{
  const response=await fetch("/api/member/attendance/check-in",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:"{}"});
  const data=await response.json().catch(()=>({}));
  if(response.status===401){location.replace("/member-login.html");return;}
  if(response.status===409&&data.duplicate){
   button.textContent="✓ Checked in today";message.textContent=data.message||"You have already checked in today.";message.style.color="#167344";return;
  }
  if(!response.ok)throw new Error(data.error||"Could not record your attendance.");
  button.textContent="✓ Checked in today";message.textContent=data.message||"CHECK-IN SUCCESSFUL – HAVE A GREAT WORKOUT!";message.style.color="#167344";
  playMemberCheckinClick();if(navigator.vibrate)navigator.vibrate(100);
  await load();
 }catch(error){button.disabled=false;button.textContent="▣ Scan QR Code";message.textContent=error.message;message.style.color="#b42318";}
}
async function startMemberQrScanner(){
 const button=document.getElementById("memberCheckinBtn"),message=document.getElementById("memberCheckinStatus");
 if(!("BarcodeDetector" in window)){message.textContent="QR scanning is not supported by this browser. Please open the member app in the latest Google Chrome on Android.";message.style.color="#b42318";return;}
 if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){message.textContent="Camera access is unavailable. Open this app over HTTPS in Chrome and allow camera access.";message.style.color="#b42318";return;}
 try{
  const detector=new BarcodeDetector({formats:["qr_code"]});
  memberQrStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
  const video=document.getElementById("memberQrVideo");video.srcObject=memberQrStream;
  document.getElementById("memberScannerWrap").classList.remove("hidden");
  await video.play();button.disabled=true;button.textContent="Camera scanning…";
  const scan=async()=>{
   if(!memberQrStream||memberQrBusy)return;
   try{
    if(video.readyState>=2){
     const codes=await detector.detect(video);
     if(codes.length){memberQrBusy=true;await submitScannedGymQr(codes[0].rawValue);return;}
    }
   }catch(error){if(error.message&&error.message.includes("Please scan")){stopMemberQrScanner();message.textContent=error.message;message.style.color="#b42318";button.disabled=false;button.textContent="▣ Scan QR Code";return;}}
   if(memberQrStream)memberQrFrame=requestAnimationFrame(scan);
  };
  memberQrBusy=false;memberQrFrame=requestAnimationFrame(scan);
  message.textContent="Camera is ready. Point it at the QR code on the gym wall.";message.style.color="#167344";
 }catch(error){
  stopMemberQrScanner();button.disabled=false;button.textContent="▣ Scan QR Code";
  message.textContent=error.name==="NotAllowedError"?"Camera permission was denied. Allow camera access in your browser settings and try again.":error.message||"Could not open the camera.";
  message.style.color="#b42318";
 }
}
document.getElementById("memberCheckinBtn").addEventListener("click",startMemberQrScanner);
document.getElementById("stopMemberScanner").addEventListener("click",()=>{
 stopMemberQrScanner();const b=document.getElementById("memberCheckinBtn");b.disabled=false;b.textContent="▣ Scan QR Code";
 document.getElementById("memberCheckinStatus").textContent="Scanning cancelled. Tap Scan QR Code when ready.";
});
window.addEventListener("pagehide",stopMemberQrScanner);

async function load(){
 try{
  const me=await api("/api/member-auth/me");
  const signedInMember=me.member||{};
  const welcomeName=String(signedInMember.name||"").trim();
  document.getElementById("welcome").textContent=welcomeName||"Welcome, DigiTech Member";
  document.getElementById("heroMemberId").textContent="MEMBER ID · "+(signedInMember.memberId||"Not available");
  if(me.member.mustChangePassword){document.getElementById("passwordModal").classList.remove("hidden");return;}
  const [dash,payments,attendance,workouts,announcements,arrears,goalPhotos]=await Promise.all([api("/api/member/dashboard"),api("/api/member/payments"),api("/api/member/attendance"),api("/api/member/workouts"),api("/api/member/announcements"),api("/api/member/arrears"),api("/api/member/goal-photos")]);
  renderGoalPhotos(goalPhotos);const m=dash.member||signedInMember;
  document.getElementById("welcome").textContent=String(m.name||welcomeName||"Welcome, DigiTech Member").trim();
  document.getElementById("heroMemberId").textContent="MEMBER ID · "+(m.memberId||signedInMember.memberId||"Not available");
  const expired=m.expiresOn && new Date(m.expiresOn+"T23:59:59")<new Date();
  const status=document.getElementById("membershipStatus");status.textContent=expired?"MEMBERSHIP EXPIRED":"MEMBERSHIP ACTIVE";status.className=expired?"status-expired":"status-active";
  document.getElementById("memberWeightDate").value=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
  document.getElementById("plan").textContent=m.plan||"—";document.getElementById("expiry").textContent=date(m.expiresOn);
  document.getElementById("visits").textContent=dash.attendance.total;
  const todayKey=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
  const todayCheckin=attendance.find(a=>a.checkIn&&new Date(a.checkIn).toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"})===todayKey);
  const checkinButton=document.getElementById("memberCheckinBtn");
  const checkinStatus=document.getElementById("memberCheckinStatus");
  if(todayCheckin){
   const time=new Date(todayCheckin.checkIn).toLocaleTimeString("en-KE",{timeZone:"Africa/Nairobi",hour:"2-digit",minute:"2-digit"});
   checkinButton.disabled=true;checkinButton.textContent="✓ Checked in today";
   checkinStatus.textContent="Your attendance was recorded today at "+time+".";
   checkinStatus.style.color="#167344";
  }else{
   checkinButton.disabled=false;checkinButton.textContent="▣ Scan QR Code";
   checkinStatus.textContent="Ready to scan the permanent QR code displayed on the gym wall.";
   checkinStatus.style.color="#667085";
  }
  const expiryDate=m.expiresOn?new Date(m.expiresOn+"T23:59:59"):null;
  const isPaid=!!expiryDate && expiryDate>=new Date();
  const paymentCard=document.getElementById("paid").closest(".card");
  document.getElementById("paid").textContent=isPaid?"PAID ✓":"ARREARS";
  document.getElementById("paid").className="value "+(isPaid?"payment-ok":"payment-warning");
  paymentCard.classList.toggle("payment-due",!isPaid);
  const advice=document.getElementById("paymentAdvice");
  advice.className="payment-advice "+(isPaid?"payment-ok":"payment-warning");
  advice.textContent=isPaid?"Your membership is up to date. Thank you!":"Kindly clear balance.";
  document.getElementById("membershipInfo").innerHTML="<p><b>Member ID:</b> "+esc(m.memberId)+"</p><p><b>Phone:</b> "+esc(m.phone)+"</p><p><b>Start date:</b> "+date(m.membershipStartDate)+"</p><p><b>Current weight:</b> "+Number(m.weight||0).toFixed(2)+" kg</p><span class='pill'>Personal account</span>";
  const weekVisits=attendance.filter(a=>{const d=new Date(a.checkIn);const now=new Date();const day=(now.getDay()+6)%7;const monday=new Date(now);monday.setDate(now.getDate()-day);monday.setHours(0,0,0,0);return d>=monday;}).length;
  document.getElementById("activity").innerHTML="<p><b>Last payment:</b> "+date(dash.payments.lastPaid)+"</p><p><b>Last gym visit:</b> "+date(dash.attendance.lastVisit)+"</p><p><b>Total visits:</b> "+dash.attendance.total+"</p><p><b>Visits this week:</b> "+weekVisits+"</p>";
  document.getElementById("memberArrearsList").innerHTML=arrears.length?"<table><thead><tr><th>Month</th><th>Period</th><th>Amount</th><th>Paid</th><th>Balance</th></tr></thead><tbody>"+arrears.map(a=>"<tr><td>"+esc(a.arrearsMonth)+"</td><td>From "+date(a.fromDate)+"<br>To "+date(a.toDate)+"</td><td>"+money(a.amount)+"</td><td>"+money(a.paidAmount)+"</td><td><b>"+money(a.balance)+"</b></td></tr>").join("")+"</tbody></table>":"<p class='muted'>No outstanding arrears. Thank you for keeping your account up to date.</p>";
  document.getElementById("payments").innerHTML=payments.length?"<table><thead><tr><th>Date</th><th>Type</th><th>Period covered</th><th>Method</th><th>Amount</th></tr></thead><tbody>"+payments.map(p=>"<tr><td>"+date(p.paidAt)+"</td><td>"+esc(p.paymentType==="membership"?"Session Charges":p.paymentType)+"</td><td>"+(p.periodStartDate&&p.periodEndDate?(date(p.periodStartDate)+" – "+date(p.periodEndDate)):p.subscriptionMonth||"—")+"</td><td>"+esc(p.method)+"</td><td>"+money(p.amount)+"</td></tr>").join("")+"</tbody></table>":"<div class='empty'>No payment transactions recorded yet.</div>";
  document.getElementById("attendance").innerHTML=attendance.length?"<table><thead><tr><th>Date</th><th>Check-in</th><th>Check-out</th></tr></thead><tbody>"+attendance.map(a=>"<tr><td>"+date(a.checkIn)+"</td><td>"+(a.checkIn?new Date(a.checkIn).toLocaleTimeString("en-KE"):"—")+"</td><td>"+(a.checkOut?new Date(a.checkOut).toLocaleTimeString("en-KE"):"—")+"</td></tr>").join("")+"</tbody></table>":"<div class='empty'>No attendance records yet.</div>";
  document.getElementById("workouts").innerHTML=workouts.length?workouts.map(w=>"<div class='item'><b>"+esc(w.title)+"</b><p class='muted'>"+esc(w.schedule)+"</p><p>"+esc(w.details)+"</p></div>").join(""):"No workout plan has been assigned yet.";
  document.getElementById("announcements").innerHTML=announcements.length?announcements.map(a=>"<div class='item'><b>"+esc(a.title)+"</b><p>"+esc(a.body)+"</p></div>").join(""):"No current announcements.";
  const weights=Array.isArray(dash.weights)?dash.weights:[];
  const weightProgress=weights.length?"<h3 style='font-size:14px;margin:12px 0 7px;color:#7650B8'>WEIGHT HISTORY</h3><div class='scroll'><table><thead><tr><th>Date</th><th>Weight</th></tr></thead><tbody>"+weights.slice().reverse().map(w=>"<tr><td>"+date(w.date)+"</td><td>"+Number(w.weight).toFixed(2)+" kg</td></tr>").join("")+"</tbody></table></div>":"<p class='empty'>No weight records yet.</p>";
  const monthlyAttendance=Array.isArray(dash.monthlyAttendance)?dash.monthlyAttendance:[];
  const attendanceProgress=monthlyAttendance.length?"<h3 style='font-size:14px;margin:18px 0 7px;color:#168653'>MONTHLY ATTENDANCE SUMMARY</h3><div class='scroll'><table><thead><tr><th>Month</th><th>Sessions attended</th></tr></thead><tbody>"+monthlyAttendance.map(a=>"<tr><td>"+esc(monthLabel(a.month))+"</td><td><b>"+Number(a.sessions||0)+"</b></td></tr>").join("")+"</tbody></table></div>":"<p class='empty'>No monthly attendance records yet.</p>";
  document.getElementById("progress").innerHTML=weightProgress+attendanceProgress;
  if(m.mustChangePassword)document.getElementById("passwordModal").classList.remove("hidden");
 }catch(e){if(e.message.includes("sign in"))location.replace("/member-login.html");else document.querySelector("main").insertAdjacentHTML("afterbegin","<p class='error'>"+esc(e.message)+"</p>");}
}
document.getElementById("memberWeightForm").addEventListener("submit",async e=>{e.preventDefault();const msg=document.getElementById("memberWeightMessage"),button=e.target.querySelector("button");button.disabled=true;try{const r=await fetch("/api/member/weight",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({weight:Number(document.getElementById("memberWeightValue").value),date:document.getElementById("memberWeightDate").value})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not save weight.");msg.textContent=d.message;msg.style.color="#167344";document.getElementById("memberWeightValue").value="";await load();}catch(err){msg.textContent=err.message;msg.style.color="#b42318";}finally{button.disabled=false;}});

document.getElementById("logoutBtn").addEventListener("click",async()=>{await fetch("/api/member-auth/logout",{method:"POST"});location.replace("/member-login.html");});
document.querySelectorAll("[data-toggle]").forEach(b=>b.addEventListener("click",()=>{const i=document.getElementById(b.dataset.toggle);i.type=i.type==="password"?"text":"password";}));
document.getElementById("passwordForm").addEventListener("submit",async e=>{e.preventDefault();const msg=document.getElementById("passwordMessage");const next=document.getElementById("newPassword").value;if(next.length<10){msg.textContent="Use at least 10 characters.";return;}if(next!==document.getElementById("confirmPassword").value){msg.textContent="Passwords do not match.";return;}try{const r=await fetch("/api/member-auth/change-password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({currentPassword:document.getElementById("currentPassword").value,newPassword:next})});const d=await r.json();if(!r.ok)throw new Error(d.error);msg.textContent=d.message;msg.style.color="#24733b";setTimeout(()=>location.reload(),700);}catch(e){msg.textContent=e.message;}});

function webB64(v){const s=v.replace(/-/g,"+").replace(/_/g,"/");const raw=atob(s+"=".repeat((4-s.length%4)%4));return Uint8Array.from(raw,c=>c.charCodeAt(0));}
function webB64out(v){return btoa(String.fromCharCode(...new Uint8Array(v))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");}
function packCredential(c){const x={id:c.id,rawId:webB64out(c.rawId),type:c.type,clientExtensionResults:c.getClientExtensionResults(),response:{clientDataJSON:webB64out(c.response.clientDataJSON)}};if(c.response.attestationObject)x.response.attestationObject=webB64out(c.response.attestationObject);if(c.response.getTransports)x.response.transports=c.response.getTransports();return x;}
document.getElementById("addPasskeyBtn").addEventListener("click",async()=>{const b=document.getElementById("addPasskeyBtn"),msg=document.getElementById("passkeyMessage");if(!window.PublicKeyCredential||!navigator.credentials){msg.textContent="This browser does not support passkeys. Try Chrome on Android.";return;}b.disabled=true;b.textContent="Preparing device…";try{let r=await fetch("/api/member-auth/passkey/register-options",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});let opts=await r.json();if(!r.ok)throw new Error(opts.error||"Could not start setup.");opts.challenge=webB64(opts.challenge);opts.user.id=webB64(opts.user.id);if(opts.excludeCredentials)opts.excludeCredentials=opts.excludeCredentials.map(x=>({...x,id:webB64(x.id)}));const cred=await navigator.credentials.create({publicKey:opts});r=await fetch("/api/member-auth/passkey/register-verify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({credential:packCredential(cred)})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not save this device.");msg.textContent=d.message;msg.style.color="#24733b";}catch(e){msg.textContent=e.name==="NotAllowedError"?"Setup was cancelled or your device could not complete passkey setup.":e.message;msg.style.color="#b42318";}finally{b.disabled=false;b.textContent="🫆 Enable fingerprint / screen-lock sign-in";}});

let installPrompt;window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installPrompt=e;const b=document.getElementById("installBtn");b.hidden=false;b.onclick=async()=>{installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;b.hidden=true;};});
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js").catch(()=>{}));
load();