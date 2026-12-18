import { NextRequest, NextResponse } from "next/server";
import { generateAiImage, ImageDownloadError } from "@/lib/server/ai-image";
import { issueDiscardToken } from "@/lib/server/discard-token";
import { buildGatewayUrl, pinFileToPinata } from "@/lib/server/pinata";
import { preferB64ForEndpoint } from "@/lib/ai-providers";
import {
    ProviderConfigError,
    resolveProvider,
    type ResolvedProvider,
} from "@/lib/server/provider-override";

export const runtime = "nodejs";
export const maxDuration = 120;

interface GenerateArtworkBody {
    prompt?: unknown;
    name?: unknown;
    provider?: unknown;
}

const MAX_PROMPT_LENGTH = 1000;
const MAX_NAME_LENGTH = 80;
const DEFAULT_IMAGE_URL = "https://api.openai.com/v1/images/generations";
const DEFAULT_IMAGE_MODEL = "gpt-image-1";

export async function POST(request: NextRequest) {
    let body: GenerateArtworkBody;
    try {
        body = (await request.json()) as GenerateArtworkBody;
    } catch {
        return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) {
        return NextResponse.json({ error: "Prompt is required" }, { status: 400 });
    }
    if (prompt.length > MAX_PROMPT_LENGTH) {
        return NextResponse.json(
            { error: `Prompt exceeds maximum length of ${MAX_PROMPT_LENGTH} characters` },
            { status: 400 }
        );
    }

    const rawName = typeof body.name === "string" ? body.name.trim() : "";
    const nftName = (rawName || `ChatMint #${Date.now()}`).slice(0, MAX_NAME_LENGTH);

    let provider: ResolvedProvider;
    try {
        provider = resolveProvider(body.provider, {
            apiKey: process.env.AI_IMAGE_API_KEY,
            endpoint: process.env.AI_IMAGE_API_URL || DEFAULT_IMAGE_URL,
            model: process.env.AI_IMAGE_MODEL || DEFAULT_IMAGE_MODEL,
        });
    } catch (error) {
        const message = error instanceof ProviderConfigError ? error.message : "生图模型配置不可用";
        return NextResponse.json({ error: message }, { status: 400 });
    }

    // 只有确认支持 response_format=b64_json 的接入点才请求 base64，其余按厂商默认走 url
    const requestedB64 =
        provider.preferB64 === true ||
        process.env.AI_IMAGE_RESPONSE_FORMAT === "b64_json" ||
        preferB64ForEndpoint(provider.endpoint);

    try {
        const generated = await generateAiImage(prompt, {
            apiKey: provider.apiKey,
            endpoint: provider.endpoint,
            model: provider.model,
            size: provider.size,
            preferB64: requestedB64,
        });
        const imageCid = await pinFileToPinata({
            buffer: generated.buffer,
            filename: `chatmint-${Date.now()}.${generated.extension}`,
            mimeType: generated.mimeType,
            name: `${nftName}-image`,
        });

        return NextResponse.json(
            {
                imageCID: imageCid,
                discardToken: issueDiscardToken(imageCid),
                previewUrl: buildGatewayUrl(imageCid),
                prompt,
                name: nftName,
            },
            { status: 200 }
        );
    } catch (error) {
        // 图已经生成出来了，只是没转存成功：把原链接交给页面，至少能看见这张图
        if (error instanceof ImageDownloadError) {
            console.error("[generate-artwork] download failed:", error.message);
            return NextResponse.json(
                {
                    error: error.message,
                    previewUrl: error.sourceUrl,
                    ipfsReady: false,
                    prompt,
                    name: nftName,
                },
                { status: 502 }
            );
        }

        const message = error instanceof Error ? error.message : "Failed to generate artwork";
        console.error("[generate-artwork] failed:", message);
        return NextResponse.json({ error: message }, { status: 502 });
    }
}
