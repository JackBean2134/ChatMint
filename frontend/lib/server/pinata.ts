if (typeof window !== "undefined") {
  throw new Error("pinata server module must never be imported in client code");
}

const PINATA_API_BASE = "https://api.pinata.cloud";

export interface PinataPinResponse {
  IpfsHash: string;
  PinSize: number;
  Timestamp: string;
}

export interface Erc721Metadata {
  name: string;
  description: string;
  image: string;
  attributes: Array<{ trait_type: string; value: string }>;
}

function getPinataJwt(): string {
  const jwt = process.env.PINATA_JWT;
  if (!jwt) {
    throw new Error("Missing PINATA_JWT on server");
  }
  return jwt;
}

/**
 * Pins raw image bytes to Pinata IPFS and returns the resulting CID.
 */
export async function pinFileToPinata(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  name: string;
}): Promise<string> {
  const jwt = getPinataJwt();
  const formData = new FormData();
  const blob = new Blob([new Uint8Array(params.buffer)], { type: params.mimeType });
  formData.append("file", blob, params.filename);
  formData.append(
    "pinataMetadata",
    JSON.stringify({
      name: params.name,
      keyvalues: {
        app: "ChatMint",
        stage: "image",
      },
    })
  );

  const response = await fetch(`${PINATA_API_BASE}/pinning/pinFileToIPFS`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${jwt}`,
    },
    body: formData,
    cache: "no-store",
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Pinata image upload failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }

  const data = (await response.json()) as PinataPinResponse;
  if (!data.IpfsHash) {
    throw new Error("Pinata image upload response missing IpfsHash");
  }
  return data.IpfsHash;
}

/**
 * Pins ERC-721 metadata JSON to Pinata IPFS and returns the metadata CID.
 */
export async function pinJsonToPinata(params: {
  metadata: Erc721Metadata;
  imageCid: string;
}): Promise<string> {
  const jwt = getPinataJwt();

  const response = await fetch(`${PINATA_API_BASE}/pinning/pinJSONToIPFS`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${jwt}`,
    },
    body: JSON.stringify({
      pinataMetadata: {
        name: `${params.metadata.name}-metadata.json`,
        keyvalues: {
          app: "ChatMint",
          stage: "metadata",
          imageCid: params.imageCid,
        },
      },
      pinataContent: params.metadata,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Pinata metadata upload failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`
    );
  }

  const data = (await response.json()) as PinataPinResponse;
  if (!data.IpfsHash) {
    throw new Error("Pinata metadata upload response missing IpfsHash");
  }
  return data.IpfsHash;
}

/**
 * Unpins a CID from Pinata to roll back partial uploads when a downstream step fails.
 */
export async function unpinFromPinata(cid: string): Promise<boolean> {
  const jwt = getPinataJwt();
  const response = await fetch(`${PINATA_API_BASE}/pinning/unpin/${encodeURIComponent(cid)}`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${jwt}`,
    },
    cache: "no-store",
  });

  // 200 = unpinned, 404 = already absent
  return response.ok || response.status === 404;
}

export function buildGatewayUrl(cid: string): string {
  const base = (process.env.PINATA_GATEWAY_URL || "https://gateway.pinata.cloud/ipfs").replace(/\/+$/, "");
  return `${base}/${cid}`;
}
