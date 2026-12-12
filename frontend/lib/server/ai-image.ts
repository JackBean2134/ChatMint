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
  /**
   * 是否请求 response_format=b64_json。
   * 只有确认支持该参数的厂商才能打开：gpt-image 系列不支持、硅基流动不支持、
   * 智谱 CogView 不支持，乱传参数会直接被 400。
   */
  preferB64?: boolean;
}

const DEFAULT_IMAGE_SIZE = "1024x1024";
const REQUEST_TIMEOUT_MS = 110_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const DOWNLOAD_ATTEMPTS = 3;

/** 图片已生成但落不下来：保留原链接，让前端至少能展示这张图 */
export class ImageDownloadError extends Error {
  readonly sourceUrl: string;
  readonly host: string;

  constructor(message: string, sourceUrl: string) {
    super(message);
    this.name = "ImageDownloadError";
    this.sourceUrl = sourceUrl;
    this.host = safeHost(sourceUrl) || "图片 CDN";
  }
}

/**
 * 调用 OpenAI 兼容的 Images API（/images/generations）生成图片。
 *
 * 各家返回结构并不统一，所以这里分成三步：发请求 → 归一化取图 → 需要时下载。
 * 归一化层认识 data[]、images[]、output.choices[].message.content[].image、
 * message.images[].image_url.url、裸 data URL 等形态，换模型不需要改代码。
 */
export async function generateAiImage(
  prompt: string,
  config: ImageProviderConfig
): Promise<GeneratedImage> {
  const payload = await requestImage(prompt, config);
  const candidates = collectImageCandidates(payload);

  if (candidates.length === 0) {
    throw new Error(
      `生图接口返回里没有找到图片数据（${describeShape(payload)}）。可能是该模型不支持 /images/generations，或返回了新的结构`
    );
  }

  // 优先用 base64：少一次跨网下载，也不会被 CDN 域名拖住
  const inline = candidates.find((item) => item.kind === "base64");
  if (inline) return bufferFromBase64(inline.value, inline.mimeType);

  const remote = candidates.find((item) => item.kind === "url");
  if (!remote) throw new Error("生图接口返回的图片字段为空");

  try {
    return await downloadGeneratedImage(remote.value);
  } catch (error) {
    if (!(error instanceof ImageDownloadError)) throw error;
    // 第一跳没要过 base64，就说明这家可能支持：再要一次 base64 把它救回来。
    // 不支持该参数的厂商会直接 400（不计费），失败就抛回原来的错误。
    if (config.preferB64 || !b64FallbackEnabled()) throw error;

    const rescued = await retryAsBase64(prompt, config);
    if (rescued) return rescued;
    throw error;
  }
}

/** 图片取不回来时，用同一 prompt 再请求一次 base64（会产生一次生图调用） */
async function retryAsBase64(
  prompt: string,
  config: ImageProviderConfig
): Promise<GeneratedImage | null> {
  try {
    const payload = await requestImage(prompt, { ...config, preferB64: true });
    const inline = collectImageCandidates(payload).find((item) => item.kind === "base64");
    return inline ? bufferFromBase64(inline.value, inline.mimeType) : null;
  } catch {
    return null;
  }
}

/** 部署方可以用 AI_IMAGE_B64_FALLBACK=off 关掉这次额外调用 */
function b64FallbackEnabled(): boolean {
  return (process.env.AI_IMAGE_B64_FALLBACK ?? "").toLowerCase() !== "off";
}

async function requestImage(prompt: string, config: ImageProviderConfig): Promise<unknown> {
  const { apiKey, endpoint, model } = config;
  const size = config.size || DEFAULT_IMAGE_SIZE;
  const host = safeHost(endpoint);

  const requestBody: Record<string, unknown> = { model, prompt, n: 1, size };
  if (config.preferB64) {
    requestBody.response_format = "b64_json";
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `生图请求没能发到 ${host || "上游服务"}（${reason}）。` +
        `本地开发时 Node 不读 HTTP_PROXY，需要在启动前设置 NODE_USE_ENV_PROXY=1`
    );
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `生图接口调用失败（${response.status}${host ? ` @ ${host}` : ""}）${
        detail ? `：${detail.slice(0, 200)}` : ""
      }`
    );
  }

  return (await response.json().catch(() => null)) as unknown;
}

interface ImageCandidate {
  kind: "base64" | "url";
  value: string;
  mimeType?: string;
}

const MAX_DEPTH = 6;
const B64_KEYS = new Set(["b64_json", "base64", "b64", "image_base64", "imagebase64"]);
const URL_KEYS = new Set(["url", "image_url", "image", "output_url", "download_url", "link"]);

