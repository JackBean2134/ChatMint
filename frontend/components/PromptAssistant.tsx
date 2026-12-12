"use client";

import { useState } from "react";
import type { ProviderOverride } from "@/lib/ai-providers";

interface ChatMessage {
    role: "user" | "assistant";
    content: string;
}

interface Suggestion {
    prompt: string;
    name?: string;
}

interface PromptAssistantProps {
    /** 用户在这块描述框里写的内容（由父组件持有，直接可用于生图） */
    draft: string;
    onDraftChange: (value: string) => void;
    /** 上方「AI 提示词」框的当前值：描述框为空时，AI 改写就用它兜底 */
    fallbackPrompt?: string;
    onApply: (prompt: string, name?: string) => void;
    /** 浏览器里选的对话厂商覆盖项，不传则用服务端环境变量 */
    provider?: ProviderOverride;
}

export function PromptAssistant({
    draft,
    onDraftChange,
    fallbackPrompt = "",
    onApply,
    provider,
}: PromptAssistantProps) {
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const userMessage = (content: string): ChatMessage => ({ role: "user", content });
    const assistantMessage = (content: string): ChatMessage => ({ role: "assistant", content });

    const source = (draft.trim() || fallbackPrompt.trim()).slice(0, 800);

    const send = async () => {
        if (!source || loading) return;

        const nextMessages: ChatMessage[] = [...messages, userMessage(source)].slice(-8);

        setMessages(nextMessages);
        setLoading(true);
        setError(null);

        try {
            const response = await fetch("/api/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ messages: nextMessages, provider }),
            });

            const data = (await response.json()) as {
                reply?: string;
                prompt?: string;
                name?: string;
                error?: string;
            };

            if (!response.ok || !data.reply) {
                throw new Error(data.error || "AI 助手暂时不可用，请稍后重试");
            }

            setMessages((prev) => [...prev, assistantMessage(data.reply as string)]);
            if (data.prompt) {
                setSuggestion({ prompt: data.prompt, name: data.name || undefined });
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : "AI 助手暂时不可用，请稍后重试");
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="promptAssistant">
            {messages.length > 0 && (
                <div className="chatLog">
                    {messages.map((m, idx) => (
                        <div key={idx} className={m.role === "user" ? "chatBubbleUser" : "chatBubbleAi"}>
                            {m.content}
                        </div>
                    ))}
                </div>
            )}

            <label className="fieldLabel" htmlFor="brief">
                想法描述（可选，中文就行；写了可以直接拿去生图）
            </label>
            <textarea
                id="brief"
                className="textarea"
                rows={2}
                placeholder="例如：一只在雨夜霓虹街头悬浮的折纸鹤，赛博朋克风格"
                value={draft}
                onChange={(e) => onDraftChange(e.target.value)}
                maxLength={800}
            />

            <div className="actions">
                <button
                    type="button"
                    className="btnSecondary"
                    onClick={send}
                    disabled={loading || !source}
                >
                    {loading ? "AI 在改写提示词..." : "让 AI 帮我写提示词"}
                </button>
                <button
                    type="button"
                    className="btnSecondary"
                    disabled={!suggestion}
                    onClick={() => {
                        if (!suggestion) return;
                        onApply(suggestion.prompt, suggestion.name);
                    }}
                >
                    把建议填进「AI 提示词」
                </button>
            </div>

            {suggestion && (
                <div className="alertInfo">
                    建议提示词：<code>{suggestion.prompt}</code>
                    {suggestion.name ? `（作品名建议：${suggestion.name}）` : ""}
                </div>
            )}
            {error && <div className="alertError">{error}</div>}
        </div>
    );
}
