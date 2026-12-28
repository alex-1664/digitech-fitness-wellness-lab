const loginForm=document.getElementById("loginForm");
if(loginForm){loginForm.addEventListener("submit",async e=>{
  e.preventDefault();
  const btn=loginForm.querySelector("button[type=submit]");
  btn.disabled=true;
  const msg=document.getElementById("loginMessage");
  msg.textContent="";
  try{
    const response=await fetch("/api/auth/login",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      credentials:"same-origin",
      cache:"no-store",
      body:JSON.stringify({
        username:document.getElementById("username").value.trim(),
        password:document.getElementById("password").value
      })
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(data.error||"Login failed.");
    // Verify that the browser stored and returned the session cookie before redirecting.
    const check=await fetch("/api/auth/me",{credentials:"same-origin",cache:"no-store"});
    const session=await check.json().catch(()=>({}));
    if(!check.ok||session.authenticated!==true){
      throw new Error("Login was accepted, but this browser did not retain the admin session. Enable cookies for this site, then try again.");
    }
    location.replace(data.redirect||"/dashboard.html");
  }catch(error){
    msg.textContent=error.message;
    document.getElementById("password").value="";
  }finally{btn.disabled=false;}
});}
const resetPanel=document.getElementById("resetPanel"),loginPanel=document.getElementById("loginPanel");
document.getElementById("showReset")?.addEventListener("click",()=>{loginPanel.classList.add("hidden");resetPanel.classList.remove("hidden");});
document.getElementById("backLogin")?.addEventListener("click",()=>{resetPanel.classList.add("hidden");loginPanel.classList.remove("hidden");});
document.getElementById("resetForm")?.addEventListener("submit",async e=>{
  e.preventDefault();
  const msg=document.getElementById("resetMessage"),btn=e.currentTarget.querySelector("button[type=submit]");
  msg.textContent="";msg.className="msg";
  const password=document.getElementById("newPassword").value;
  if(password!==document.getElementById("confirmPassword").value){msg.textContent="The passwords do not match.";return;}
  btn.disabled=true;
  try{
    const response=await fetch("/api/auth/forgot-password",{
      method:"POST",headers:{"Content-Type":"application/json"},
      credentials:"same-origin",
      body:JSON.stringify({recoveryCode:document.getElementById("recoveryCode").value,newPassword:password})
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(data.error||"Password reset failed.");
    msg.className="msg success";msg.textContent=data.message||"Password updated. Please log in.";
    e.currentTarget.reset();
  }catch(error){msg.textContent=error.message;}
  finally{btn.disabled=false;}
});