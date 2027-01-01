/* Aafaq AI 1.0 - Frontend Application Controller */
const STORAGE_KEYS = {
  chats: "aafaq_chats_v1",
  activeChatId: "aafaq_active_chat_v1",
  knowledge: "aafaq_knowledge_v1",
  proposals: "aafaq_proposals_v1",
  settings: "aafaq_settings_v1",
  usage: "aafaq_session_usage_v1"
};

const RESEARCH_STARTERS = [
  { title: "Physics", prompt: "Explain how orbital mechanics determine delta-v requirements for transferring from Low Earth Orbit to a lunar orbit." },
  { title: "Mathematics", prompt: "Break down how PID control equations stabilize an inverted pendulum robot step by step." },
  { title: "Astronomy", prompt: "Explain the life cycle of stars and how heavy elements are formed for future rocky planets." },
  { title: "Computer Science & AI", prompt: "Explain the difference between transformer inference and model training in simple terms." },
  { title: "Robotics", prompt: "Analyze the key engineering trade-offs between legged robots and wheeled rovers for uneven regolith." },
  { title: "Energy Systems", prompt: "Compare solar photovoltaic arrays vs. closed Brayton cycle solar thermal systems for space power." },
  { title: "Materials Science", prompt: "Explain why hydrogen-rich materials are useful against galactic cosmic ray secondary radiation." },
  { title: "Space Science", prompt: "Explain the difference between microgravity in orbit and true zero-gravity." }
];

const CIVILIZATION_TOPICS = [
  { title: "Artificial Gravity", desc: "Centripetal acceleration, radius vs RPM comfort limits" },
  { title: "Rotating Space Habitats", desc: "O'Neill cylinders, Stanford torus structural stresses" },
  { title: "Space Stations", desc: "Modular docking, orbital station-keeping & attitude control" },
  { title: "Solar Energy Systems", desc: "High-efficiency arrays, orbital power beaming trade-offs" },
  { title: "Robotic Construction", desc: "Teleoperated & supervised assembly trusses in vacuum" },
  { title: "Autonomous Factories", desc: "In-space microgravity manufacturing quality control" },
  { title: "Space Mining", desc: "Asteroid & lunar regolith excavation & beneficiation" },
  { title: "Radiation Shielding", desc: "GCR & solar particle event mass vs active shielding" },
  { title: "Water Recycling", desc: "Closed-loop vapor compression distillation stages" },
  { title: "Oxygen Production", desc: "Sabatier reactors, electrolysis & regolith oxygen extraction" },
  { title: "Food Production", desc: "Hydroponics, aeroponics, LED spectrum efficiency" },
  { title: "Space Manufacturing", desc: "3D printing structures & optical fibers in orbit" },
  { title: "Robot Maintenance", desc: "Modular self-diagnostics & repair-bot workflows" },
  { title: "Long-Term Habitat Management", desc: "Human-supervised telemetry & redundancy loops" }
];

const DEFAULT_PROPOSALS = [
  {
    id: "prop-v1-1",
    change: "Add Structured Citation & Uncertainty Verification Checklist (v1.1 Candidate)",
    reason: "Helps beginners verify whether an AI claim is established science vs. hypothesis.",
    benefits: "Clearer scientific transparency and easier note-saving into Knowledge Library.",
    risks: "Slightly longer research responses on small mobile screens.",
    estimatedCost: "$0.00 (prompt & UI update only, uses existing free-tier Gemini quota).",
    testingResults: "Pending human review & mobile viewport check.",
    status: "pending"
  },
  {
    id: "prop-v1-2",
    change: "Enable Optional Document Text Extraction (Local Client-Side Only)",
    reason: "Allows researchers to paste or inspect plain-text notes without uploading files to paid storage.",
    benefits: "Better research summarization workflow with zero server storage costs.",
    risks: "Large texts could consume free-tier input token limits quickly.",
    estimatedCost: "$0.00 infrastructure; consumes standard Gemini input tokens.",
    testingResults: "Design draft only — not implemented in v1.0.",
    status: "pending"
  }
];

