import { NextRequest, NextResponse } from "next/server";
import { pinJsonToPinata, type Erc721Metadata } from "@/lib/server/pinata";

export const runtime = "nodejs";
export const maxDuration = 30;

interface PinMetadataBody {
    imageCID?: unknown;
    name?: unknown;
    description?: unknown;
    prompt?: unknown;
}

const MAX_NAME_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_PROMPT_LENGTH = 1000;
const CID_PATTERN = /^[A-Za-z0-9]{40,90}$/;

export async function POST(request: NextRequest) {
    let body: PinMetadataBody;
    try {
        body = (await request.json()) as PinMetadataBody;
    } catch {
        return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const imageCID = typeof body.imageCID === "string" ? body.imageCID.trim() : "";
    if (!CID_PATTERN.test(imageCID)) {
        return NextResponse.json({ error: "A valid imageCID is required" }, { status: 400 });
    }

    const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, MAX_PROMPT_LENGTH) : "";
    const nftName = (typeof body.name === "string" && body.name.trim()
        ? body.name.trim()
        : `ChatMint #${Date.now()}`
    ).slice(0, MAX_NAME_LENGTH);
    const description = (
        typeof body.description === "string" && body.description.trim()
            ? body.description.trim()
            : `AI-generated artwork minted via ChatMint.${prompt ? ` Prompt: ${prompt}` : ""}`
    ).slice(0, MAX_DESCRIPTION_LENGTH);

    const metadata: Erc721Metadata = {
        name: nftName,
        description,
        image: `ipfs://${imageCID}`,
        attributes: [
            { trait_type: "Generator", value: "ChatMint AI" },
            ...(prompt ? [{ trait_type: "Prompt", value: prompt }] : []),
        ],
    };

    try {
        const metadataCid = await pinJsonToPinata({ metadata, imageCid: imageCID });
        return NextResponse.json(
            { metadataCID: metadataCid, tokenURI: `ipfs://${metadataCid}` },
            { status: 200 }
        );
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to pin metadata";
        console.error("[pin-metadata] failed:", message);
        return NextResponse.json({ error: message }, { status: 502 });
    }
}
