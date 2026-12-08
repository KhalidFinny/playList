/**
 * Preview resolver on its own.
 *
 * The production Worker forwards `/api/preview/*` here, because YouTube refuses
 * the tracks it bot-checks when the request comes from Cloudflare's addresses.
 * This entry serves only those routes: resolving audio needs no database and no
 * socket state, so it stays up when Postgres or Redis does not.
 */
import { createServer } from "http";
import { getAudioStream } from "./src/services/preview";
import { isValidVideoId, proxyAudioStream } from "./src/services/preview/proxy";

const PORT = Number(process.env.PREVIEW_PORT ?? 3001);
const BASE = `http://${process.env.PREVIEW_HOST ?? "127.0.0.1"}:${PORT}`;

const json = (res: import("http").ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Range");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", BASE);
  const [, videoId = "", action] = /^\/api\/preview\/([^/]+)(?:\/(stream))?$/.exec(url.pathname) ?? [];
  if (!isValidVideoId(videoId)) {
    json(res, 404, { error: "Not found" });
    return;
  }

  const fresh = url.searchParams.get("fresh") === "1";

  try {
    if (action === "stream") {
      await proxyAudioStream(videoId, req, res, { fresh });
      return;
    }

    const stream = await getAudioStream(videoId, fresh);
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(
      JSON.stringify({
        url: `/api/preview/${videoId}/stream`,
        mimeType: stream.mimeType,
        loudnessLufs: stream.loudnessLufs,
        contentLength: stream.contentLength,
      }),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[PREVIEW] Failed for ${videoId}:`, message);
    if (!res.headersSent) json(res, 502, { error: "Failed to get audio stream" });
    else if (!res.writableEnded) res.end();
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`[PREVIEW] resolver listening on ${BASE}`));
