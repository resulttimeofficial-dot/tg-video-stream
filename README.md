# Telegram Big-File Video Streamer (GitHub + Cloudflare Workers)

Stream videos from 10MB up to 2GB+ directly from a Telegram channel using MTProto (`@mtkruto/mtkruto`), Cloudflare Workers (Byte-Range Streaming), and GitHub Pages.

## Files Included
- `index.html`: Video player frontend (Host this on **GitHub Pages**).
- `src/index.js`: Cloudflare Worker backend that handles `/video/<id>?chat=@channel&key=secret` with chunked byte-range requests.
- `package.json` & `wrangler.toml`: Cloudflare Worker configuration.

## Step 1: Get Telegram Credentials
1. Go to [my.telegram.org](https://my.telegram.org) and log in to get your `API_ID` and `API_HASH`.
2. Create a bot via [@BotFather](https://t.me/BotFather) to get your `BOT_TOKEN`.
3. **Important:** Add your bot as an **Admin** in your Telegram channel (`@yrjfvhjdjd`) so it can read messages.

## Step 2: Deploy Backend to Cloudflare Workers
1. Upload this repository to GitHub.
2. Go to **Cloudflare Dashboard > Workers & Pages > Create > Import a repository** and select your GitHub repo.
3. In Cloudflare Worker **Settings > Variables and Secrets**, add these 4 encrypted secrets:
   - `API_ID` (your Telegram API ID)
   - `API_HASH` (your Telegram API Hash)
   - `BOT_TOKEN` (your Bot Token)
   - `SECRET_KEY` (e.g., `@navinkumarraja`)
4. Deploy the worker and copy your worker URL (e.g., `https://tg-video-stream.username.workers.dev`).

## Step 3: Enable GitHub Pages (Frontend)
1. Open your GitHub repository **Settings > Pages**.
2. Under **Build and deployment**, select **Deploy from a branch** -> `main` -> `/ (root)` and save.
3. Open your GitHub Pages link, paste your Cloudflare Worker URL, and play any video!

## Direct Stream URL Format
`https://your-worker.workers.dev/video/2?chat=@yrjfvhjdjd&key=@navinkumarraja`
