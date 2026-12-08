import { NextRequest, NextResponse } from "next/server";
import { generateAiImage } from "@/lib/server/ai-image";
import {
  buildGatewayUrl,
  pinFileToPinata,
  pinJsonToPinata,
  unpinFromPinata,
  type Erc721Metadata,
} from "@/lib/server/pinata";

export const runtime = "nodejs";
export const maxDuration = 60;


interface GenerateRequestBody {
  prompt?: unknown;
  name?: unknown;
  description?: unknown;
}

const MAX_PROMPT_LENGTH = 1000;
const MAX_NAME_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 500;

export async function POST(request: NextRequest) {
  let body: GenerateRequestBody;
  try {
    body = (await request.json()) as GenerateRequestBody;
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
  const rawDescription = typeof body.description === "string" ? body.description.trim() : "";
  const description = (
    rawDescription || `AI-generated artwork minted via ChatMint. Prompt: ${prompt}`
  ).slice(0, MAX_DESCRIPTION_LENGTH);

  const pinnedCids: string[] = [];

  try {
    // 1. Generate image on server using AI_IMAGE_API_KEY
    const generated = await generateAiImage(prompt);

    // 2. Pin image file to Pinata using PINATA_JWT
    const imageCid = await pinFileToPinata({
      buffer: generated.buffer,
      filename: `chatmint-${Date.now()}.${generated.extension}`,
      mimeType: generated.mimeType,
      name: `${nftName}-image`,
    });
    pinnedCids.push(imageCid);

    // 3. Assemble ERC-721 Metadata JSON and pin to Pinata
    const metadata: Erc721Metadata = {
      name: nftName,
      description,
      image: `ipfs://${imageCid}`,
      attributes: [
        { trait_type: "Generator", value: "ChatMint AI" },
        { trait_type: "Prompt", value: prompt },
      ],
    };

    const metadataCid = await pinJsonToPinata({
      metadata,
      imageCid,
    });
    pinnedCids.push(metadataCid);

    return NextResponse.json(
      {
        tokenURI: `ipfs://${metadataCid}`,
        imageCID: imageCid,
        metadataCID: metadataCid,
        previewUrl: buildGatewayUrl(imageCid),
      },
      { status: 200 }
    );
  } catch (error) {
    // Compensating rollback: unpin any CIDs created during this failed request
    if (pinnedCids.length > 0) {
      const cleanupResults = await Promise.allSettled(
        pinnedCids.map((cid) => unpinFromPinata(cid))
      );
      cleanupResults.forEach((result, idx) => {
        if (result.status === "rejected" || (result.status === "fulfilled" && !result.value)) {
          console.error(`[generate-and-pin] Failed to unpin orphan CID ${pinnedCids[idx]}`);
        }
      });
    }

    const message = error instanceof Error ? error.message : "Failed to generate and pin artwork";
    console.error("[generate-and-pin] Pipeline failed:", message);
    return NextResponse.json(
      {
        error: message,
        rolledBackPins: pinnedCids.length,
      },
      { status: 502 }
    );
  }
}
