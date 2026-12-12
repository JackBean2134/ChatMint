import { sanitizeOverride, type ProviderOverride } from "@/lib/ai-providers";

/**
 * 允许客户端指定的接入点白名单。
 * 没有这层校验，/api/* 会变成任意地址的代理（SSRF）：别人可以让我们服务器去打内网或
 * 第三方地址。新增厂商时只改这里 + lib/ai-providers.ts 的预设。
 */
const ALLOWED_HOSTS = new Set<string>([
    "api.deepseek.com",
    "api.openai.com",
    "ark.cn-beijing.volces.com",
    "dashscope.aliyuncs.com",
    "open.bigmodel.cn",
    "api.siliconflow.cn",
    "openrouter.ai",
]);

export class ProviderConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ProviderConfigError";
    }
}

export interface ProviderEnvDefaults {
    apiKey?: string;
    endpoint?: string;
    model?: string;
}

export interface ResolvedProvider {
    apiKey: string;
    endpoint: string;
    model: string;
    size?: string;
    /** 是否请求 base64 返回（客户端可强制，未指定则由能力表决定） */
    preferB64?: boolean;
    /** 是否来自浏览器填写（用于错误提示区分责任方） */
    fromClient: boolean;
}

function assertAllowedEndpoint(endpoint: string): void {
    let url: URL;
    try {
        url = new URL(endpoint);
    } catch {
        throw new ProviderConfigError("接入点 URL 格式不正确，需要完整的 https 地址");
    }
    if (url.protocol !== "https:") {
        throw new ProviderConfigError("接入点必须是 https 地址");
    }
    if (!ALLOWED_HOSTS.has(url.host)) {
        throw new ProviderConfigError(`不允许的接入点域名：${url.host}`);
    }
}

/**
 * 优先级：浏览器填写的覆盖 > 服务端环境变量。
 * 只对「浏览器填写」的接入点做白名单校验，部署方自己配的环境变量视为可信。
 */
export function resolveProvider(
    rawOverride: unknown,
    defaults: ProviderEnvDefaults
): ResolvedProvider {
    const override: ProviderOverride = sanitizeOverride(rawOverride);

    const envEndpoint = (defaults.endpoint ?? "").trim();
    const envKey = (defaults.apiKey ?? "").trim();
    const envModel = (defaults.model ?? "").trim();

    if (override.endpoint) assertAllowedEndpoint(override.endpoint);

    const endpoint = override.endpoint || envEndpoint;
    const apiKey = override.apiKey || envKey;
    const model = override.model || envModel;

    if (!endpoint) {
        throw new ProviderConfigError("缺少接入点：请在页面「模型设置」里选择厂商，或由部署方配置环境变量");
    }
    if (!apiKey) {
        throw new ProviderConfigError("缺少 API Key：请在页面「模型设置」里填写你自己的 Key");
    }
    if (!model) {
        throw new ProviderConfigError(
            "缺少模型名：请在页面「模型设置」里填写模型或推理接入点 ID（火山方舟是 ep-… 形式）"
        );
    }

    return {
        apiKey,
        endpoint,
        model,
        size: override.size,
        preferB64: override.preferB64,
        fromClient: Boolean(override.apiKey || override.endpoint || override.model),
    };
}
