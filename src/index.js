import { Client, StorageMemory } from "@mtkruto/mtkruto";

let client = null;

async function getTelegramClient(env) {
  if (!client) {
    client = new Client({
      storage: new StorageMemory(),
      apiId: Number(env.API_ID),
      apiHash: env.API_HASH,
    });
    await client.start({ botToken: env.BOT_TOKEN });
  }
  return client;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // CORS headers for GitHub Pages player
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Range, Content-Type",
      "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    // Match route: /video/<message_id>?chat=@channel&key=secret
    const match = url.pathname.match(/^\/video\/(\d+)$/);
    if (!match) {
      return new Response("Invalid Route. Use /video/<id>?chat=@channel&key=your_key", {
        status: 400,
        headers: corsHeaders,
      });
    }

    const messageId = Number(match[1]);
    const chat = url.searchParams.get("chat");
    const key = url.searchParams.get("key");

    // Verify access key
    if (!env.SECRET_KEY || key !== env.SECRET_KEY) {
      return new Response("Unauthorized: Invalid Key", {
        status: 403,
        headers: corsHeaders,
      });
    }

    if (!chat) {
      return new Response("Missing 'chat' parameter", {
        status: 400,
        headers: corsHeaders,
      });
    }

    try {
      const tg = await getTelegramClient(env);
      const message = await tg.getMessage(chat, messageId);

      if (!message) {
        return new Response("Message not found", { status: 404, headers: corsHeaders });
      }

      const media = message.video || message.document;
      if (!media) {
        return new Response("No video or document found in this message", {
          status: 404,
          headers: corsHeaders,
        });
      }

      const fileSize = media.fileSize;
      const mimeType = media.mimeType || "video/mp4";
      const rangeHeader = request.headers.get("Range");

      let start = 0;
      let end = fileSize - 1;

      if (rangeHeader) {
        const parts = rangeHeader.replace(/bytes=/, "").split("-");
        start = parseInt(parts[0], 10);
        // Limit each chunk to 5MB to stay well within Cloudflare Worker memory limits
        const maxChunk = 5 * 1024 * 1024;
        end = parts[1] ? Math.min(parseInt(parts[1], 10), start + maxChunk - 1) : Math.min(start + maxChunk - 1, fileSize - 1);
      } else {
        const maxInitialChunk = 2 * 1024 * 1024;
        end = Math.min(maxInitialChunk - 1, fileSize - 1);
      }

      const contentLength = end - start + 1;

      // Download only the requested byte range via MTProto
      const chunks = [];
      let currentOffset = 0;

      for await (const chunk of tg.download(media.fileId, {
        offset: start,
        limit: contentLength,
      })) {
        chunks.push(chunk);
        currentOffset += chunk.length;
        if (currentOffset >= contentLength) break;
      }

      const body = new Uint8Array(currentOffset);
      let pos = 0;
      for (const chunk of chunks) {
        body.set(chunk, pos);
        pos += chunk.length;
      }

      const responseHeaders = {
        ...corsHeaders,
        "Content-Type": mimeType,
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes ${start}-${start + body.length - 1}/${fileSize}`,
        "Content-Length": body.length.toString(),
      };

      return new Response(body, {
        status: 206,
        headers: responseHeaders,
      });
    } catch (err) {
      return new Response(`Stream Error: ${err.message}`, {
        status: 500,
        headers: corsHeaders,
      });
    }
  },
};
