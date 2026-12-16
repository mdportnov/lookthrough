import { describe, expect, it } from "vitest";
import { createHttpClient, type FetchLike, HttpError } from "../src/http.ts";
import { jsonRpcRequest, RpcError, recordingRequest, replayRequest } from "../src/rpc.ts";

const answer = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body });

describe("http client", () => {
  it("retries 5xx and network errors, then returns body with provenance", async () => {
    const seq: (() => ReturnType<FetchLike>)[] = [
      async () => answer(503),
      async () => {
        throw new TypeError("fetch failed");
      },
      async () => answer(200, { data: 1 }),
    ];
    let calls = 0;
    const seen: string[] = [];
    const http = createHttpClient({
      fetch: () => (seq[calls++] as () => ReturnType<FetchLike>)(),
      backoffMs: 0,
      now: () => new Date("2026-12-01T12:00:00.123Z"),
      onResponse: (url) => seen.push(url),
    });
    const res = await http.getJson<{ data: number }>("https://api.example.org/x");
    expect(calls).toBe(3);
    expect(res).toEqual({ body: { data: 1 }, url: "https://api.example.org/x", fetchedAt: "2026-12-01T12:00:00Z" });
    expect(seen).toEqual(["https://api.example.org/x"]);
  });

  it("fails fast on 4xx and gives up after the retry budget", async () => {
    let calls = 0;
    const count =
      (status: number): FetchLike =>
      async () => {
        calls++;
        return answer(status);
      };
    const http404 = createHttpClient({ fetch: count(404), backoffMs: 0 });
    await expect(http404.getJson("https://api.example.org/x")).rejects.toBeInstanceOf(HttpError);
    expect(calls).toBe(1);
    calls = 0;
    const http500 = createHttpClient({ fetch: count(500), backoffMs: 0, retries: 2 });
    await expect(http500.getJson("https://api.example.org/x")).rejects.toThrow("HTTP 500 from api.example.org");
    expect(calls).toBe(3);
  });
});

describe("json-rpc transport", () => {
  const SECRET_URL = "https://rpc.example.org/v2/sk_live_secret_key";

  it("never puts the RPC URL (which may hold a key) into errors", async () => {
    const failing = (async () => {
      throw new TypeError(`connect ECONNREFUSED ${SECRET_URL}`);
    }) as unknown as typeof fetch;
    const request = jsonRpcRequest(SECRET_URL, { fetch: failing, retries: 1, backoffMs: 0 });
    const err = await request({ method: "eth_blockNumber" }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain("sk_live");
    expect((err as Error).message).not.toContain("rpc.example.org");
  });

  it("surfaces JSON-RPC errors without retrying", async () => {
    let calls = 0;
    const f = (async () => {
      calls++;
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "execution reverted" } }),
      );
    }) as unknown as typeof fetch;
    const request = jsonRpcRequest(SECRET_URL, { fetch: f, backoffMs: 0 });
    await expect(request({ method: "eth_call", params: [] })).rejects.toThrow("RPC error -32000: server error");
    expect(calls).toBe(1);
  });

  it("records and replays by method and params", async () => {
    const sink: Record<string, unknown> = {};
    const live = recordingRequest(async ({ params }) => `0x${(params as number[])[0]}`, sink);
    expect(await live({ method: "m", params: [7] })).toBe("0x7");
    const replay = replayRequest(sink);
    expect(await replay({ method: "m", params: [7] })).toBe("0x7");
    await expect(replay({ method: "m", params: [8] })).rejects.toThrow("not recorded: m");
  });

  const seq = (...bodies: (number | object)[]) => {
    let calls = 0;
    const f = (async () => {
      const b = bodies[Math.min(calls++, bodies.length - 1)];
      return typeof b === "number" ? new Response("{}", { status: b }) : new Response(JSON.stringify(b));
    }) as unknown as typeof fetch;
    return { f, calls: () => calls };
  };

  it("does not retry 4xx and keeps the HTTP status in the error (M10)", async () => {
    const s = seq(401);
    const request = jsonRpcRequest(SECRET_URL, { fetch: s.f, backoffMs: 0 });
    await expect(request({ method: "eth_call", params: [] })).rejects.toThrow(
      "RPC eth_call failed: HTTP 401: unauthorized",
    );
    expect(s.calls()).toBe(1);
  });

  it("retries 429 and reports it as such when the budget runs out", async () => {
    const s = seq(429);
    const request = jsonRpcRequest(SECRET_URL, { fetch: s.f, backoffMs: 0, retries: 2 });
    await expect(request({ method: "eth_call", params: [] })).rejects.toThrow(
      "RPC eth_call failed: HTTP 429: rate limited",
    );
    expect(s.calls()).toBe(3);
  });

  it("retries JSON-RPC rate-limit errors with backoff", async () => {
    const limited = { jsonrpc: "2.0", id: 1, error: { code: -32005, message: "limit exceeded" } };
    const s = seq(limited, limited, { jsonrpc: "2.0", id: 1, result: "0x1" });
    const request = jsonRpcRequest(SECRET_URL, { fetch: s.f, backoffMs: 0 });
    expect(await request({ method: "eth_blockNumber" })).toBe("0x1");
    expect(s.calls()).toBe(3);
  });

  it("keeps timeout, network and invalid-body errors distinct", async () => {
    const timeout = (async () => {
      throw Object.assign(new Error("t"), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    await expect(jsonRpcRequest(SECRET_URL, { fetch: timeout, retries: 0 })({ method: "m" })).rejects.toThrow(
      "RPC m failed: timeout",
    );
    const garbage = (async () => new Response("<html>")) as unknown as typeof fetch;
    await expect(jsonRpcRequest(SECRET_URL, { fetch: garbage, retries: 0 })({ method: "m" })).rejects.toThrow(
      "RPC m failed: invalid JSON response",
    );
  });

  it("keeps only a structured error, never provider text", async () => {
    const echo = (async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32602, message: `bad ${SECRET_URL} sk_live_secret_key` },
        }),
      )) as unknown as typeof fetch;
    const err = await jsonRpcRequest(SECRET_URL, { fetch: echo })({ method: "eth_call" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RpcError);
    expect((err as RpcError).info).toEqual({
      kind: "jsonrpc",
      rpcCode: -32602,
      message: "RPC error -32602: invalid params",
    });
    expect((err as RpcError).message).toBe("RPC error -32602: invalid params");
  });
});
