import { NextRequest, NextResponse } from "next/server";
import { generateAiImage } from "@/lib/server/ai-image";
import { buildGatewayUrl, pinFileToPinata } from "@/lib/server/pinata";

export const runtime = "nodejs";
export const maxDuration = 60;

interface GenerateArtworkBody {
    prompt?: unknown;
    name?: unknown;
}

const MAX_PROMPT_LENGTH = 1000;
const MAX_NAME_LENGTH = 80;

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

    try {
        const generated = await generateAiImage(prompt);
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
