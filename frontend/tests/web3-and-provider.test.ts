import test from "node:test";
import assert from "node:assert/strict";
import { ipfsUriToGatewayUrl } from "../lib/ipfs.ts";
import { fetchMintedLogsChunked, mergeMintedEvents, type MintedEventRecord } from "../lib/events.ts";
import { resolveProvider, ProviderConfigError } from "../lib/server/provider-override.ts";
import { collectImageCandidates } from "../lib/server/ai-image.ts";

const CID_V0 = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";

test("ipfsUriToGatewayUrl resolves valid ipfs and https URIs and blocks unsafe schemes", () => {
  assert.equal(
    ipfsUriToGatewayUrl(`ipfs://${CID_V0}`, "https://gateway.example.com/ipfs"),
    `https://gateway.example.com/ipfs/${CID_V0}`
  );
  assert.equal(
    ipfsUriToGatewayUrl(`ipfs://ipfs/${CID_V0}/meta.json`, "https://gateway.example.com/ipfs/"),
    `https://gateway.example.com/ipfs/${CID_V0}/meta.json`
  );
  assert.equal(ipfsUriToGatewayUrl("https://cdn.example.com/art.png"), "https://cdn.example.com/art.png");
  assert.equal(ipfsUriToGatewayUrl("javascript:alert(1)"), null);
  assert.equal(ipfsUriToGatewayUrl(`ipfs://${CID_V0}/../secret`), null);
});

test("fetchMintedLogsChunked adaptively shrinks chunk on RPC range error and sorts newest first", async () => {
  const ranges: Array<[bigint, bigint]> = [];
  const result = await fetchMintedLogsChunked({
    latestBlock: 10_000n,
    deployBlock: 0n,
    chunkSize: 8_000n,
    minChunkSize: 2_000n,
    fetchRange: async (from, to) => {
      ranges.push([from, to]);
      if (to - from + 1n > 4_000n) {
        throw new Error("eth_getLogs block range limit exceeded");
      }
      if (from <= 2_000n && to >= 2_000n) {
        return [
          {
            args: {
              minter: "0x1111111111111111111111111111111111111111",
              tokenId: 1n,
              tokenURI: `ipfs://${CID_V0}`,
              paidAmount: 0n,
            },
            blockNumber: 2_000n,
            transactionHash:
              "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            logIndex: 0,
          },
        ];
      }
      if (from <= 9_000n && to >= 9_000n) {
        return [
          {
            args: {
              minter: "0x2222222222222222222222222222222222222222",
              tokenId: 2n,
              tokenURI: `ipfs://${CID_V0}`,
              paidAmount: 1000000000000000n,
            },
            blockNumber: 9_000n,
            transactionHash:
              "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            logIndex: 0,
          },
        ];
      }
      return [];
    },
  });

  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].tokenId, 2n);
  assert.equal(result.items[1].tokenId, 1n);
  assert.ok(ranges.length >= 3);
});

test("mergeMintedEvents deduplicates identical transaction logs", () => {
  const sample: MintedEventRecord = {
    minter: "0x1111111111111111111111111111111111111111",
    tokenId: 3n,
    tokenURI: `ipfs://${CID_V0}`,
    paidAmount: 0n,
    blockNumber: 100n,
    transactionHash: "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    logIndex: 1,
  };
  const merged = mergeMintedEvents([sample], [sample]);
  assert.equal(merged.length, 1);
});

test("resolveProvider blocks SSRF endpoints outside ALLOWED_HOSTS", () => {
  assert.throws(
    () =>
      resolveProvider(
        {
          apiKey: "sk-test",
          endpoint: "https://169.254.169.254/latest/meta-data",
          model: "gpt-4o-mini",
        },
        {}
      ),
    ProviderConfigError
  );

  const resolved = resolveProvider(
    {
      apiKey: "sk-test",
      endpoint: "https://api.deepseek.com/v1/chat/completions",
      model: "deepseek-chat",
    },
    {}
  );
  assert.equal(resolved.fromClient, true);
  assert.equal(resolved.model, "deepseek-chat");
});

test("collectImageCandidates extracts images across diverse provider schemas", () => {
  // 1. Bare string array (e.g. Replicate / custom relays)
  assert.deepEqual(
    collectImageCandidates({ images: ["https://cdn.example.com/a.png"] }),
    [{ kind: "url", value: "https://cdn.example.com/a.png" }]
  );

  // 2. Markdown image inside chat completions content
  const md = collectImageCandidates({
    choices: [{ message: { content: "Here is your artwork:\n![nft](https://cdn.example.com/b.webp)" } }],
  });
  assert.equal(md[0]?.kind, "url");
  assert.equal(md[0]?.value, "https://cdn.example.com/b.webp");

  // 3. Gemini inlineData format
  const fakePngB64 = `iVBORw0KGgo${"A".repeat(80)}`;
  assert.deepEqual(
    collectImageCandidates({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: fakePngB64 } }] } }],
    }),
    [{ kind: "base64", value: fakePngB64, mimeType: "image/png" }]
  );

  // 4. Custom nested key name + error subtree ignored
  assert.deepEqual(
    collectImageCandidates({
      error: { link: "https://docs.example.com/errors" },
      result: { task: { img_url: "https://cdn.example.com/c.jpg" } },
    }),
    [{ kind: "url", value: "https://cdn.example.com/c.jpg" }]
  );
});
