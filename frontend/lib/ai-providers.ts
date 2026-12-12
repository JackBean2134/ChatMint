/**
 * 前后端共用的厂商预设与请求级覆盖数据结构。
 * 这里只放公开信息（接入点 / 模型名 / 申请地址），任何密钥都不允许出现在本文件。
 */

export interface ProviderPreset {
    id: string;
    label: string;
    endpoint: string;
    model: string;
    /** 输入框占位提示，说明该厂商 Key 的形态 */
    keyHint: string;
    /** 「去申请 / 查看 Key」的直达链接，没有就留空 */
    keyUrl: string;
}

/** 请求级覆盖：由浏览器填写，只在这一次请求里生效 */
export interface ProviderOverride {
    apiKey?: string;
    endpoint?: string;
    model?: string;
    size?: string;
    /**
     * 强制请求 response_format=b64_json。
     * 默认由接入点能力表决定；用户遇到「图片 URL 取不回来」时可以手动打开。
     */
    preferB64?: boolean;
}

/**
 * 这些接入点支持 response_format=b64_json，传了不会 400，且能省掉一次 CDN 下载。
 * 反例：OpenAI gpt-image 系列不支持该参数、硅基流动与智谱 CogView 也不支持，
 * 所以默认一律不传，只对确认过的接入点打开。
 */
const B64_CAPABLE_HOSTS = new Set<string>(["ark.cn-beijing.volces.com"]);

/** 某个接入点是否值得请求 base64（未知厂商返回 false，走最通用的 url 形态） */
export function preferB64ForEndpoint(endpoint: string): boolean {
    try {
        return B64_CAPABLE_HOSTS.has(new URL(endpoint).host);
    } catch {
        return false;
    }
}

export const MAX_API_KEY_LENGTH = 512;
export const MAX_ENDPOINT_LENGTH = 300;
export const MAX_MODEL_LENGTH = 120;

export const CHAT_PRESETS: ProviderPreset[] = [
    {
        id: "deepseek",
        label: "DeepSeek（中国大陆 · OpenAI 兼容）",
        endpoint: "https://api.deepseek.com/v1/chat/completions",
        model: "deepseek-chat",
        keyHint: "sk- 开头的 Key",
        keyUrl: "https://platform.deepseek.com/api_keys",
    },
    {
        id: "ark-chat",
        label: "火山方舟 Ark（中国大陆）",
        endpoint: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
        model: "",
        keyHint: "方舟 API Key；模型要填推理接入点 ID（ep-…）",
        keyUrl: "https://console.volcengine.com/ark",
    },
    {
        id: "dashscope",
        label: "阿里云百炼（中国大陆）",
        endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
        model: "qwen-plus",
        keyHint: "sk- 开头的 DashScope Key",
        keyUrl: "https://bailian.console.aliyun.com/",
    },
    {
        id: "zhipu",
        label: "智谱 GLM（中国大陆）",
        endpoint: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        model: "glm-4-flash",
        keyHint: "形如 xxxx.yyyy 的 API Key",
        keyUrl: "https://bigmodel.cn/usercenter/apikeys",
    },
    {
        id: "siliconflow",
        label: "硅基流动 SiliconFlow（中国大陆）",
        endpoint: "https://api.siliconflow.cn/v1/chat/completions",
        model: "",
        keyHint: "sk- 开头的 Key；模型名请按控制台填",
        keyUrl: "https://cloud.siliconflow.cn/account/ak",
    },
    {
        id: "openai",
        label: "OpenAI（全球）",
        endpoint: "https://api.openai.com/v1/chat/completions",
        model: "gpt-4o-mini",
        keyHint: "sk- 开头的 Key",
        keyUrl: "https://platform.openai.com/api-keys",
    },
    {
        id: "openrouter",
        label: "OpenRouter（全球聚合）",
        endpoint: "https://openrouter.ai/api/v1/chat/completions",
        model: "",
        keyHint: "sk-or- 开头的 Key；模型名按站点填",
        keyUrl: "https://openrouter.ai/keys",
    },
    {
        id: "custom-chat",
        label: "自定义 OpenAI 兼容端点",
        endpoint: "",
        model: "",
        keyHint: "自建网关或中转的 Key",
        keyUrl: "",
    },
];

export const IMAGE_PRESETS: ProviderPreset[] = [
    {
        id: "ark-image",
        label: "火山方舟 Seedream（中国大陆）",
        endpoint: "https://ark.cn-beijing.volces.com/api/v3/images/generations",
        model: "doubao-seedream-5-5-261028",
        keyHint: "方舟 API Key",
        keyUrl: "https://console.volcengine.com/ark",
    },
    {
        id: "openai-image",
        label: "OpenAI gpt-image-1（全球）",
        endpoint: "https://api.openai.com/v1/images/generations",
        model: "gpt-image-1",
        keyHint: "sk- 开头的 Key",
        keyUrl: "https://platform.openai.com/api-keys",
    },
    {
        id: "siliconflow-image",
        label: "硅基流动 SiliconFlow（中国大陆）",
        endpoint: "https://api.siliconflow.cn/v1/images/generations",
        model: "",
        keyHint: "sk- 开头的 Key；模型名请按控制台填",
        keyUrl: "https://cloud.siliconflow.cn/account/ak",
    },
    {
        id: "custom-image",
        label: "自定义 OpenAI 兼容端点",
        endpoint: "",
        model: "",
        keyHint: "自建网关或中转的 Key",
        keyUrl: "",
    },
];

/** 把界面上的输入收敛成请求体字段，全空则返回 undefined（回退到服务端环境变量） */
export function toOverride(input: {
    apiKey?: string;
    endpoint?: string;
    model?: string;
    size?: string;
    preferB64?: boolean;
}): ProviderOverride | undefined {
    const apiKey = (input.apiKey ?? "").trim().slice(0, MAX_API_KEY_LENGTH);
    const endpoint = (input.endpoint ?? "").trim().slice(0, MAX_ENDPOINT_LENGTH);
    const model = (input.model ?? "").trim().slice(0, MAX_MODEL_LENGTH);
    const size = (input.size ?? "").trim();

    if (!apiKey && !endpoint && !model && !size && !input.preferB64) return undefined;

    const override: ProviderOverride = {};
    if (apiKey) override.apiKey = apiKey;
    if (endpoint) override.endpoint = endpoint;
    if (model) override.model = model;
    if (size) override.size = size;
    if (input.preferB64) override.preferB64 = true;
    return override;
}

/** 服务端复用的字段清洗：不信任客户端，长度与类型都重新校验一遍 */
export function sanitizeOverride(input: unknown): ProviderOverride {
    if (!input || typeof input !== "object") return {};
    const raw = input as Record<string, unknown>;
    const pick = (key: string, max: number): string => {
        const value = raw[key];
        return typeof value === "string" ? value.trim().slice(0, max) : "";
    };
    const result: ProviderOverride = {};
    const apiKey = pick("apiKey", MAX_API_KEY_LENGTH);
    const endpoint = pick("endpoint", MAX_ENDPOINT_LENGTH);
    const model = pick("model", MAX_MODEL_LENGTH);
    const size = pick("size", 16);

    if (apiKey) result.apiKey = apiKey;
    if (endpoint) result.endpoint = endpoint;
    if (model) result.model = model;
    if (size && /^\d{2,4}x\d{2,4}$/.test(size)) result.size = size;
    if (raw.preferB64 === true) result.preferB64 = true;
    return result;
}
