import { NextRequest, NextResponse } from "next/server";
import { verifyDiscardToken } from "@/lib/server/discard-token";
import { unpinFromPinata } from "@/lib/server/pinata";

export const runtime = "nodejs";
export const maxDuration = 15;

const CID_PATTERN = /^[A-Za-z0-9]{40,90}$/;

export async function POST(request: NextRequest) {
    let body: { imageCID?: unknown; discardToken?: unknown };
    try {
        body = (await request.json()) as { imageCID?: unknown; discardToken?: unknown };
    } catch {
        return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const imageCID = typeof body.imageCID === "string" ? body.imageCID.trim() : "";
    if (!CID_PATTERN.test(imageCID)) {
        return NextResponse.json({ error: "A valid imageCID is required" }, { status: 400 });
    }

    const verification = verifyDiscardToken(imageCID, body.discardToken);
    if (!verification.ok) {
        const status = verification.reason === "server_unconfigured" ? 500 : 403;
        return NextResponse.json(
            { error: `Discard authorization rejected (${verification.reason})` },
            { status }
        );
    }

    try {
        const ok = await unpinFromPinata(imageCID);
        return NextResponse.json({ unpinned: ok, imageCID }, { status: ok ? 200 : 502 });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to unpin artwork";
        console.error("[discard-artwork] failed:", message);
        return NextResponse.json({ error: message }, { status: 502 });
    }
}