const state = {
  currentPage: "home",
  chats: [],
  activeChatId: null,
  knowledge: [],
  proposals: [],
  settings: { defaultMode: "general" },
  usage: { promptTokens: 0, outputTokens: 0 },
  serverHealth: { aiConfigured: false, mode: "checking" },
  isStreaming: false,
  abortController: null
};

// Safe Storage Helpers
function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    showToast("Browser storage is full or unavailable.");
  }
}

// XSS-Safe Text + Lightweight Markdown Formatter
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatMessageSafe(rawText) {
  const escaped = escapeHtml(rawText || "");
  // Code blocks ```...```
  let html = escaped.replace(/```([\s\S]*?)```/g, (_, code) => `<pre><code>${code.trim()}</code></pre>`);
  // Inline code `...`
  html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  // Bold **...**
  html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  // Safe https links only
  html = html.replace(/https:\/\/[^\s<)]+/g, (url) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#22d3ee">${url}</a>`;
  });
  return html.replace(/\n/g, "<br>");
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), 2600);
}

// Navigation across all 8 pages
function navigateTo(pageName) {
  state.currentPage = pageName;
  document.querySelectorAll(".page").forEach((p) => p.classList.remove("active"));
  const target = document.getElementById(`page-${pageName}`);
  if (target) target.classList.add("active");

  document.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.nav === pageName);
  });

  closeMoreSheet();
  if (pageName === "home") renderHome();
  if (pageName === "chat") renderChat();
  if (pageName === "knowledge") renderKnowledge();
  if (pageName === "development") renderProposals();
  if (pageName === "settings") renderSettings();
}

function openMoreSheet() {
  document.getElementById("moreSheetBackdrop").classList.remove("hidden");
}
function closeMoreSheet() {
  document.getElementById("moreSheetBackdrop").classList.add("hidden");
}

// Chat Management
function createNewChat(mode = state.settings.defaultMode || "general", title = "New Conversation") {
  const chat = {
    id: "chat-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
    title,
    mode,
    updatedAt: Date.now(),
    messages: []
  };
  state.chats.unshift(chat);
  state.activeChatId = chat.id;
  saveJson(STORAGE_KEYS.chats, state.chats);
  saveJson(STORAGE_KEYS.activeChatId, state.activeChatId);
  return chat;
}

function getActiveChat() {
  let chat = state.chats.find((c) => c.id === state.activeChatId);
  if (!chat) {
    chat = state.chats[0] || createNewChat();
    state.activeChatId = chat.id;
    saveJson(STORAGE_KEYS.activeChatId, state.activeChatId);
  }
  return chat;
}

function renderHome() {
  const container = document.getElementById("homeRecentChats");
  const recent = state.chats.filter((c) => c.messages.length > 0).slice(0, 4);
  if (recent.length === 0) {
    container.innerHTML = `<div class="panel muted">No recent conversations yet. Tap <strong>Start New Chat</strong> above to begin!</div>`;
    return;
  }
  container.innerHTML = recent
    .map((c) => `
      <div class="recent-item" data-open-chat="${escapeHtml(c.id)}">
        <div>
          <strong>${escapeHtml(c.title)}</strong>
          <div><small>${escapeHtml(c.mode.toUpperCase())} · ${c.messages.length} messages</small></div>
        </div>
        <span>→</span>
      </div>
    `)
    .join("");

  container.querySelectorAll("[data-open-chat]").forEach((el) => {
    el.addEventListener("click", () => {
      state.activeChatId = el.dataset.openChat;
      saveJson(STORAGE_KEYS.activeChatId, state.activeChatId);
      navigateTo("chat");
    });
  });
}

