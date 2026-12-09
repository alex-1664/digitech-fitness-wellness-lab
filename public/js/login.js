const loginForm = document.getElementById("loginForm");
if (loginForm) {
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = loginForm.querySelector('button[type="submit"], button');
    const username = document.getElementById("username").value.trim();
    const password = document.getElementById("password").value;
    const oldMessage = document.getElementById("loginMessage");
    if (oldMessage) oldMessage.remove();
    if (button) button.disabled = true;

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ username, password })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Login failed. Please try again.");
      window.location.replace(result.redirect || "/dashboard.html");
    } catch (error) {
      const message = document.createElement("p");
      message.id = "loginMessage";
      message.setAttribute("role", "alert");
      message.style.color = "#b42318";
      message.style.marginTop = "12px";
      message.textContent = error.message || "Unable to sign in. Check your connection.";
      loginForm.appendChild(message);
      document.getElementById("password").value = "";
    } finally {
      if (button) button.disabled = false;
    }
  });
}
