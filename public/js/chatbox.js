(() => {
  if (document.getElementById("digitech-chat-launcher")) return;

  const style = document.createElement("style");
  style.textContent = `
    #digitech-chat-launcher{position:fixed;right:20px;bottom:20px;z-index:99999;border:0;border-radius:50px;background:#f47b20;color:#fff;padding:15px 20px;font-weight:700;box-shadow:0 5px 20px #0003;cursor:pointer}
    #digitech-chat-panel{position:fixed;right:18px;bottom:82px;width:min(370px,calc(100vw - 28px));height:min(540px,calc(100vh - 115px));z-index:99999;background:#fff;border:1px solid #ddd;border-radius:18px;box-shadow:0 10px 35px #0003;display:none;overflow:hidden;font:14px Arial,sans-serif;color:#222}
    #digitech-chat-panel.open{display:flex;flex-direction:column}
    #digitech-chat-head{background:#f47b20;color:#fff;padding:15px;display:flex;justify-content:space-between;align-items:center}
    #digitech-chat-head button{background:transparent;color:#fff;font-size:22px;padding:0 5px}
    #digitech-chat-messages{padding:13px;overflow:auto;flex:1;background:#f7f7f7}
    .dt-msg{padding:10px 12px;border-radius:13px;margin:7px 0;max-width:88%;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
    .dt-bot{background:#fff;border:1px solid #e5e5e5;margin-right:auto}
    .dt-user{background:#fff0e4;margin-left:auto}
    #digitech-chat-quick{display:flex;gap:6px;flex-wrap:wrap;padding:8px 10px;background:#fff}
    #digitech-chat-quick button{background:#fff;border:1px solid #f47b20;color:#9b4a0c;border-radius:18px;padding:6px 9px;font-size:12px}
    #digitech-chat-form{display:flex;gap:7px;padding:10px;border-top:1px solid #eee;background:#fff}
    #digitech-chat-input{min-width:0;flex:1;border:1px solid #ccc;border-radius:20px;padding:11px}
    #digitech-chat-form button{background:#f47b20;color:#fff;border:0;border-radius:20px;padding:0 15px}
    #digitech-chat-form button:disabled{opacity:.6;cursor:wait}
  `;
  document.head.appendChild(style);

  const launcher = document.createElement("button");
  launcher.id = "digitech-chat-launcher";
  launcher.type = "button";
  launcher.textContent = "💬 Chat with us";
  launcher.setAttribute("aria-label", "Open DigiTech AI chat assistant");

  const panel = document.createElement("section");
  panel.id = "digitech-chat-panel";
  panel.setAttribute("aria-label", "DigiTech AI chat assistant");
  panel.innerHTML = `
    <div id="digitech-chat-head"><div><strong>DigiTech AI Assistant</strong><br><small>Ask us anything about the gym</small></div><button type="button" id="digitech-chat-close" aria-label="Close chat">×</button></div>
    <div id="digitech-chat-messages" aria-live="polite"></div>
    <div id="digitech-chat-quick">
      <button type="button" data-q="What are your membership prices?">Gym prices</button>
      <button type="button" data-q="Where are you located?">Location</button>
      <button type="button" data-q="How do I register?">Registration</button>
      <button type="button" data-q="Nisaidie kupanga workout ya beginner.">Beginner workout</button>
    </div>
    <form id="digitech-chat-form"><input id="digitech-chat-input" aria-label="Your message" placeholder="Type in English or Kiswahili..." autocomplete="off" maxlength="1000" required><button type="submit">Send</button></form>`;
  document.body.append(launcher, panel);

  const messagesEl = panel.querySelector("#digitech-chat-messages");
  const input = panel.querySelector("#digitech-chat-input");
  const form = panel.querySelector("#digitech-chat-form");
  const sendButton = form.querySelector("button");
  const history = [];
  let busy = false;

  function say(text, who) {
    const bubble = document.createElement("div");
    bubble.className = "dt-msg " + (who === "user" ? "dt-user" : "dt-bot");
    bubble.textContent = text;
    messagesEl.appendChild(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return bubble;
  }

  async function ask(question) {
    const clean = question.trim();
    if (!clean || busy) return;
    say(clean, "user");
    history.push({ role: "user", content: clean });
    input.value = "";
    busy = true;
    sendButton.disabled = true;
    input.disabled = true;
    const pending = say("Thinking…", "bot");

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history.slice(-12) })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The assistant could not reply.");
      pending.textContent = data.reply;
      history.push({ role: "assistant", content: data.reply });
    } catch (error) {
      pending.textContent = error.message + " You can also WhatsApp us: https://wa.me/254701055560";
      history.pop();
    } finally {
      busy = false;
      sendButton.disabled = false;
      input.disabled = false;
      input.focus();
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
  }

  launcher.addEventListener("click", () => {
    panel.classList.add("open");
    if (!messagesEl.children.length) {
      say("Hello! 👋 Welcome to DigiTech Fitness & Wellness Lab, Ishiara Branch. I’m your AI assistant. Ask me in English or Kiswahili about membership, registration, workouts or fitness.", "bot");
    }
    input.focus();
  });
  panel.querySelector("#digitech-chat-close").addEventListener("click", () => panel.classList.remove("open"));
  form.addEventListener("submit", event => {
    event.preventDefault();
    ask(input.value);
  });
  panel.querySelectorAll("[data-q]").forEach(button => {
    button.addEventListener("click", () => ask(button.dataset.q));
  });
})();