function renderChat() {
  const chat = getActiveChat();
  document.getElementById("activeChatTitle").textContent = chat.title;
  document.getElementById("chatModeSelect").value = chat.mode || "general";
  document.getElementById("knowledgeCountInline").textContent = String(state.knowledge.length);
  updateQuotaDisplay();

  const msgBox = document.getElementById("chatMessages");
  if (chat.messages.length === 0) {
    msgBox.innerHTML = `
      <div class="msg-row model">
        <div class="msg-bubble">
          <strong>Aafaq AI 1.0 (${escapeHtml(chat.mode)})</strong><br>
          Hello! Ask me anything in <strong>English, اردو, Roman Urdu, or हिन्दी</strong>. I will explain clearly and honestly distinguish facts from hypotheses.
        </div>
      </div>
    `;
  } else {
    msgBox.innerHTML = chat.messages
      .map((m, idx) => {
        const isUser = m.role === "user";
        const errClass = m.isError ? "error-bubble" : "";
        return `
          <div class="msg-row ${isUser ? "user" : "model"}">
            <div class="msg-bubble ${errClass}">
              ${formatMessageSafe(m.text)}
              ${m.streaming ? '<span class="typing-dots"></span>' : ""}
            </div>
            ${!m.streaming ? `
              <div class="msg-actions">
                <button class="msg-action-btn" data-copy-msg="${idx}">Copy</button>
                ${!isUser && !m.isError ? `<button class="msg-action-btn" data-save-note="${idx}">Save to Knowledge</button>` : ""}
              </div>` : ""}
          </div>
        `;
      })
      .join("");

    msgBox.querySelectorAll("[data-copy-msg]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const msg = chat.messages[Number(btn.dataset.copyMsg)];
        if (!msg) return;
        try {
          await navigator.clipboard.writeText(msg.text);
          showToast("Copied response to clipboard.");
        } catch {
          showToast("Copy unavailable on this browser.");
        }
      });
    });

    msgBox.querySelectorAll("[data-save-note]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const msg = chat.messages[Number(btn.dataset.saveNote)];
        if (!msg) return;
        state.knowledge.unshift({
          id: "note-" + Date.now(),
          title: `Saved from: ${chat.title.slice(0, 50)}`,
          tag: chat.mode === "civilization" ? "Space Civilization" : "Science & Physics",
          content: msg.text.slice(0, 1200),
          createdAt: new Date().toLocaleDateString()
        });
        saveJson(STORAGE_KEYS.knowledge, state.knowledge);
        document.getElementById("knowledgeCountInline").textContent = String(state.knowledge.length);
        showToast("Saved note to Knowledge Library.");
      });
    });
  }

  msgBox.scrollTop = msgBox.scrollHeight;
  renderHistoryDrawer();
}

function renderHistoryDrawer() {
  const list = document.getElementById("chatHistoryList");
  if (state.chats.length === 0) {
    list.innerHTML = `<p class="muted">No saved conversations.</p>`;
    return;
  }
  list.innerHTML = state.chats
    .map((c) => `
      <div class="history-item ${c.id === state.activeChatId ? "active" : ""}">
        <div class="history-item-title" data-select-chat="${escapeHtml(c.id)}">${escapeHtml(c.title)}</div>
        <div class="history-item-btns">
          <button class="btn btn-xs btn-outline" data-rename-chat="${escapeHtml(c.id)}">Rename</button>
          <button class="btn btn-xs btn-danger" data-delete-chat="${escapeHtml(c.id)}">Delete</button>
        </div>
      </div>
    `)
    .join("");

  list.querySelectorAll("[data-select-chat]").forEach((el) => {
    el.addEventListener("click", () => {
      state.activeChatId = el.dataset.selectChat;
      saveJson(STORAGE_KEYS.activeChatId, state.activeChatId);
      document.getElementById("chatHistoryDrawer").classList.add("hidden");
      renderChat();
    });
  });

  list.querySelectorAll("[data-rename-chat]").forEach((el) => {
    el.addEventListener("click", () => {
      const chat = state.chats.find((c) => c.id === el.dataset.renameChat);
      if (!chat) return;
      const next = prompt("Enter new conversation title:", chat.title);
      if (next && next.trim()) {
        chat.title = next.trim().slice(0, 60);
        saveJson(STORAGE_KEYS.chats, state.chats);
        renderChat();
      }
    });
  });

  list.querySelectorAll("[data-delete-chat]").forEach((el) => {
    el.addEventListener("click", () => {
      state.chats = state.chats.filter((c) => c.id !== el.dataset.deleteChat);
      if (state.activeChatId === el.dataset.deleteChat) {
        state.activeChatId = state.chats[0]?.id || null;
      }
      saveJson(STORAGE_KEYS.chats, state.chats);
      renderChat();
    });
  });
}

