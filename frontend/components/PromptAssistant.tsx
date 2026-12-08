"use client";

import { useState } from "react";

interface ChatMessage {
    role: "user" | "assistant";
    content: string;
}

interface Suggestion {
    prompt: string;
    name?: string;
}

interface PromptAssistantProps {
    initialPrompt?: string;
    onApply: (prompt: string, name?: string) => void;
}

export function PromptAssistant({ initialPrompt = "", onApply }: PromptAssistantProps) {
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [input, setInput] = useState("");
    const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const userMessage = (content: string): ChatMessage => ({ role: "user", content });
    const assistantMessage = (content: string): ChatMessage => ({ role: "assistant", content });


    const send = async () => {
        const text = (input.trim() || initialPrompt.trim()).slice(0, 800);
        if (!text || loading) return;

        const nextMessages: ChatMessage[] = [...messages, userMessage(text)].slice(-8);

        setMessages(nextMessages);
        setInput("");
        setLoading(true);
        setError(null);

        try {
            const response = await fetch("/api/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ messages: nextMessages }),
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

            <textarea
                className="textarea"
                rows={2}
                placeholder="用中文说需求，例如：想要一只在雨夜霓虹街头悬浮的折纸鹤，赛博朋克风格"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={800}
            />

            <div className="actions">
                <button type="button" className="btnSecondary" onClick={send} disabled={loading}>
                    {loading ? "AI 在改写提示词..." : "让 AI 帮我写提示词"}
                </button>
                <button
                    type="button"
                    className="btnSecondary"
                    disabled={!suggestion}
                    onClick={() => suggestion && onApply(suggestion.prompt, suggestion.name)}
                >
                    使用这段提示词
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
