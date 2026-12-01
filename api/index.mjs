// Vercel entry point.
//
// On Vercel the whole Express API runs as one Vercel Function, and the built
// dashboard (web/dist) is served from Vercel's CDN. Every /api request is sent
// here by vercel.json. Nothing about the measurements changes: each request
// still starts the compiled C++ engine (engine/bin/compression-engine, built
// during the Vercel build and bundled with this function) on the real bytes.
//
// Two settings differ from running on your own computer:
//   - Only /tmp is writable on Vercel, so the history lives there. It is
//     temporary: it is kept while a function instance stays warm and starts
//     empty again after that.
//   - Vercel refuses request bodies over 4.5 MB, so uploads are capped at 4 MB
//     and the upload page says so before a file is chosen.

process.env.DATA_DIR ??= '/tmp/compression-lab';
process.env.MAX_UPLOAD_BYTES ??= String(4 * 1024 * 1024);
process.env.MAX_RESTORE_BYTES ??= String(4 * 1024 * 1024);

// Imported after the settings above, because the server reads them on load.
const { createApp } = await import('../server/dist/app.js');

export default createApp();
