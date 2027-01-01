export default function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const hasKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());

  return res.status(200).json({
    app: "Aafaq AI",
    version: "1.0.0",
    tagline: "Intelligence Beyond Horizons.",
    status: "ok",
    aiConfigured: hasKey,
    mode: hasKey ? "connected" : "unconfigured_limited_mode",
    freeTierModels: [
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
      "gemini-3.5-flash-lite"
    ],
    message: hasKey
      ? "Server-side Gemini integration is configured."
      : "GEMINI_API_KEY is not configured on the server yet. Running in Limited Testing Mode (UI, Knowledge Library, and Human Approval controls work; live AI chat awaits server key setup)."
  });
}