function updateQuotaDisplay() {
  const total = state.usage.promptTokens + state.usage.outputTokens;
  document.getElementById("sessionQuotaInfo").textContent = `Free Tier · ${total.toLocaleString()} tokens this session`;
}

// Real Server-Side Streaming Chat Send
async function sendMessage(textOverride = null, forcedMode = null) {
  if (state.isStreaming) return;
  const input = document.getElementById("chatInput");
  const rawText = (textOverride !== null ? textOverride : input.value).trim();
  if (!rawText) return;

  const chat = getActiveChat();
  if (forcedMode) chat.mode = forcedMode;

  if (chat.messages.length === 0 && chat.title === "New Conversation") {
    chat.title = rawText.slice(0, 42) + (rawText.length > 42 ? "..." : "");
  }

  // Remove any trailing failed message before retrying/sending
  if (chat.messages.length > 0 && chat.messages[chat.messages.length - 1].isError) {
    chat.messages.pop();
  }

  if (textOverride === null) {
    input.value = "";
    input.style.height = "auto";
  }

  // Only push user turn if not an exact retry of the last user turn
  const lastMsg = chat.messages[chat.messages.length - 1];
  if (!lastMsg || lastMsg.role !== "user" || lastMsg.text !== rawText) {
    chat.messages.push({ role: "user", text: rawText });
  }

  const assistantMsg = { role: "model", text: "", streaming: true, isError: false };
  chat.messages.push(assistantMsg);
  chat.updatedAt = Date.now();
  saveJson(STORAGE_KEYS.chats, state.chats);

  state.isStreaming = true;
  state.abortController = new AbortController();
  document.getElementById("stopGenBtn").classList.remove("hidden");
  document.getElementById("retryBtn").classList.add("hidden");
  document.getElementById("sendBtn").disabled = true;
  renderChat();

  const useKnowledge = document.getElementById("useKnowledgeToggle").checked;
  const knowledgeContext = useKnowledge && state.knowledge.length > 0
    ? state.knowledge.slice(0, 8).map((n) => `[${n.tag}] ${n.title}: ${n.content}`).join("\n")
    : "";

  const payloadMessages = chat.messages
    .slice(0, -1)
    .filter((m) => !m.isError && m.text.trim().length > 0)
    .map((m) => ({ role: m.role, text: m.text }));

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: payloadMessages,
        mode: chat.mode,
        knowledgeContext
      }),
      signal: state.abortController.signal
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData.error || `Server error (${response.status})`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split("\n\n");
      buffer = events.pop() || "";

      for (const evt of events) {
        const line = evt.split("\n").find((l) => l.startsWith("data: "));
        if (!line) continue;
        const data = JSON.parse(line.slice(6));
        if (data.type === "chunk" && data.text) {
          assistantMsg.text += data.text;
          renderChat();
        } else if (data.type === "usage") {
          state.usage.promptTokens += data.promptTokens || 0;
          state.usage.outputTokens += data.outputTokens || 0;
          saveJson(STORAGE_KEYS.usage, state.usage);
          updateQuotaDisplay();
        } else if (data.type === "error") {
          throw new Error(data.message || "AI stream error");
        }
      }
    }

    if (!assistantMsg.text.trim()) {
      assistantMsg.text = "No response text was received. Please tap Retry.";
      assistantMsg.isError = true;
      document.getElementById("retryBtn").classList.remove("hidden");
    }
  } catch (err) {
    if (err.name === "AbortError") {
      assistantMsg.text = assistantMsg.text
        ? assistantMsg.text + "\n\n[Generation stopped by user]"
        : "[Generation stopped by user]";
    } else {
      assistantMsg.text = `⚠️ ${err.message || "Unable to connect to Aafaq AI server."}`;
      assistantMsg.isError = true;
      document.getElementById("retryBtn").classList.remove("hidden");
    }
  } finally {
    assistantMsg.streaming = false;
    state.isStreaming = false;
    state.abortController = null;
    document.getElementById("stopGenBtn").classList.add("hidden");
    document.getElementById("sendBtn").disabled = false;
    saveJson(STORAGE_KEYS.chats, state.chats);
    renderChat();
  }
}

