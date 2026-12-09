const memberForm = document.getElementById("memberForm");
const planSelect = document.getElementById("plan");
const membershipFeeInput = document.getElementById("membershipFee");
if (planSelect && membershipFeeInput) {
  const updateMembershipFee = () => {
    const selected = planSelect.options[planSelect.selectedIndex];
    membershipFeeInput.value = selected ? selected.dataset.fee || "" : "";
  };
  planSelect.addEventListener("change", updateMembershipFee);
  updateMembershipFee();
}

async function requireAdminSession() {
  try {
    const response = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (!response.ok) {
      window.location.replace("/login.html");
      return false;
    }
    return true;
  } catch (_) {
    alert("Unable to verify your login. Please refresh the page.");
    return false;
  }
}

if (memberForm) {
  requireAdminSession().then(authenticated => {
    if (!authenticated) memberForm.querySelectorAll("input,select,button").forEach(el => el.disabled = true);
  });

  memberForm.addEventListener("submit", async function(event) {
    event.preventDefault();
    const button = memberForm.querySelector('button[type="submit"]');
    button.disabled = true;
    const member = {
      name: document.getElementById("name").value.trim(),
      id: document.getElementById("id").value.trim(),
      phone: document.getElementById("phone").value.trim(),
      emergencyName: document.getElementById("emergencyName").value.trim(),
      emergencyPhone: document.getElementById("emergencyPhone").value.trim(),
      weight: Number(document.getElementById("weight").value),
      plan: document.getElementById("plan").value,
      regFee: Number(document.getElementById("regFee").value || 0),
      membershipFee: Number(document.getElementById("membershipFee").value || 0)
    };

    try {
      const response = await fetch("/add-member", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(member)
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401) {
        window.location.replace("/login.html");
        return;
      }
      if (!response.ok) throw new Error(result.error || result.message || "Could not save member.");
      const smsStatus = result.smsSent ? "SMS: " + (result.smsMessage || "accepted by provider.") : "SMS: " + (result.smsMessage || "not sent.");\n      alert((result.message || "Member saved successfully to the DigiTech database.") + "\\n\\n" + smsStatus);
      memberForm.reset();
    } catch (error) {
      alert(error.message || "Could not save member. Please try again.");
    } finally {
      button.disabled = false;
    }
  });
}
