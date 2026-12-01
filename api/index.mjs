// Vercel entry point.
//
// On Vercel the whole Express API runs as one Vercel Function, and the built
// dashboard (web/dist) is served from Vercel's CDN. Every /api request is sent
// here by vercel.json. Nothing about the measurements changes: each request
// still starts the compiled C++ engine (engine/bin/compression-engine, built
// during the Vercel build and bundled with this function) on the real bytes.
//
// Two settings differ from running on your own computer:
//   - The history is kept in the project's Vercel Blob store (see
//     server/src/lib/blob-store.ts). Without one, it falls back to /tmp,
//     which is temporary.
//   - Vercel refuses request bodies over 4.5 MB, so uploads are capped at 4 MB
//     and the upload page says so before a file is chosen.

process.env.DATA_DIR ??= '/tmp/compression-lab';
process.env.MAX_UPLOAD_BYTES ??= String(4 * 1024 * 1024);
process.env.MAX_RESTORE_BYTES ??= String(4 * 1024 * 1024);

// Imported after the settings above, because the server reads them on load.
const { createApp } = await import('../server/dist/app.js');

export default createApp();