// Knowledge Library
function renderKnowledge() {
  const query = (document.getElementById("knowledgeSearchInput").value || "").trim().toLowerCase();
  const list = document.getElementById("knowledgeList");
  const filtered = state.knowledge.filter((n) =>
    !query ||
    n.title.toLowerCase().includes(query) ||
    n.tag.toLowerCase().includes(query) ||
    n.content.toLowerCase().includes(query)
  );

  if (filtered.length === 0) {
    list.innerHTML = `<p class="muted">No matching knowledge notes yet. Add a research note above or save one from AI Chat.</p>`;
    return;
  }

  list.innerHTML = filtered
    .map((n) => `
      <div class="knowledge-card">
        <span class="tag-pill">${escapeHtml(n.tag)}</span>
        <h4>${escapeHtml(n.title)}</h4>
        <p class="muted" style="margin:6px 0">${formatMessageSafe(n.content)}</p>
        <div class="btn-row">
          <button class="btn btn-xs btn-secondary" data-ask-note="${escapeHtml(n.id)}">Discuss with AI</button>
          <button class="btn btn-xs btn-danger" data-del-note="${escapeHtml(n.id)}">Delete</button>
        </div>
      </div>
    `)
    .join("");

  list.querySelectorAll("[data-ask-note]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const note = state.knowledge.find((x) => x.id === btn.dataset.askNote);
      if (!note) return;
      createNewChat("research", note.title.slice(0, 40));
      navigateTo("chat");
      sendMessage(`Based on this saved note ("${note.title}"):\n${note.content}\n\nPlease summarize key principles, identify unanswered questions, and suggest next research directions.`, "research");
    });
  });

  list.querySelectorAll("[data-del-note]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.knowledge = state.knowledge.filter((x) => x.id !== btn.dataset.delNote);
      saveJson(STORAGE_KEYS.knowledge, state.knowledge);
      renderKnowledge();
    });
  });
}