/**
 * 不管哪家的响应结构，把里面的图片捞出来：
 * - OpenAI / 方舟 / 智谱 / 腾讯：{ data: [{ b64_json | url }] }
 * - 硅基流动：{ images: [{ url }] }
 * - 百炼 Qwen-Image：{ output: { choices: [{ message: { content: [{ image }] } }] } }
 * - OpenRouter：{ choices: [{ message: { images: [{ image_url: { url: "data:..." } }] } }] }
 */
function collectImageCandidates(
  value: unknown,
  depth = 0,
  acc: ImageCandidate[] = []
): ImageCandidate[] {
  if (depth > MAX_DEPTH || value === null || value === undefined) return acc;

  if (Array.isArray(value)) {
    for (const item of value) collectImageCandidates(item, depth + 1, acc);
    return acc;
  }

  if (typeof value !== "object") return acc;

  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (typeof child === "string") {
      const candidate = toCandidate(key.toLowerCase(), child);
      if (candidate) acc.push(candidate);
      continue;
    }
    collectImageCandidates(child, depth + 1, acc);
  }

  return acc;
}

function toCandidate(key: string, raw: string): ImageCandidate | null {
  const value = raw.trim();
  if (!value) return null;

  const dataUrl = parseDataUrl(value);
  if (dataUrl) return dataUrl;

  if (B64_KEYS.has(key) && value.length > 64) return { kind: "base64", value };
  if (URL_KEYS.has(key) && /^https?:\/\//i.test(value)) return { kind: "url", value };
  return null;
}

function parseDataUrl(value: string): ImageCandidate | null {
  if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(value)) return null;
  const comma = value.indexOf(",");
  if (comma < 0) return null;
  const mimeType = value.slice(5, value.indexOf(";"));
  return { kind: "base64", value: value.slice(comma + 1), mimeType };
}

function bufferFromBase64(base64: string, mimeHint?: string): GeneratedImage {
  const buffer = Buffer.from(base64.replace(/\s+/g, ""), "base64");
  if (buffer.length < 64) throw new Error("生图接口返回的 base64 数据为空或已损坏");
  const mimeType = sniffMime(buffer) || mimeHint || "image/png";
  return { buffer, mimeType, extension: extensionFor(mimeType) };
}

/** 只拿到 CDN 链接时的兜底下载：重试几次，失败要给到能采取行动的原因 */
async function downloadGeneratedImage(url: string): Promise<GeneratedImage> {
  const host = safeHost(url) || "图片 CDN";
  let lastReason = "未知原因";

  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        cache: "no-store",
        headers: { Accept: "image/*,*/*;q=0.8" },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });

      if (response.ok) {
        const contentType = (response.headers.get("content-type") || "").toLowerCase();
        if (contentType.includes("text/html")) {
          lastReason = "CDN 返回了网页而不是图片";
        } else {
          const buffer = Buffer.from(await response.arrayBuffer());
          if (buffer.length < 64) {
            lastReason = "下载到的内容为空";
          } else {
            const mimeType = sniffMime(buffer) || contentType.split(";")[0].trim() || "image/png";
            return { buffer, mimeType, extension: extensionFor(mimeType) };
          }
        }
      } else {
        lastReason = `HTTP ${response.status}`;
        // 签名过期 / 文件已被清理，重试没有意义
        if ([401, 403, 404, 410].includes(response.status)) break;
      }
    } catch (error) {
      lastReason = describeFetchError(error);
    }

    if (attempt < DOWNLOAD_ATTEMPTS) await sleep(1200 * attempt);
  }

  throw new ImageDownloadError(
    `图片已经生成，但服务端从 ${host} 取不回来（${lastReason}）。` +
      `这张图在浏览器里通常还能打开，只是没法自动转存到 IPFS；` +
      `可以换一个直接返回 base64 的厂商，或给部署环境配上出网代理后重试`,
    url
  );
}

function describeFetchError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") return "下载超时";
    const cause = (error as { cause?: { code?: string; message?: string } }).cause;
    if (cause?.code) return `${cause.code}（${hostOrEmpty(cause.message)}）`;
    return error.message;
  }
  return String(error);
}

function hostOrEmpty(message?: string): string {
  if (!message) return "";
  const match = /https?:\/\/([^\s'"]+)/.exec(message);
  return match ? match[1].slice(0, 60) : "";
}

function sniffMime(buffer: Buffer): string {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return "";
}

function extensionFor(mimeType: string): string {
  if (mimeType.includes("jpeg")) return "jpg";
  if (mimeType.includes("webp")) return "webp";
  return "png";
}

function describeShape(payload: unknown): string {
  if (!payload || typeof payload !== "object") return `响应类型 ${typeof payload}`;
  const keys = Object.keys(payload as Record<string, unknown>);
  return keys.length ? `顶层字段 ${keys.slice(0, 8).join("、")}` : "空对象";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "";
  }
}
