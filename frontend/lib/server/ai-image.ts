if (typeof window !== "undefined") {
  throw new Error("ai-image server module must never be imported in client code");
}

export interface GeneratedImage {
  buffer: Buffer;
  mimeType: string;
  extension: string;
}

const DEFAULT_AI_IMAGE_URL = "https://api.openai.com/v1/images/generations";
const DEFAULT_AI_IMAGE_MODEL = "gpt-image-1";

/**
 * Generates an image via an OpenAI-compatible Images API endpoint using server-only credentials.
 */
export async function generateAiImage(prompt: string): Promise<GeneratedImage> {
  const apiKey = process.env.AI_IMAGE_API_KEY;
  if (!apiKey) {
    throw new Error("Missing AI_IMAGE_API_KEY on server");
  }

  const endpoint = process.env.AI_IMAGE_API_URL || DEFAULT_AI_IMAGE_URL;
  const model = process.env.AI_IMAGE_MODEL || DEFAULT_AI_IMAGE_MODEL;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      prompt,
      n: 1,
      size: "1024x1024",
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `AI image generation failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`
    );
  }

  const payload = (await response.json()) as {
    data?: Array<{ b64_json?: string; url?: string }>;
  };

  const first = payload.data?.[0];
  if (!first) {
    throw new Error("AI image provider returned empty image data");
  }

  if (first.b64_json) {
    return {
      buffer: Buffer.from(first.b64_json, "base64"),
      mimeType: "image/png",
      extension: "png",
    };
  }

  if (first.url) {
    const imgRes = await fetch(first.url, { cache: "no-store" });
    if (!imgRes.ok) {
      throw new Error(`Failed to download generated image (${imgRes.status})`);
    }
    const contentType = imgRes.headers.get("content-type") || "image/png";
    const ext = contentType.includes("jpeg") ? "jpg" : contentType.includes("webp") ? "webp" : "png";
    const arrayBuffer = await imgRes.arrayBuffer();
    return {
      buffer: Buffer.from(arrayBuffer),
      mimeType: contentType,
      extension: ext,
    };
  }

  throw new Error("AI image provider response missing b64_json and url");
}
