import { TelegramClient } from "telegram/client/TelegramClient.js";
import { StringSession } from "telegram/sessions/StringSession.js";
import { Api } from "telegram/tl/index.js";
import { Buffer } from "node:buffer";

if (typeof globalThis.Buffer === "undefined") {
  globalThis.Buffer = Buffer;
}

if (typeof globalThis.window === "undefined") {
  globalThis.window = globalThis;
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

    if (url.pathname === "/" || url.pathname === "") {
      return new Response(
        JSON.stringify({
          status: "Online",
          usage: "/video/<id>?chat=@channel&key=your_key",
          envCheck: {
            hasApiId: Boolean(env.API_ID),
            hasApiHash: Boolean(env.API_HASH),
            hasBotToken: Boolean(env.BOT_TOKEN),
            hasSecretKey: Boolean(env.SECRET_KEY),
          },
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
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

    // हर रिक्वेस्ट के लिए नया क्लाइंट बनाएं ताकि Cross-Request I/O हैंग न हो
    const stringSession = new StringSession(env.STRING_SESSION || "");
    const tg = new TelegramClient(stringSession, Number(env.API_ID), env.API_HASH, {
      connectionRetries: 2,
      useWSS: true,
    });

    try {
      await tg.start({
        botAuthToken: env.BOT_TOKEN,
      });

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

      // यदि प्लेयर सिर्फ़ फ़ाइल की जानकारी (HEAD request) मांग रहा है
      if (request.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": mimeType,
            "Accept-Ranges": "bytes",
            "Content-Length": fileSize.toString(),
          },
        });
      }

      const rangeHeader = request.headers.get("Range");

      let start = 0;
      let end = fileSize - 1;
      const ALIGN = 4096;

      if (rangeHeader) {
        const parts = rangeHeader.replace(/bytes=/, "").split("-");
        start = parseInt(parts[0], 10);
        const maxChunk = 2 * 1024 * 1024; // 2MB चंक ताकि Cloudflare CPU लिमिट से बचा जा सके
        end = parts[1]
          ? Math.min(parseInt(parts[1], 10), start + maxChunk - 1)
          : Math.min(start + maxChunk - 1, fileSize - 1);
      } else {
        const maxInitialChunk = 1 * 1024 * 1024; // 1MB शुरुआती चंक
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
        requestSize: 512 * 1024,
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
      return new Response(
        JSON.stringify({
          error: err.message,
          stack: err.stack,
        }),
        {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    } finally {
      // रिक्वेस्ट पूरी होते ही कनेक्शन साफ़-सुथरा बंद करें ताकि Worker हैंग न हो
      ctx.waitUntil(tg.disconnect().catch(() => {}));
    }
  },
};