// Human Approval Proposals
function renderProposals() {
  const container = document.getElementById("proposalsList");
  container.innerHTML = state.proposals
    .map((p) => {
      const badgeColor =
        p.status === "approved" ? "color:#6ee7b7" :
        p.status === "rejected" ? "color:#fca5a5" : "color:#fde68a";
      return `
        <div class="proposal-card">
          <div class="section-header">
            <strong>${escapeHtml(p.change)}</strong>
            <span style="font-size:0.78rem;font-weight:700;${badgeColor}">${escapeHtml(p.status.toUpperCase())}</span>
          </div>
          <div class="proposal-field"><strong>1. Proposed Change:</strong> ${escapeHtml(p.change)}</div>
          <div class="proposal-field"><strong>2. Reason:</strong> ${escapeHtml(p.reason)}</div>
          <div class="proposal-field"><strong>3. Expected Benefits:</strong> ${escapeHtml(p.benefits)}</div>
          <div class="proposal-field"><strong>4. Possible Risks:</strong> ${escapeHtml(p.risks)}</div>
          <div class="proposal-field"><strong>5. Estimated Costs:</strong> ${escapeHtml(p.estimatedCost)}</div>
          <div class="proposal-field"><strong>6. Testing Results:</strong> ${escapeHtml(p.testingResults)}</div>
          <div class="proposal-actions">
            <button class="btn btn-xs btn-success" data-approve="${escapeHtml(p.id)}">✓ Approve Proposal</button>
            <button class="btn btn-xs btn-danger" data-reject="${escapeHtml(p.id)}">✕ Reject Proposal</button>
          </div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll("[data-approve]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = state.proposals.find((x) => x.id === btn.dataset.approve);
      if (!p) return;
      p.status = "approved";
      p.testingResults = "Human founder marked APPROVED for manual deployment review.";
      saveJson(STORAGE_KEYS.proposals, state.proposals);
      renderProposals();
      showToast("Proposal approved (production remains unchanged until you deploy).");
    });
  });

  container.querySelectorAll("[data-reject]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = state.proposals.find((x) => x.id === btn.dataset.reject);
      if (!p) return;
      p.status = "rejected";
      saveJson(STORAGE_KEYS.proposals, state.proposals);
      renderProposals();
      showToast("Proposal rejected.");
    });
  });
}

// Settings & Health Check
async function checkServerHealth() {
  const pill = document.getElementById("serverStatusPill");
  const dot = document.getElementById("mobileStatusDot");
  const banner = document.getElementById("limitedModeBanner");
  const box = document.getElementById("settingsServerBox");

  try {
    const res = await fetch("/api/health");
    const data = await res.json();
    state.serverHealth = data;

    if (data.aiConfigured) {
      pill.textContent = "🟢 Gemini API Connected (Free Tier)";
      dot.className = "status-dot connected";
      banner.classList.add("hidden");
      box.innerHTML = `<strong>Connected:</strong> ${escapeHtml(data.message)}<br>Free-tier fallback models: <code>${escapeHtml((data.freeTierModels || []).join(", "))}</code>`;
    } else {
      pill.textContent = "🟡 Limited Testing Mode (No Server Key)";
      dot.className = "status-dot limited";
      banner.classList.remove("hidden");
      box.innerHTML = `<strong>Limited Testing Mode:</strong> ${escapeHtml(data.message)}`;
    }
  } catch {
    pill.textContent = "🔴 Server Unreachable";
    dot.className = "status-dot";
    box.textContent = "Could not reach /api/health. Run via Node server or Vercel.";
  }
}

function renderSettings() {
  document.getElementById("defaultModeSelect").value = state.settings.defaultMode || "general";
  document.getElementById("statPromptTokens").textContent = state.usage.promptTokens.toLocaleString();
  document.getElementById("statOutputTokens").textContent = state.usage.outputTokens.toLocaleString();
  const estPaid = (state.usage.promptTokens * 0.75 + state.usage.outputTokens * 3.75) / 1_000_000;
  document.getElementById("estimatedPaidRef").textContent =
    `Theoretical pay-as-you-go reference (if billing were enabled manually): ~$${estPaid.toFixed(5)} USD`;
}

// Voice Input Setup (only active if supported by browser)
function setupVoiceInput() {
  const voiceBtn = document.getElementById("voiceInputBtn");
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    voiceBtn.title = "Voice input not supported in this browser (Coming Later)";
    voiceBtn.style.opacity = "0.45";
    voiceBtn.addEventListener("click", () => {
      showToast("Voice input is not supported in this browser yet (Coming Later).");
    });
    return;
  }
  const recognition = new SpeechRec();
  recognition.interimResults = false;
  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || "";
    const input = document.getElementById("chatInput");
    input.value = (input.value + " " + transcript).trim();
    showToast("Voice captured.");
  };
  recognition.onerror = () => showToast("Voice capture unavailable or denied.");
  voiceBtn.addEventListener("click", () => {
    try {
      recognition.start();
      showToast("Listening...");
    } catch {
      showToast("Voice input busy.");
    }
  });
}

// Initialize App
function init() {
  state.chats = loadJson(STORAGE_KEYS.chats, []);
  state.activeChatId = loadJson(STORAGE_KEYS.activeChatId, null);
  state.knowledge = loadJson(STORAGE_KEYS.knowledge, []);
  state.proposals = loadJson(STORAGE_KEYS.proposals, DEFAULT_PROPOSALS);
  state.settings = loadJson(STORAGE_KEYS.settings, { defaultMode: "general" });
  state.usage = loadJson(STORAGE_KEYS.usage, { promptTokens: 0, outputTokens: 0 });

  // Navigation listeners
  document.querySelectorAll("[data-nav], [data-nav-trigger]").forEach((el) => {
    el.addEventListener("click", () => {
      navigateTo(el.dataset.nav || el.dataset.navTrigger);
    });
  });

  document.getElementById("openSettingsBtn").addEventListener("click", () => navigateTo("settings"));
  document.getElementById("openMoreMenuBtn").addEventListener("click", openMoreSheet);
  document.getElementById("closeMoreMenuBtn").addEventListener("click", closeMoreSheet);
  document.getElementById("moreSheetBackdrop").addEventListener("click", (e) => {
    if (e.target.id === "moreSheetBackdrop") closeMoreSheet();
  });

  // Home Buttons
  document.getElementById("homeStartChatBtn").addEventListener("click", () => {
    createNewChat(state.settings.defaultMode || "general");
    navigateTo("chat");
  });
  document.getElementById("homeRoboticsBtn").addEventListener("click", () => {
    createNewChat("civilization", "Robotics Research");
    navigateTo("chat");
    sendMessage("Help me explore Robotics Research: what are the key engineering stages to build a reliable modular service robot for extreme environments?", "civilization");
  });

  // Chat Controls
  document.getElementById("chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    sendMessage();
  });

  const chatInput = document.getElementById("chatInput");
  chatInput.addEventListener("input", () => {
    chatInput.style.height = "auto";
    chatInput.style.height = Math.min(chatInput.scrollHeight, 110) + "px";
  });
  chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  document.getElementById("clearInputBtn").addEventListener("click", () => {
    chatInput.value = "";
    chatInput.style.height = "auto";
  });
  document.getElementById("stopGenBtn").addEventListener("click", () => {
    state.abortController?.abort();
  });
  document.getElementById("retryBtn").addEventListener("click", () => {
    const chat = getActiveChat();
    const lastUser = [...chat.messages].reverse().find((m) => m.role === "user");
    if (lastUser) sendMessage(lastUser.text);
  });

  document.getElementById("chatModeSelect").addEventListener("change", (e) => {
    const chat = getActiveChat();
    chat.mode = e.target.value;
    saveJson(STORAGE_KEYS.chats, state.chats);
  });

  document.getElementById("newChatBtn").addEventListener("click", () => {
    createNewChat(state.settings.defaultMode || "general");
    renderChat();
  });

  document.getElementById("clearChatBtn").addEventListener("click", () => {
    const chat = getActiveChat();
    chat.messages = [];
    saveJson(STORAGE_KEYS.chats, state.chats);
    renderChat();
  });

  document.getElementById("exportChatBtn").addEventListener("click", () => {
    const chat = getActiveChat();
    const blob = new Blob([JSON.stringify(chat, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${chat.title.replace(/[^a-z0-9]/gi, "_").toLowerCase() || "aafaq_chat"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById("toggleHistoryBtn").addEventListener("click", () => {
    document.getElementById("chatHistoryDrawer").classList.toggle("hidden");
  });
  document.getElementById("closeHistoryBtn").addEventListener("click", () => {
    document.getElementById("chatHistoryDrawer").classList.add("hidden");
  });
  document.getElementById("clearAllChatsBtn").addEventListener("click", () => {
    if (!confirm("Delete all local conversation history?")) return;
    state.chats = [];
    state.activeChatId = null;
    createNewChat();
    renderChat();
  });

  // Populate Research Mode Starters
  const rGrid = document.getElementById("researchTopicsGrid");
  rGrid.innerHTML = RESEARCH_STARTERS.map((t, i) => `
    <button class="topic-chip-btn" data-rstarter="${i}">
      <span>${escapeHtml(t.title)}</span>
      <small>Tap for 8-step research</small>
    </button>
  `).join("");
  rGrid.querySelectorAll("[data-rstarter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = RESEARCH_STARTERS[Number(btn.dataset.rstarter)];
      createNewChat("research", `${item.title} Research`);
      navigateTo("chat");
      sendMessage(item.prompt, "research");
    });
  });

  document.getElementById("launchResearchBtn").addEventListener("click", () => {
    const field = document.getElementById("researchFieldSelect").value;
    const problem = document.getElementById("researchProblemInput").value.trim();
    if (!problem) return showToast("Please describe your research problem first.");
    document.getElementById("researchProblemInput").value = "";
    createNewChat("research", `${field}: ${problem.slice(0, 30)}`);
    navigateTo("chat");
    sendMessage(`Discipline: ${field}\nResearch Question: ${problem}`, "research");
  });

  // Populate Future Civilization Topics
  const cGrid = document.getElementById("civilizationTopicsGrid");
  cGrid.innerHTML = CIVILIZATION_TOPICS.map((t, i) => `
    <button class="topic-chip-btn" data-civ="${i}">
      <span>${escapeHtml(t.title)}</span>
      <small>${escapeHtml(t.desc)}</small>
    </button>
  `).join("");
  cGrid.querySelectorAll("[data-civ]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = CIVILIZATION_TOPICS[Number(btn.dataset.civ)];
      createNewChat("civilization", item.title);
      navigateTo("chat");
      sendMessage(`Let's research "${item.title}" for future space habitats. Break the engineering path into realistic stages, physical limits, and near-term Earth/orbital experiments.`, "civilization");
    });
  });

  // Knowledge Library Handlers
  document.getElementById("saveNoteBtn").addEventListener("click", () => {
    const title = document.getElementById("noteTitleInput").value.trim();
    const tag = document.getElementById("noteTagSelect").value;
    const content = document.getElementById("noteContentInput").value.trim();
    if (!title || !content) return showToast("Please enter both a title and note content.");
    state.knowledge.unshift({
      id: "note-" + Date.now(),
      title,
      tag,
      content,
      createdAt: new Date().toLocaleDateString()
    });
    saveJson(STORAGE_KEYS.knowledge, state.knowledge);
    document.getElementById("noteTitleInput").value = "";
    document.getElementById("noteContentInput").value = "";
    renderKnowledge();
    showToast("Note saved locally.");
  });
  document.getElementById("knowledgeSearchInput").addEventListener("input", renderKnowledge);
  document.getElementById("analyzeKnowledgeBtn").addEventListener("click", () => {
    if (state.knowledge.length === 0) return showToast("Save at least one note first.");
    const summaryInput = state.knowledge.slice(0, 6).map((n) => `- [${n.tag}] ${n.title}: ${n.content}`).join("\n");
    createNewChat("research", "Knowledge Synthesis");
    navigateTo("chat");
    sendMessage(`Review my saved Knowledge Library notes below, summarize key themes, identify unanswered scientific/engineering questions, and suggest useful research directions:\n\n${summaryInput}`, "research");
  });

  // AI Development Advisor
  document.getElementById("draftProposalAiBtn").addEventListener("click", () => {
    createNewChat("development", "Proposed Feature Review");
    navigateTo("chat");
    sendMessage("Analyze Aafaq AI 1.0 as a mobile-first educational & scientific assistant. Suggest one realistic v1.1 improvement formatted with: 1. Proposed change, 2. Reason, 3. Expected benefits, 4. Possible risks, 5. Estimated costs ($0 free-tier friendly), 6. Required testing steps before human approval.", "development");
  });

  // Settings Handlers
  document.getElementById("recheckHealthBtn").addEventListener("click", checkServerHealth);
  document.getElementById("defaultModeSelect").addEventListener("change", (e) => {
    state.settings.defaultMode = e.target.value;
    saveJson(STORAGE_KEYS.settings, state.settings);
    showToast("Default mode updated.");
  });
  document.getElementById("exportAllDataBtn").addEventListener("click", () => {
    const dump = {
      chats: state.chats,
      knowledge: state.knowledge,
      proposals: state.proposals,
      settings: state.settings
    };
    const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "aafaq-ai-backup.json";
    a.click();
    URL.revokeObjectURL(url);
  });
  document.getElementById("wipeLocalDataBtn").addEventListener("click", () => {
    if (!confirm("Erase all local chats, saved knowledge notes, and approval logs?")) return;
    Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
    location.reload();
  });

  setupVoiceInput();
  renderHome();
  checkServerHealth();
}

init();
