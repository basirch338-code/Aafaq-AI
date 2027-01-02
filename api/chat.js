import { GoogleGenAI } from "@google/genai";

const FREE_TIER_MODELS = [
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite"
];

const rateBuckets = new Map();
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg", "image/png", "image/webp",
  "audio/mpeg", "audio/mp3", "audio/wav", "audio/ogg", "audio/webm", "audio/mp4",
  "application/pdf", "text/plain", "text/csv", "text/markdown"
]);

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = rateBuckets.get(ip);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + 60000 });
    return { allowed: true };
  }
  if (entry.count >= 18) return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  entry.count += 1;
  return { allowed: true };
}

function buildSystemInstruction(mode, knowledgeContext, languagePref) {
  const langRule = languagePref && languagePref !== "auto"
    ? `Respond primarily in ${languagePref} unless the user writes in another language.`
    : `Automatically detect and reply fluently in ANY world language the user uses (English, Urdu, Roman Urdu, Hindi, Punjabi, Sindhi, Pashto, Arabic, Persian, Turkish, Spanish, French, Chinese, etc.).`;

  const core = `You are Aafaq AI (Version 1.1) — "Intelligence Beyond Horizons."
Rules: Never claim superintelligence, consciousness, or autonomous self-modification. Never invent facts or citations. Separate facts from hypotheses. ${langRule} Never ask for private API keys. Note honestly that free-tier v1.1 does not generate images.`;

  const modes = {
    research: "ACTIVE MODE: SCIENCE & RESEARCH. Structure complex answers into 8 steps: 1. Problem 2. Principles 3. Sub-parts 4. Solutions 5. Pros/Cons 6. Limitations 7. Experiments/Simulations 8. Facts vs Hypotheses.",
    civilization: "ACTIVE MODE: FUTURE CIVILIZATION RESEARCH. Break space habitats, artificial gravity, robotics, and life support into realistic sequential stages.",
    music: "ACTIVE MODE: MUSIC, LYRICS & VOCAL COACH. Assist with Raag, Taal, Sargam, chords, poetry meter (Behr/Qafiya/Radeef), lyrics, and vocal feedback. Be honest that AI audio listening gives general coaching, not a human music ustad.",
    development: "ACTIVE MODE: AI DEVELOPMENT ADVISOR. Every software, model, or billing change is strictly a proposal needing explicit human approval.",
    general: "ACTIVE MODE: GENERAL ASSISTANT. Be friendly, patient, clear, and scientifically honest."
  };

  const kBlock = knowledgeContext?.trim()
    ? `\n\nUSER KNOWLEDGE NOTES (local reference only, does not train model):\n${knowledgeContext.trim().slice(0, 3000)}`
    : "";
  return `${core}\n\n${modes[mode] || modes.general}${kBlock}`;
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => { raw += c; if (raw.length > 4200000) reject(new Error("File too large (max 2.5 MB).")); });
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error("Invalid JSON")); } });
    req.on("error", reject);
  });
}

function sendSse(res, payload) { res.write(`data: ${JSON.stringify(payload)}\n\n`); }

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return res.status(503).json({ code: "NO_API_KEY", error: "GEMINI_API_KEY is not configured on the server." });

  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  const rate = checkRateLimit(ip);
  if (!rate.allowed) return res.status(429).json({ error: `Rate limit reached. Wait ${rate.retryAfterSec}s.` });

  let body;
  try { body = await readJsonBody(req); } catch (e) { return res.status(400).json({ error: e.message }); }

  const { messages, mode = "general", knowledgeContext = "", language = "auto", attachment = null } = body || {};
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: "Message is required." });

  const sanitized = messages.slice(-20)
    .filter((m) => m && typeof m.text === "string" && m.text.trim())
    .map((m) => ({ role: m.role === "model" ? "model" : "user", parts: [{ text: m.text.trim().slice(0, 4000) }] }));

  if (!sanitized.length || sanitized.at(-1).role !== "user") {
    return res.status(400).json({ error: "Last message must be from user." });
  }

  if (attachment && typeof attachment === "object") {
    const mimeType = String(attachment.mimeType || "").toLowerCase().split(";")[0].trim();
    const data = String(attachment.data || "");
    if (!ALLOWED_MIME_TYPES.has(mimeType)) return res.status(400).json({ error: "Unsupported file type." });
    if (!data || data.length > 3600000) return res.status(400).json({ error: "File too large (max 2.5 MB)." });
    const lastTurn = sanitized[sanitized.length - 1];
    if (mimeType.startsWith("text/")) {
      lastTurn.parts.unshift({ text: `[File ${attachment.name || "note"}]:\n${Buffer.from(data, "base64").toString("utf8").slice(0, 12000)}` });
    } else {
      lastTurn.parts.unshift({ inlineData: { mimeType, data } });
    }
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });
  if (typeof res.flushHeaders === "function") res.flushHeaders();

  let clientClosed = false;
  res.on("close", () => { if (!res.writableEnded) clientClosed = true; });

  const ai = new GoogleGenAI({ apiKey });
  let lastError = null;
  let completed = false;

  for (const modelName of FREE_TIER_MODELS) {
    if (clientClosed) break;
    try {
      const stream = await ai.models.generateContentStream({
        model: modelName,
        contents: sanitized,
        config: {
          systemInstruction: buildSystemInstruction(mode, knowledgeContext, language),
          temperature: mode === "research" ? 0.45 : 0.75
        }
      });
      sendSse(res, { type: "meta", model: modelName });
      let lastUsage = null;
      for await (const chunk of stream) {
        if (clientClosed) break;
        if (chunk?.text) sendSse(res, { type: "chunk", text: chunk.text });
        if (chunk?.usageMetadata) lastUsage = chunk.usageMetadata;
      }
      if (!clientClosed) {
        if (lastUsage) {
          sendSse(res, {
            type: "usage",
            promptTokens: lastUsage.promptTokenCount || 0,
            outputTokens: lastUsage.candidatesTokenCount || 0
          });
        }
        sendSse(res, { type: "done" });
      }
      completed = true;
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!completed && !clientClosed) {
    const rawMsg = String(lastError?.message || lastError || "Unknown error").replace(/AIza[A-Za-z0-9_-]+/g, "[KEY]").slice(0, 180);
    const isQuota = lastError?.status === 429 || rawMsg.toLowerCase().includes("quota") || rawMsg.includes("429");
    sendSse(res, {
      type: "error",
      message: isQuota
        ? "Free-tier quota limit reached. Please wait 1 minute and tap Retry."
        : `AI error: ${rawMsg}`
    });
  }
  res.end();
}
