const form=document.getElementById("loginForm");
const message=document.getElementById("message");
fetch("/api/member-auth/me").then(r=>{if(r.ok)location.replace("/member.html");}).catch(()=>{});
form.addEventListener("submit",async e=>{
  e.preventDefault();message.textContent="";
  const button=document.getElementById("submitBtn");button.disabled=true;button.textContent="Signing in…";
  try{
    const response=await fetch("/api/member-auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({memberId:document.getElementById("memberId").value.trim(),password:document.getElementById("password").value})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||"Could not sign in.");
    location.href=data.redirect||"/member.html";
  }catch(error){message.textContent=error.message;button.disabled=false;button.textContent="Sign in";}
});