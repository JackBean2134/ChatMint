export interface NftMetadataView {
  name: string;
  description: string;
  imageUrl: string | null;
  prompt: string;
}

const DEFAULT_PUBLIC_GATEWAY = "https://gateway.pinata.cloud/ipfs";
const CID_SEGMENT_PATTERN = /^[A-Za-z0-9]{40,90}$/;

export function getPublicGatewayBase(): string {
  const raw = process.env.NEXT_PUBLIC_PINATA_GATEWAY_URL?.trim();
  return (raw || DEFAULT_PUBLIC_GATEWAY).replace(/\/+$/, "");
}

/**
 * Safely converts an ipfs:// or https:// URI to a fetchable gateway URL.
 * Rejects unsafe schemes (javascript:, data:, http:) and path traversal.
 */
export function ipfsUriToGatewayUrl(
  uri: string,
  gatewayBase: string = getPublicGatewayBase()
): string | null {
  const trimmed = uri.trim();
  if (!trimmed) return null;

  const base = gatewayBase.replace(/\/+$/, "");

  if (trimmed.startsWith("ipfs://")) {
    let rest = trimmed.slice("ipfs://".length).replace(/^\/+/, "");
    if (rest.startsWith("ipfs/")) {
      rest = rest.slice("ipfs/".length);
    }
    if (!rest || rest.includes("..")) return null;

    const [cid, ...subpath] = rest.split("/");
    if (!CID_SEGMENT_PATTERN.test(cid)) return null;

    const encodedSubpath = subpath.filter(Boolean).map(encodeURIComponent);
    return encodedSubpath.length > 0
      ? `${base}/${cid}/${encodedSubpath.join("/")}`
      : `${base}/${cid}`;
  }

  if (trimmed.startsWith("https://")) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === "https:" ? parsed.toString() : null;
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Fetches and normalizes ERC-721 metadata JSON from IPFS/HTTPS with a timeout.
 */
export async function fetchIpfsMetadata(
  tokenURI: string,
  options?: { signal?: AbortSignal; gatewayBase?: string; timeoutMs?: number }
): Promise<NftMetadataView | null> {
  const gatewayUrl = ipfsUriToGatewayUrl(tokenURI, options?.gatewayBase);
  if (!gatewayUrl) return null;

  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? 8000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetch(gatewayUrl, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;

    const raw = (await response.json()) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return null;

    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    const description = typeof raw.description === "string" ? raw.description.trim() : "";
    const rawImage = typeof raw.image === "string" ? raw.image.trim() : "";
    const imageUrl = rawImage ? ipfsUriToGatewayUrl(rawImage, options?.gatewayBase) : null;

    let prompt = "";
    if (Array.isArray(raw.attributes)) {
      const promptAttr = raw.attributes.find(
        (item): item is { trait_type?: unknown; value?: unknown } =>
          Boolean(item) &&
          typeof item === "object" &&
          (item as { trait_type?: unknown }).trait_type === "Prompt"
      );
      if (promptAttr && typeof promptAttr.value === "string") {
        prompt = promptAttr.value.trim();
      }
    }

    return { name, description, imageUrl, prompt };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", onExternalAbort);
  }
}
