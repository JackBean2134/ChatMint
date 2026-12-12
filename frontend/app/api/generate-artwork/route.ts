import { NextRequest, NextResponse } from "next/server";
import { generateAiImage } from "@/lib/server/ai-image";
import { buildGatewayUrl, pinFileToPinata } from "@/lib/server/pinata";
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

    try {
        const generated = await generateAiImage(prompt, {
            apiKey: provider.apiKey,
            endpoint: provider.endpoint,
            model: provider.model,
            size: provider.size,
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
                previewUrl: buildGatewayUrl(imageCid),
                prompt,
                name: nftName,
            },
            { status: 200 }
        );
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to generate artwork";
        console.error("[generate-artwork] failed:", message);
        return NextResponse.json({ error: message }, { status: 502 });
    }
}
