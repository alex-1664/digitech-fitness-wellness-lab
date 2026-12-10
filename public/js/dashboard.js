const addForm = document.getElementById("addForm");
window.members = window.members || [];

async function loadMembersFromDatabase() {
  const response = await fetch("/members", { credentials: "same-origin" });
  if (response.status === 401) {
    window.location.replace("/login.html");
    return [];
  }
  if (!response.ok) throw new Error("Could not load members from the database.");
  window.members = await response.json();
  if (typeof window.render === "function") window.render();
  return window.members;
}

if (addForm) {
  loadMembersFromDatabase().catch(error => console.error(error));

  addForm.addEventListener("submit", async event => {
    event.preventDefault();
    const submit = addForm.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;

    const file = document.getElementById("photo")?.files?.[0];
    try {
      let photo = "";
      if (file) {
        if (file.size > 2_500_000) throw new Error("Please choose a photo smaller than 2.5 MB.");
        photo = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error("Could not read the selected photo."));
          reader.readAsDataURL(file);
        });
      }

      const member = {
        name: document.getElementById("name").value.trim(),
        id: document.getElementById("id").value.trim(),
        phone: document.getElementById("phone").value.trim(),
        emergencyName: document.getElementById("emergencyName").value.trim(),
        emergencyPhone: document.getElementById("emergencyPhone").value.trim(),
        weight: Number(document.getElementById("weight").value),
        plan: document.getElementById("plan").value,
        regFee: Number(document.getElementById("regFee").value || 0),
        membershipFee: Number(document.getElementById("membershipFee").value || 0),
        photo
      };

      const response = await fetch("/add-member", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(member)
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401) return window.location.replace("/login.html");
      if (!response.ok) throw new Error(result.error || "Could not save member.");

      window.members = [result.member, ...window.members.filter(item => item.id !== result.member.id)];
      if (typeof window.closeAddModal === "function") window.closeAddModal();
      if (typeof window.render === "function") window.render();
      addForm.reset();
      const smsStatus = result.smsSent
        ? (result.smsMessage || "SMS request accepted by MacraSMS.")
        : (result.smsMessage || "SMS was not sent.");
      alert("SUCCESS: " + result.member.name + " has been registered successfully.\\n\\nMember ID: " + result.member.id + "\\n\\nSMS status: " + smsStatus);
    } catch (error) {
      alert(error.message || "Could not save member.");
    } finally {
      if (submit) submit.disabled = false;
    }
  });
}
