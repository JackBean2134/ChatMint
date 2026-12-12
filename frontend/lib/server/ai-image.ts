if (typeof window !== "undefined") {
  throw new Error("ai-image server module must never be imported in client code");
}

export interface GeneratedImage {
  buffer: Buffer;
  mimeType: string;
  extension: string;
}

/** 由路由层解析好再传进来：本模块自身不读任何环境变量，避免密钥来源混乱 */
export interface ImageProviderConfig {
  apiKey: string;
  endpoint: string;
  model: string;
  size?: string;
}

const DEFAULT_IMAGE_SIZE = "1024x1024";

/**
 * 调用 OpenAI 兼容的 Images API（/images/generations）生成图片。
 * 支持返回 b64_json（OpenAI 默认）或 url（火山方舟、硅基流动等）两种形态。
 */
export async function generateAiImage(
  prompt: string,
  config: ImageProviderConfig
): Promise<GeneratedImage> {
  const { apiKey, endpoint, model } = config;
  const size = config.size || DEFAULT_IMAGE_SIZE;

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
      size,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(90_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const host = safeHost(endpoint);
    throw new Error(
      `生图接口调用失败（${response.status}${host ? ` @ ${host}` : ""}）${
        detail ? `：${detail.slice(0, 200)}` : ""
      }`
    );
  }

  const payload = (await response.json()) as {
    data?: Array<{ b64_json?: string; url?: string }>;
  };

  const first = payload.data?.[0];
  if (!first) {
    throw new Error("生图接口返回了空数据");
  }

  if (first.b64_json) {
    return {
      buffer: Buffer.from(first.b64_json, "base64"),
      mimeType: "image/png",
      extension: "png",
    };
  }

  if (first.url) {
    const imgRes = await fetch(first.url, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
    if (!imgRes.ok) {
      throw new Error(`下载生成图片失败（${imgRes.status}）`);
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

  throw new Error("生图接口响应里既没有 b64_json 也没有 url");
}

function safeHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "";
  }
}
