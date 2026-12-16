(() => {
  if (document.getElementById("digitech-chat-launcher")) return;

  const ORANGE = "#f47b20";
  const WA_URL = "https://wa.me/254701055560";
  const style = document.createElement("style");
  style.textContent = `
    #digitech-chat-launcher{position:fixed;right:18px;bottom:18px;z-index:99999;border:0;border-radius:50px;background:${ORANGE};color:#fff;padding:14px 19px;font-weight:700;box-shadow:0 5px 20px #0003;cursor:pointer}
    #digitech-chat-panel{position:fixed;right:14px;bottom:78px;width:min(380px,calc(100vw - 24px));height:min(570px,calc(100vh - 100px));z-index:99999;background:#fff;border:1px solid #ddd;border-radius:18px;box-shadow:0 10px 35px #0003;display:none;overflow:hidden;font:14px Arial,sans-serif;color:#222}
    #digitech-chat-panel.open{display:flex;flex-direction:column}
    #digitech-chat-head{background:${ORANGE};color:#fff;padding:14px;display:flex;justify-content:space-between;align-items:center}
    #digitech-chat-head button{background:transparent;color:#fff;font-size:25px;padding:0 6px;border:0;cursor:pointer}
    #digitech-chat-messages{padding:13px;overflow:auto;flex:1;background:#f7f7f7}
    .dt-msg{padding:10px 12px;border-radius:13px;margin:7px 0;max-width:89%;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
    .dt-bot{background:#fff;border:1px solid #e5e5e5;margin-right:auto}
    .dt-user{background:#fff0e4;margin-left:auto}
    .dt-contact{display:inline-block;color:#a64c08;font-weight:700;margin:2px 0 7px 4px;text-decoration:underline}
    #digitech-chat-quick{display:flex;gap:6px;flex-wrap:wrap;padding:8px 10px;background:#fff}
    #digitech-chat-quick button{background:#fff;border:1px solid ${ORANGE};color:#9b4a0c;border-radius:18px;padding:7px 10px;font-size:12px;cursor:pointer}
    #digitech-chat-form{display:flex;gap:7px;padding:10px;border-top:1px solid #eee;background:#fff}
    #digitech-chat-input{min-width:0;flex:1;border:1px solid #ccc;border-radius:20px;padding:11px;font-size:14px}
    #digitech-chat-form button{background:${ORANGE};color:#fff;border:0;border-radius:20px;padding:0 16px;cursor:pointer}
    #digitech-chat-form button:disabled,#digitech-chat-quick button:disabled{opacity:.55;cursor:wait}
    #digitech-chat-launcher:focus-visible,#digitech-chat-panel button:focus-visible,#digitech-chat-input:focus-visible{outline:3px solid #222;outline-offset:2px}
  `;
  document.head.appendChild(style);

  const launcher = document.createElement("button");
  launcher.id = "digitech-chat-launcher";
  launcher.type = "button";
  launcher.textContent = "💬 Chat with us";
  launcher.setAttribute("aria-label", "Open DigiTech chat assistant");
  launcher.setAttribute("aria-expanded", "false");

  const panel = document.createElement("section");
  panel.id = "digitech-chat-panel";
  panel.setAttribute("aria-label", "DigiTech chat assistant");
  panel.innerHTML = `
    <div id="digitech-chat-head"><div><strong>DigiTech Assistant</strong><br><small>English & Kiswahili • Ishiara Branch</small></div><button type="button" id="digitech-chat-close" aria-label="Close chat">×</button></div>
    <div id="digitech-chat-messages" aria-live="polite" aria-relevant="additions text"></div>
    <div id="digitech-chat-quick">
      <button type="button" data-q="What are your membership prices?">Gym prices</button>
      <button type="button" data-q="Where are you located?">Location</button>
      <button type="button" data-q="How do I register?">Registration</button>
      <button type="button" data-q="Nisaidie workout ya beginner.">Beginner workout</button>
    </div>
    <form id="digitech-chat-form"><input id="digitech-chat-input" aria-label="Your message" placeholder="Type in English or Kiswahili..." autocomplete="off" maxlength="1000" required><button type="submit">Send</button></form>`;
  document.body.append(launcher, panel);

  const messagesEl = panel.querySelector("#digitech-chat-messages");
  const input = panel.querySelector("#digitech-chat-input");
  const form = panel.querySelector("#digitech-chat-form");
  const sendButton = form.querySelector("button");
  const quickButtons = [...panel.querySelectorAll("[data-q]")];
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

  function addWhatsAppLink() {
    const link = document.createElement("a");
    link.className = "dt-contact";
    link.href = WA_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Chat with DigiTech on WhatsApp";
    messagesEl.appendChild(link);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function localAnswer(question) {
    const q = question.toLowerCase();
    if (/price|fee|cost|bei|malipo|gharama|how much|weekly|monthly|daily/.test(q)) {
      return "DigiTech membership prices:\n• Daily: KSh 100\n• Weekly: KSh 600\n• Monthly: KSh 2,000\n• One-time registration: KSh 400 (separate).\nMembership is paid in advance. We do not offer credit.";
    }
    if (/register|registration|join|jiand|kujiunga|usajili/.test(q)) {
      return "Karibu DigiTech! Registration is KSh 400 once, paid separately from your membership. Choose Daily (KSh 100), Weekly (KSh 600) or Monthly (KSh 2,000). Visit the gym or WhatsApp us to confirm the next steps.";
    }
    if (/where|location|located|address|iko wapi|wapi|mahali/.test(q)) {
      return "We are at Ishiara, Embu County: ten metres from SDA Church gate, Njuguna Building/shop adjacent to Ishiara Police Station.";
    }
    if (/phone|call|whatsapp|contact|namba/.test(q)) {
      return "Call or WhatsApp DigiTech Fitness & Wellness Lab on 0701 055 560.";
    }
    if (/hour|open|close|time|saa ngapi|mnafunga|mnafungua/.test(q)) {
      return "I don't have confirmed opening hours. Please WhatsApp 0701 055 560 to confirm before visiting.";
    }
    if (/workout|exercise|beginner|mazoezi|training/.test(q)) {
      return "Beginner tip: start gently with 5–10 minutes of easy walking, then 2 rounds of 8 chair squats, 8 wall push-ups and 10 standing marches per leg. Rest as needed and stop if you feel pain, dizziness or unusual breathlessness. Ask a coach to guide your form.";
    }
    if (/diet|food|nutrition|chakula|lishe|protein|meal plan|what should i eat/.test(q)) {
      return "Tutapanga lishe kwa vyakula vya kawaida vya nyumbani—si lazima ununue vyakula vya bei ghali au supplements. Tunaweza kutumia vyakula vinavyozoeleka Mbeere, Embu na Kikuyu kama githeri, mukimo, njahi, maharagwe, ndengu, ugali, viazi vitamu, nduma, mihogo, kunde, managu, terere, sukuma wiki, mayai, omena, maziwa au mala, kulingana na vinavyopatikana na unavyopenda.\\n\\nNaweza kusaidia kwa kupunguza mafuta, kuongeza uzito kiafya, kujenga misuli, kutonesha mwili, kukuza misuli ya makalio (bum-bum) au kuimarisha misuli ya sehemu ya chini ya mwili. Kumbuka chakula hakiwezi kuongeza makalio au nyonga pekee; ukuaji wa misuli huhitaji mazoezi ya nguvu na lishe ya kutosha.\\n\\nNiambie lengo lako, vyakula unavyopata kwa urahisi na bajeti yako ya chakula. Nitakupangia milo rahisi kwa vyakula hivyo vya kawaida.";
    }
    return "I can help with membership prices, registration, location and basic fitness questions. The AI connection is not active yet, so for other questions please contact our team on WhatsApp.";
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
    quickButtons.forEach(button => button.disabled = true);
    const pending = say("One moment…", "bot");

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25000);
      let response;
      try {
        response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: history.slice(-12) }),
          signal: controller.signal
        });
      } finally {
        clearTimeout(timeout);
      }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "AI service unavailable");
      pending.textContent = data.reply;
      history.push({ role: "assistant", content: data.reply });
    } catch (error) {
      pending.textContent = localAnswer(clean);
      addWhatsAppLink();
    } finally {
      busy = false;
      sendButton.disabled = false;
      input.disabled = false;
      quickButtons.forEach(button => button.disabled = false);
      input.focus();
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
  }

  function openChat() {
    panel.classList.add("open");
    launcher.setAttribute("aria-expanded", "true");
    if (!messagesEl.children.length) {
      say("Hello! 👋 Welcome to DigiTech Fitness & Wellness Lab, Ishiara Branch. Ask me in English or Kiswahili about membership, registration, location or fitness.", "bot");
    }
    input.focus();
  }
  function closeChat() {
    panel.classList.remove("open");
    launcher.setAttribute("aria-expanded", "false");
    launcher.focus();
  }

  launcher.addEventListener("click", openChat);
  panel.querySelector("#digitech-chat-close").addEventListener("click", closeChat);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && panel.classList.contains("open")) closeChat();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    ask(input.value);
  });
  quickButtons.forEach(button => button.addEventListener("click", () => ask(button.dataset.q)));
})();