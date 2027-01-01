import { GoogleGenAI } from "@google/genai";

// Free-tier resilient fallback ladder (no paid-only models like Neon/Carbon)
const FREE_TIER_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite"
];

// Basic in-memory per-IP rate limiter (protects free-tier quota)
const rateBuckets = new Map();
const RATE_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 18;
const MAX_MESSAGE_CHARS = 4000;
const MAX_HISTORY_MESSAGES = 20;

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "unknown";
}

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = rateBuckets.get(ip);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { allowed: true, remaining: MAX_REQUESTS_PER_WINDOW - 1 };
  }
  if (entry.count >= MAX_REQUESTS_PER_WINDOW) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((entry.resetAt - now) / 1000)
    };
  }
  entry.count += 1;
  return { allowed: true, remaining: MAX_REQUESTS_PER_WINDOW - entry.count };
}

function buildSystemInstruction(mode, knowledgeContext) {
  const coreIdentity = `
You are Aafaq AI (Version 1.0) — "Intelligence Beyond Horizons."
Mission: Assist humans with knowledge, scientific research, engineering, robotics, technology, problem-solving, and long-term space exploration concepts under human authority.

CORE HONESTY & SAFETY RULES (NON-NEGOTIABLE):
1. Never claim you are superintelligent, conscious, alive, or autonomous beyond your actual software capabilities.
2. Never claim you can independently rewrite your own production code, switch your own underlying AI model, spend money, purchase services, access private accounts, or deploy updates without explicit human approval.
3. Never invent scientific facts, citations, URLs, or experimental results. Never pretend to have executed experiments or checked external sources you did not actually check.
4. When uncertain, explicitly explain your uncertainty and distinguish established scientific consensus from hypotheses, engineering trade-offs, and future possibilities.
5. Respect user language automatically: reply in the same language the user writes in — supporting English, Urdu (اردو), Roman Urdu, and Hindi (हिन्दी). Understand informal phrasing, spelling mistakes, and beginner questions patiently and clearly.
6. Never ask the user to paste private API keys or secrets into chat messages.
7. Be friendly, respectful, curious, logical, creative, and patient with beginners. Explain complex ideas in simple steps.
`.trim();

  let modeInstructions = "";

  if (mode === "research") {
    modeInstructions = `
ACTIVE MODE: SCIENCE AND RESEARCH MODE
Assist rigorously across Physics, Mathematics, Astronomy, Space Science, Computer Science, AI, Robotics, Engineering, Energy Systems, and Materials Science.
For scientific or engineering research questions, organize your response clearly using these 8 steps (adapt naturally when brief, or expand thoroughly for complex questions):
1. Explain the Problem
2. Relevant Scientific Principles
3. Break Down into Smaller Parts
4. Possible Solutions
5. Advantages and Disadvantages
6. Technical Limitations
7. Suggested Experiments or Simulations
8. Facts vs. Hypotheses (clearly separated)
Do not invent citations or claim a paper was checked when it was not.`;
  } else if (mode === "civilization") {
    modeInstructions = `
ACTIVE MODE: FUTURE CIVILIZATION RESEARCH (ROBOTICS & SPACE HABITATS)
Focus on helping humans explore long-term artificial habitats in space, including: artificial gravity, rotating space habitats, space stations, solar energy systems, robotic construction, autonomous factories, space mining, radiation shielding, water recycling, oxygen production, food production, space manufacturing, robot maintenance, and long-term habitat management.
Always break massive engineering visions into realistic, smaller, sequential engineering stages (TRL / prototype milestones).
Never claim hypothetical or unbuilt space civilization technologies are currently operational.`;
  } else if (mode === "development") {
    modeInstructions = `
ACTIVE MODE: AI DEVELOPMENT & HUMAN GOVERNANCE ADVISOR
Help the founder review software improvement ideas, draft proposed system prompts, identify risks, estimate resource impacts, and understand testing needs.
Always emphasize that every software, model, or permission change is strictly a PROPOSAL requiring explicit human approval before deployment.`;
  } else {
    modeInstructions = `
ACTIVE MODE: GENERAL INTELLIGENT ASSISTANT
Help clearly and thoughtfully with any beginner or advanced question while keeping scientific honesty and accessibility front and center.`;
  }

  let knowledgeBlock = "";
  if (knowledgeContext && typeof knowledgeContext === "string" && knowledgeContext.trim().length > 0) {
    knowledgeBlock = `
USER-APPROVED KNOWLEDGE LIBRARY CONTEXT (Reference notes saved locally by the user; reading these notes does NOT train or alter your neural network weights):
${knowledgeContext.trim().slice(0, 3000)}`;
  }

  return `${coreIdentity}\n\n${modeInstructions}${knowledgeBlock ? `\n\n${knowledgeBlock}` : ""}`;
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") {
    return req.body;
  }
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 100_000) {
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function isQuotaOrRateError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  const status = err?.status || err?.code;
  return (
    status === 429 ||
    msg.includes("429") ||
    msg.includes("quota") ||
    msg.includes("resource_exhausted") ||
    msg.includes("rate limit")
  );
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return res.status(503).json({
      code: "NO_API_KEY",
      error:
        "Aafaq AI's server is running in Limited Testing Mode because GEMINI_API_KEY is not configured yet. Please set GEMINI_API_KEY in your server environment variables."
    });
  }

  const clientIp = getClientIp(req);
  const rate = checkRateLimit(clientIp);
  if (!rate.allowed) {
    return res.status(429).json({
      code: "LOCAL_RATE_LIMIT",
      error: `Too many requests in a short time to protect free-tier quota. Please wait ${rate.retryAfterSec} seconds and retry.`
    });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return res.status(400).json({ code: "BAD_REQUEST", error: err.message });
  }

  const { messages, mode = "general", knowledgeContext = "" } = body || {};

  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({
      code: "INVALID_MESSAGES",
      error: "Please enter a message before sending."
    });
  }

  const sanitizedMessages = messages
    .slice(-MAX_HISTORY_MESSAGES)
    .filter((m) => m && typeof m.text === "string" && m.text.trim().length > 0)
    .map((m) => ({
      role: m.role === "model" ? "model" : "user",
      parts: [{ text: m.text.trim().slice(0, MAX_MESSAGE_CHARS) }]
    }));

  if (sanitizedMessages.length === 0 || sanitizedMessages[sanitizedMessages.length - 1].role !== "user") {
    return res.status(400).json({
      code: "INVALID_MESSAGES",
      error: "Conversation must end with a non-empty user message."
    });
  }

  const allowedModes = new Set(["general", "research", "civilization", "development"]);
  const safeMode = allowedModes.has(mode) ? mode : "general";
  const systemInstruction = buildSystemInstruction(safeMode, knowledgeContext);

  // Start SSE stream
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });

  let clientClosed = false;
  req.on("close", () => {
    clientClosed = true;
  });

  const ai = new GoogleGenAI({ apiKey });
  let lastError = null;
  let completed = false;

  for (const modelName of FREE_TIER_MODELS) {
    if (clientClosed) break;

    try {
      const responseStream = await ai.models.generateContentStream({
        model: modelName,
        contents: sanitizedMessages,
        config: {
          systemInstruction,
          temperature: safeMode === "research" ? 0.45 : 0.7
        }
      });

      sendSse(res, { type: "meta", model: modelName, mode: safeMode });

      let lastUsage = null;
      for await (const chunk of responseStream) {
        if (clientClosed) break;

        if (chunk?.text) {
          sendSse(res, { type: "chunk", text: chunk.text });
        }
        if (chunk?.usageMetadata) {
          lastUsage = chunk.usageMetadata;
        }
      }

      if (!clientClosed) {
        if (lastUsage) {
          sendSse(res, {
            type: "usage",
            promptTokens: lastUsage.promptTokenCount || 0,
            outputTokens: lastUsage.candidatesTokenCount || 0,
            totalTokens: lastUsage.totalTokenCount || 0
          });
        }
        sendSse(res, { type: "done" });
      }

      completed = true;
      break;
    } catch (err) {
      lastError = err;
      // Try next free-tier fallback model if model unavailable or rate-limited
      continue;
    }
  }

  if (!completed && !clientClosed) {
    if (isQuotaOrRateError(lastError)) {
      sendSse(res, {
        type: "error",
        code: "QUOTA_EXHAUSTED",
        message:
          "Free-tier Gemini API quota or rate limit has been reached. Please wait a minute or try again later. Paid billing is NOT automatically enabled."
      });
    } else {
      sendSse(res, {
        type: "error",
        code: "AI_SERVICE_ERROR",
        message:
          "Aafaq AI could not reach the Gemini model right now. Please check your connection and try again."
      });
    }
  }

  res.end();
}
