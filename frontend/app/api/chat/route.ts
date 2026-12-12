import { NextRequest, NextResponse } from "next/server";
import {
    ProviderConfigError,
    resolveProvider,
    type ResolvedProvider,
} from "@/lib/server/provider-override";

export const runtime = "nodejs";
export const maxDuration = 60;

const DEFAULT_CHAT_URL = "https://api.openai.com/v1/chat/completions";
const DEFAULT_CHAT_MODEL = "gpt-4o-mini";

// 只有确认支持 response_format=json_object 的厂商才发送该参数，否则会被 400 拒绝
const JSON_MODE_HOSTS = new Set([
    "api.openai.com",
    "api.deepseek.com",
    "dashscope.aliyuncs.com",
    "open.bigmodel.cn",
]);

function safeHost(endpoint: string): string {
    try {
        return new URL(endpoint).host;
    } catch {
        return "";
    }
}

const MAX_MESSAGES = 8;
const MAX_MESSAGE_LENGTH = 800;

type Role = "user" | "assistant";

interface ChatMessage {
    role: Role;
    content: string;
}

const SYSTEM_PROMPT = [
    "你是 ChatMint 的 NFT 创作助手，负责把用户的中文或英文描述打磨成适合 gpt-image-1 的英文生图提示词。",
    "要求：",
    "1. prompt 必须是英文，包含主体、风格、配色、光线、构图、画质关键词，长度 60-200 词。",
    "2. 不得包含品牌名、真实人物姓名、政治、暴力、色情内容；如用户要求，改为等价的中性描述。",
    "3. 同时给出一个 2-4 个单词的英文作品名。",
    "4. reply 用中文，1-3 句，说明你怎么改写了需求，不要复述 prompt。",
    "5. 只输出 JSON 对象，不要 markdown 代码块，格式：{\"reply\":\"中文说明\",\"prompt\":\"英文提示词\",\"name\":\"作品名\"}。",
].join("\n");

function sanitizeMessages(input: unknown): ChatMessage[] {
    if (!Array.isArray(input)) return [];
    return input
        .filter(
            (m): m is ChatMessage =>
                Boolean(m) &&
                typeof (m as ChatMessage).role === "string" &&
                typeof (m as ChatMessage).content === "string" &&
                ((m as ChatMessage).role === "user" || (m as ChatMessage).role === "assistant")
        )
        .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_LENGTH) }))
        .slice(-MAX_MESSAGES);
}

function extractJson(raw: string): { reply?: string; prompt?: string; name?: string } | null {
    const cleaned = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    try {
        return JSON.parse(cleaned);
    } catch {
        // fall through
    }
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
        return JSON.parse(match[0]);
    } catch {
        return null;
    }
}

export async function POST(request: NextRequest) {
    let body: { messages?: unknown; provider?: unknown };
    try {
        body = (await request.json()) as { messages?: unknown; provider?: unknown };
    } catch {
        return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const messages = sanitizeMessages(body.messages);
    if (messages.length === 0 || messages[messages.length - 1].role !== "user") {
        return NextResponse.json({ error: "A trailing user message is required" }, { status: 400 });
    }

    let provider: ResolvedProvider;
    try {
        provider = resolveProvider(body.provider, {
            apiKey: process.env.AI_CHAT_API_KEY || process.env.AI_IMAGE_API_KEY,
            endpoint: process.env.AI_CHAT_API_URL || DEFAULT_CHAT_URL,
            model: process.env.AI_CHAT_MODEL || DEFAULT_CHAT_MODEL,
        });
    } catch (error) {
        const message = error instanceof ProviderConfigError ? error.message : "对话模型配置不可用";
        return NextResponse.json({ error: message }, { status: 400 });
    }

    const endpoint = provider.endpoint;
    const model = provider.model;
    const apiKey = provider.apiKey;
    const useJsonMode = JSON_MODE_HOSTS.has(safeHost(endpoint));

    try {
        const response = await fetch(endpoint, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
                model,
                messages: [{ role: "system", content: SYSTEM_PROMPT }, ...messages],
                temperature: 0.7,
                max_tokens: 400,
                ...(useJsonMode ? { response_format: { type: "json_object" } } : {}),
            }),
            cache: "no-store",
            signal: AbortSignal.timeout(45_000),
        });

        if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw new Error(
                `对话接口调用失败（${response.status}${safeHost(endpoint) ? ` @ ${safeHost(endpoint)}` : ""}）${detail ? `：${detail.slice(0, 200)}` : ""}`
            );
        }

        const payload = (await response.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
        };
        const content = payload.choices?.[0]?.message?.content?.trim() ?? "";
        if (!content) {
            throw new Error("Chat completion returned empty content");
        }

        const parsed = extractJson(content);
        const reply = (typeof parsed?.reply === "string" ? parsed.reply : content).slice(0, 600);
        const prompt =
            typeof parsed?.prompt === "string" ? parsed.prompt.trim().slice(0, 1000) : "";
        const name = typeof parsed?.name === "string" ? parsed.name.trim().slice(0, 80) : "";

        return NextResponse.json({ reply, prompt, name }, { status: 200 });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Prompt assistant failed";
        console.error("[chat] failed:", message);
        return NextResponse.json({ error: message }, { status: 502 });
    }
}
