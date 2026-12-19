// Zero-dependency static server for the Malfezier web app.
// Binds to loopback only: getUserMedia/AudioWorklet need a secure context, and
// http://127.0.0.1 counts as one.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = resolve(fileURLToPath(new URL('./public/', import.meta.url)));
const HOST = '127.0.0.1';
const portArg = process.argv.find((a) => a.startsWith('--port='))?.slice(7);
const FIXED_PORT = Number(portArg) || Number(process.env.PORT) || 0; // asked for by name: use it or fail
const FIRST_PORT = FIXED_PORT || 5173;
const LAST_PORT = FIXED_PORT || FIRST_PORT + 9;
const OPEN = !process.argv.includes('--no-open');
let port = FIRST_PORT;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

function resolveSafe(urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (rel.endsWith('/')) rel += 'index.html';
  const full = normalize(join(ROOT, rel));
  // Refuse anything that escapes public/ (path traversal).
  if (full !== ROOT && !full.startsWith(ROOT + sep)) return null;
  return full;
}

const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const file = resolveSafe(req.url || '/');
  if (!file) {
    res.writeHead(400).end('Bad request');
    return;
  }
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }
});

/** Is the thing already on this port another copy of Malfezier? */
async function isMalfezier(p) {
  try {
    const res = await fetch(`http://${HOST}:${p}/`, { signal: AbortSignal.timeout(1500) });
    return res.ok && (await res.text()).includes('<title>Malfezier</title>');
  } catch {
    return false;
  }
}

server.on('error', async (err) => {
  if (err.code !== 'EADDRINUSE') {
    console.error(err);
    process.exit(1);
  }
  const url = `http://${HOST}:${port}/`;
  if (await isMalfezier(port)) {
    // Already running: don't start a second copy, just show the first.
    console.log(`Malfezier is already running at ${url}`);
    if (OPEN) openBrowser(url);
    setTimeout(() => process.exit(0), 300);
  } else if (port < LAST_PORT) {
    // Settings are kept per address, so say when the port moves.
    console.log(`Port ${port} is used by another program; trying ${port + 1}. (Settings are remembered per port.)`);
    port += 1;
    server.listen(port, HOST);
  } else {
    console.error(`Port ${port} is busy. Free it, or choose another with --port=5200 (or the PORT environment variable).`);
    process.exit(1);
  }
});

server.on('listening', () => {
  const url = `http://${HOST}:${port}/`;
  console.log(`Malfezier running at ${url}  (Ctrl+C to stop)`);
  if (OPEN) openBrowser(url);
});

server.listen(port, HOST);

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]]
    : ['xdg-open', [url]];
  try {
    spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref();
  } catch {
    /* opening a browser is a convenience only */
  }
}
