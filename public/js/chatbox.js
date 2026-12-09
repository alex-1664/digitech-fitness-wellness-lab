(() => {
  if (document.getElementById("digitech-chat-launcher")) return;

  const style = document.createElement("style");
  style.textContent = `
    #digitech-chat-launcher{position:fixed;right:20px;bottom:20px;z-index:99999;border:0;border-radius:50px;background:#f47b20;color:#fff;padding:15px 20px;font-weight:700;box-shadow:0 5px 20px #0003;cursor:pointer}
    #digitech-chat-panel{position:fixed;right:18px;bottom:82px;width:min(360px,calc(100vw - 28px));height: min(510px,calc(100vh - 115px));z-index:99999;background:#fff;border:1px solid #ddd;border-radius:18px;box-shadow:0 10px 35px #0003;display:none;overflow:hidden;font:14px Arial,sans-serif;color:#222}
    #digitech-chat-panel.open{display:flex;flex-direction:column}
    #digitech-chat-head{background:#f47b20;color:#fff;padding:15px;display:flex;justify-content:space-between;align-items:center}
    #digitech-chat-head button{background:transparent;color:#fff;font-size:22px;padding:0 5px}
    #digitech-chat-messages{padding:13px;overflow:auto;flex:1;background:#f7f7f7}
    .dt-msg{padding:10px 12px;border-radius:13px;margin:7px 0;max-width:88%;line-height:1.4;white-space:pre-wrap}
    .dt-bot{background:#fff;border:1px solid #e5e5e5;margin-right:auto}
    .dt-user{background:#fff0e4;margin-left:auto}
    #digitech-chat-quick{display:flex;gap:6px;flex-wrap:wrap;padding:8px 10px;background:#fff}
    #digitech-chat-quick button{background:#fff;border:1px solid #f47b20;color:#9b4a0c;border-radius:18px;padding:6px 9px;font-size:12px}
    #digitech-chat-form{display:flex;gap:7px;padding:10px;border-top:1px solid #eee;background:#fff}
    #digitech-chat-input{min-width:0;flex:1;border:1px solid #ccc;border-radius:20px;padding:11px}
    #digitech-chat-form button{background:#f47b20;color:#fff;border:0;border-radius:20px;padding:0 15px}
  `;
  document.head.appendChild(style);

  const launcher = document.createElement("button");
  launcher.id = "digitech-chat-launcher";
  launcher.type = "button";
  launcher.textContent = "💬 Chat with us";
  launcher.setAttribute("aria-label", "Open DigiTech chat assistant");
  const panel = document.createElement("section");
  panel.id = "digitech-chat-panel";
  panel.setAttribute("aria-label", "DigiTech chat assistant");
  panel.innerHTML = `
    <div id="digitech-chat-head"><div><strong>DigiTech Fitness Assistant</strong><br><small>Here to help you get started</small></div><button type="button" id="digitech-chat-close" aria-label="Close chat">×</button></div>
    <div id="digitech-chat-messages" aria-live="polite"></div>
    <div id="digitech-chat-quick">
      <button type="button" data-q="What are your prices?">Gym prices</button>
      <button type="button" data-q="Where are you located?">Location</button>
      <button type="button" data-q="How do I register?">Registration</button>
      <button type="button" data-q="What are your opening hours?">Opening hours</button>
    </div>
    <form id="digitech-chat-form"><input id="digitech-chat-input" aria-label="Your message" placeholder="Type your question..." autocomplete="off" required><button type="submit">Send</button></form>`;
  document.body.append(launcher, panel);

  const messages = panel.querySelector("#digitech-chat-messages");
  const input = panel.querySelector("#digitech-chat-input");
  function say(text, who) {
    const bubble = document.createElement("div");
    bubble.className = "dt-msg " + (who === "user" ? "dt-user" : "dt-bot");
    bubble.textContent = text;
    messages.appendChild(bubble);
    messages.scrollTop = messages.scrollHeight;
  }
  function answer(question) {
    const q = question.toLowerCase();
    if (/price|cost|fee|pay|weekly|monthly|daily/.test(q))
      return "Our gym rates are:\n• Daily: KSh 100\n• Weekly: KSh 600\n• Monthly: KSh 2,000\n• Registration: KSh 400 (separate).\nMembership is paid in advance.";
    if (/where|location|address|find you|directions/.test(q))
      return "We are at Ishiara, ten metres from SDA Church gate, Njuguna Building/shop adjacent to Ishiara Police Station.";
    if (/register|join|membership|sign up/.test(q))
      return "Welcome! Visit DigiTech Fitness & Wellness Lab, Ishiara Branch, or WhatsApp us on 0701 055 560 to get help registering.";
    if (/hour|open|close|time/.test(q))
      return "Please WhatsApp us on 0701 055 560 to confirm today's opening hours.";
    if (/workout|training|exercise|coach|trainer/.test(q))
      return "We can help with fitness, strength, toning and workout guidance. Visit the gym or WhatsApp 0701 055 560 to speak with our team.";
    if (/whatsapp|contact|phone|call/.test(q))
      return "You can reach DigiTech Fitness & Wellness Lab on 0701 055 560. WhatsApp us here: https://wa.me/254701055560";
    if (/hello|hi|hey|habari/.test(q))
      return "Hello! Welcome to DigiTech Fitness & Wellness Lab, Ishiara Branch. Ask me about prices, registration, location or workouts.";
    return "Thanks for your message. I can help with gym prices, registration, location and general fitness questions. For anything else, WhatsApp our team on 0701 055 560: https://wa.me/254701055560";
  }
  function submitQuestion(question) {
    const clean = question.trim();
    if (!clean) return;
    say(clean, "user");
    say(answer(clean), "bot");
  }
  launcher.addEventListener("click", () => {
    panel.classList.add("open");
    if (!messages.children.length) say("Hello! 👋 Welcome to DigiTech Fitness & Wellness Lab. How can I help you today?", "bot");
    input.focus();
  });
  panel.querySelector("#digitech-chat-close").addEventListener("click", () => panel.classList.remove("open"));
  panel.querySelector("#digitech-chat-form").addEventListener("submit", e => {
    e.preventDefault(); submitQuestion(input.value); input.value = ""; input.focus();
  });
  panel.querySelectorAll("[data-q]").forEach(button => button.addEventListener("click", () => submitQuestion(button.dataset.q)));
})();