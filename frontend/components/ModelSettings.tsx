"use client";

import { CHAT_PRESETS, IMAGE_PRESETS, type ProviderPreset } from "@/lib/ai-providers";

export interface ChannelSettings {
    presetId: string;
    apiKey: string;
    endpoint: string;
    model: string;
    size: string;
}

export function defaultChannel(presets: ProviderPreset[]): ChannelSettings {
    const preset = presets[0];
    return {
        presetId: preset.id,
        apiKey: "",
        endpoint: preset.endpoint,
        model: preset.model,
        size: "",
    };
}

interface ModelSettingsProps {
    chat: ChannelSettings;
    image: ChannelSettings;
    onChatChange: (next: ChannelSettings) => void;
    onImageChange: (next: ChannelSettings) => void;
}

export function ModelSettings({ chat, image, onChatChange, onImageChange }: ModelSettingsProps) {
    return (
        <details className="modelSettings">
            <summary>模型设置：换厂商 / 用你自己的 API Key（可选）</summary>
            <p className="settingsHint">
                对话和生图可以分别选厂商，默认走部署方配置。你填的 Key 只随这一次请求发到本站服务端并立即转发给对应厂商，不写数据库、不写日志，缓存在本标签页的 sessionStorage 里，关闭标签页即清除。
            </p>
            <ChannelEditor
                title="对话（提示词优化）"
                presets={CHAT_PRESETS}
                value={chat}
                onChange={onChatChange}
                showSize={false}
            />
            <ChannelEditor
                title="生图"
                presets={IMAGE_PRESETS}
                value={image}
                onChange={onImageChange}
                showSize
            />
        </details>
    );
}

interface ChannelEditorProps {
    title: string;
    presets: ProviderPreset[];
    value: ChannelSettings;
    onChange: (next: ChannelSettings) => void;
    showSize: boolean;
}

function ChannelEditor({ title, presets, value, onChange, showSize }: ChannelEditorProps) {
    const preset = presets.find((item) => item.id === value.presetId) ?? presets[0];

    return (
        <div className="settingsBlock">
            <h3>{title}</h3>

            <label className="fieldLabel" htmlFor={`${title}-preset`}>
                厂商 / 区域
            </label>
            <select
                id={`${title}-preset`}
                className="input"
                value={preset.id}
                onChange={(e) => {
                    const next = presets.find((item) => item.id === e.target.value) ?? presets[0];
                    onChange({
                        ...value,
                        presetId: next.id,
                        endpoint: next.endpoint,
                        model: next.model,
                    });
                }}
            >
                {presets.map((item) => (
                    <option key={item.id} value={item.id}>
                        {item.label}
                    </option>
                ))}
            </select>
            {preset.keyUrl ? (
                <a className="settingsLink" href={preset.keyUrl} target="_blank" rel="noreferrer">
                    去申请 / 查看该厂商 Key ↗
                </a>
            ) : null}

            <label className="fieldLabel" htmlFor={`${title}-key`}>
                API Key（留空则用部署方配置）
            </label>
            <input
                id={`${title}-key`}
                className="input"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={value.apiKey}
                placeholder={preset.keyHint || "粘贴你的 Key"}
                onChange={(e) => onChange({ ...value, apiKey: e.target.value })}
            />

            <label className="fieldLabel" htmlFor={`${title}-endpoint`}>
                接入点（Endpoint）
            </label>
            <input
                id={`${title}-endpoint`}
                className="input"
                value={value.endpoint}
                placeholder="https://…/v1/chat/completions"
                onChange={(e) => onChange({ ...value, endpoint: e.target.value })}
            />

            <label className="fieldLabel" htmlFor={`${title}-model`}>
                模型 / 推理接入点 ID
            </label>
            <input
                id={`${title}-model`}
                className="input"
                value={value.model}
                placeholder={preset.model || "例如 gpt-4o-mini、deepseek-chat、ep-xxxxxxxx"}
                onChange={(e) => onChange({ ...value, model: e.target.value })}
            />

            {showSize ? (
                <>
                    <label className="fieldLabel" htmlFor={`${title}-size`}>
                        图片尺寸（可选，留空默认 1024x1024）
                    </label>
                    <input
                        id={`${title}-size`}
                        className="input"
                        value={value.size}
                        placeholder="1024x1024"
                        onChange={(e) => onChange({ ...value, size: e.target.value })}
                    />
                </>
            ) : null}
        </div>
    );
}
