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
 * 这些厂商支持 response_format=b64_json：直接拿 base64，少一次 CDN 下载。
 * 实测火山方舟可用，且其 CDN 域名在国内部分网络下不可达，所以优先走这条。
 * OpenAI gpt-image-1 默认就返回 b64_json，不需要也不接受该参数。
 */
const B64_RESPONSE_HOSTS = new Set(["ark.cn-beijing.volces.com"]);

/**
 * 调用 OpenAI 兼容的 Images API（/images/generations）生成图片。
 * 支持两种返回形态：b64_json（优先）与 url（需要再下载一次）。
 */
export async function generateAiImage(
  prompt: string,
  config: ImageProviderConfig
): Promise<GeneratedImage> {
  const { apiKey, endpoint, model } = config;
  const size = config.size || DEFAULT_IMAGE_SIZE;
  const host = safeHost(endpoint);

  const requestBody: Record<string, unknown> = { model, prompt, n: 1, size };
  if (B64_RESPONSE_HOSTS.has(host)) {
    requestBody.response_format = "b64_json";
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
    cache: "no-store",
    signal: AbortSignal.timeout(110_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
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
    return downloadGeneratedImage(first.url);
  }

  throw new Error("生图接口响应里既没有 b64_json 也没有 url");
}

/** 只拿到 CDN 链接时的兜底下载：失败要给到用户能采取行动的原因 */
async function downloadGeneratedImage(url: string): Promise<GeneratedImage> {
  const host = safeHost(url) || "图片 CDN";
  let imgRes: Response;
  try {
    imgRes = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `图片已生成，但从 ${host} 下载失败（${reason}）。该 CDN 在当前网络下不可达，` +
        `建议换一个生图厂商，或为部署环境配置代理后重试`
    );
  }

  if (!imgRes.ok) {
    throw new Error(`图片已生成，但从 ${host} 下载失败（HTTP ${imgRes.status}）`);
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

function safeHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "";
  }
}
