// Forwards the app's Solana requests from our own server instead of each visitor's browser.
// - Venue / campus Wi-Fi often blocks or rate-limits the public RPC (everyone shares one IP).
// - A paid RPC key (e.g. Helius) can go in RPC_UPSTREAM and stays secret on the server.
// Only the read/send methods this app and wallets need are allowed, so it isn't an open proxy.

const UPSTREAM = process.env.RPC_UPSTREAM ?? "https://api.devnet.solana.com";

const ALLOWED = new Set([
  "getAccountInfo",
  "getBalance",
  "getBlockHeight",
  "getEpochInfo",
  "getFeeForMessage",
  "getGenesisHash",
  "getLatestBlockhash",
  "getMinimumBalanceForRentExemption",
  "getMultipleAccounts",
  "getProgramAccounts",
  "getSignatureStatuses",
  "getSignaturesForAddress",
  "getSlot",
  "getTransaction",
  "getVersion",
  "isBlockhashValid",
  "sendTransaction",
  "simulateTransaction",
]);

type RpcRequest = { method?: unknown };

export async function POST(request: Request) {
  const body = await request.text();
  let parsed: RpcRequest | RpcRequest[];
  try {
    parsed = JSON.parse(body);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const calls = Array.isArray(parsed) ? parsed : [parsed];
  if (calls.length === 0 || calls.length > 20 || calls.some((c) => !ALLOWED.has(String(c.method)))) {
    return Response.json({ error: "Method not allowed" }, { status: 400 });
  }

  try {
    const upstream = await fetch(UPSTREAM, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      cache: "no-store",
    });
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "Upstream RPC unreachable" }, { status: 502 });
  }
}
