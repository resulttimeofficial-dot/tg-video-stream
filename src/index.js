import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions";
import { Api } from "telegram/tl";
import { Buffer } from "node:buffer";

let client = null;

async function getTelegramClient(env) {
  if (!client) {
    const sessionStr = env.STRING_SESSION || "";
    const stringSession = new StringSession(sessionStr);
    client = new TelegramClient(stringSession, Number(env.API_ID), env.API_HASH, {
      connectionRetries: 5,
      useWSS: true,
    });
    await client.start({
      botAuthToken: env.BOT_TOKEN,
    });
  }
  return client;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Range, Content-Type",
      "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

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
      const messages = await tg.getMessages(chat, { ids: [messageId] });
      const message = messages && messages[0];

      if (!message || !message.media) {
        return new Response("Video or media not found in this message", {
          status: 404,
          headers: corsHeaders,
        });
      }

      const doc = message.media.document;
      if (!doc) {
        return new Response("Message does not contain a downloadable video/document", {
          status: 404,
          headers: corsHeaders,
        });
      }

      const fileSize = Number(doc.size);
      const mimeType = doc.mimeType || "video/mp4";
      const rangeHeader = request.headers.get("Range");

      let start = 0;
      let end = fileSize - 1;

      // Telegram MTProto download requires offset aligned to 4096 bytes (4KB)
      const ALIGN = 4096;

      if (rangeHeader) {
        const parts = rangeHeader.replace(/bytes=/, "").split("-");
        start = parseInt(parts[0], 10);
        const maxChunk = 4 * 1024 * 1024; // 4MB chunk
        end = parts[1]
          ? Math.min(parseInt(parts[1], 10), start + maxChunk - 1)
          : Math.min(start + maxChunk - 1, fileSize - 1);
      } else {
        const maxInitialChunk = 2 * 1024 * 1024; // 2MB initial chunk
        end = Math.min(maxInitialChunk - 1, fileSize - 1);
      }

      const alignedStart = Math.floor(start / ALIGN) * ALIGN;
      const skipBytes = start - alignedStart;
      const requestedLength = end - start + 1;
      const downloadLimit = Math.ceil((requestedLength + skipBytes) / ALIGN) * ALIGN;

      const fileLocation = new Api.InputDocumentFileLocation({
        id: doc.id,
        accessHash: doc.accessHash,
        fileReference: doc.fileReference,
        thumbSize: "",
      });

      const chunks = [];
      let totalDownloaded = 0;

      for await (const chunk of tg.iterDownload({
        file: fileLocation,
        offset: BigInt(alignedStart),
        limit: downloadLimit,
        requestSize: 512 * 1024, // 512KB per MTProto request
        dcId: doc.dcId,
      })) {
        chunks.push(chunk);
        totalDownloaded += chunk.length;
        if (totalDownloaded >= requestedLength + skipBytes) {
          break;
        }
      }

      const fullBuffer = Buffer.concat(chunks);
      const slicedBuffer = fullBuffer.subarray(skipBytes, skipBytes + requestedLength);

      const responseHeaders = {
        ...corsHeaders,
        "Content-Type": mimeType,
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes ${start}-${start + slicedBuffer.length - 1}/${fileSize}`,
        "Content-Length": slicedBuffer.length.toString(),
      };

      return new Response(slicedBuffer, {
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
