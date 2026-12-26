import { resolveRuntimeOptions, type ServerOptions } from './runtime-config.ts';
import { operationalPrefix } from './firebase/operational.ts';
import { studioRunner } from './studio-client.ts';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { openDatabase } from './db.ts';
import { probeScanner, readFixtures } from './scanner.ts';
import { createApi } from './service.ts';
import { json } from './http-response.ts';
import { HttpError, withCookieScope } from './security.ts';

const pagePolicy = [
  "default-src 'none'",
  // The hash authorizes the existing inline theme bootstrap without changing the approved HTML.
  "script-src 'self' 'wasm-unsafe-eval' 'sha256-3CS6Fo9HvzZScl5fomdyzEcP9bxmFrcX37uMMmJR6j8='",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https://avatars.githubusercontent.com https://lh3.googleusercontent.com",
  "connect-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
const mime: Record<string, string> = {
  '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.json':'application/json', '.svg':'image/svg+xml',
  '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp', '.glb':'model/gltf-binary',
  '.wasm':'application/wasm', '.woff2':'font/woff2', '.txt':'text/plain; charset=utf-8',
  '.md':'text/markdown; charset=utf-8', '.ico':'image/x-icon',
};

async function serve(req: IncomingMessage, res: ServerResponse, url: URL, dist: string, firebaseWeb?:{authDomain:string}) {
  if (!['GET','HEAD'].includes(req.method ?? 'GET')) return json(res, 405, {error:'Method not allowed.'});
  const pathname = decodeURIComponent(url.pathname);
  const parts = pathname.split('/');
  if (parts.some(part => part.startsWith('.') || part.includes('\\') || part.includes('\0'))) return json(res, 404, {error:'Not found.'});
  let file = resolve(dist, '.' + pathname);
  if (!extname(file) || pathname === '/') file = resolve(dist, 'index.html');
  try {
    file = await realpath(file);
    if (!file.startsWith(dist + sep)) return json(res, 404, {error:'Not found.'});
    const info = await stat(file);
    if (!info.isFile()) return json(res, 404, {error:'Not found.'});
    const ext = extname(file);
    if (!Object.hasOwn(mime, ext)) return json(res, 404, {error:'Not found.'});
    if (ext === '.html') {
      const authFrame=firebaseWeb?.authDomain;
      const connect=authFrame==='codesentinel-d67ca.firebaseapp.com'&&
        (pathname==='/signin'||pathname==='/signup'||pathname.startsWith('/auth/')||pathname.startsWith('/app'));
      const policy=connect?pagePolicy
        .replace("script-src 'self'", "script-src 'self' https://apis.google.com")
        .replace("connect-src 'self'", "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://apis.google.com")
        + "; frame-src https://codesentinel-d67ca.firebaseapp.com https://accounts.google.com https://apis.google.com"
        :pagePolicy;
      res.setHeader('Content-Security-Policy',policy);
    }
    // Only the content-addressed legacy texture worker may construct JavaScript.
    // It needs neither outbound requests nor the ability to import scripts.
    if (/^\/assets\/codesentinel-basis-worker-[a-f0-9]{64}\.js$/.test(pathname)) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-eval'; connect-src 'none'; worker-src 'none'");
    }
    res.writeHead(200, {
      'Content-Type':mime[ext]!,
      'Content-Length':info.size,
      'Cache-Control':file.startsWith(dist + sep + 'assets' + sep) ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options':'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch { return json(res, 404, {error:'Static file not found. Build the connected frontend first.'}); }
}

// Load configuration, open the database and serve the frontend and API on one origin.
export async function startServer(options: ServerOptions = {}) {
  const {
    dbPath, host, port, origin, registrationCode, engine, scannerDisabled, assets, github, githubApp, detective,
    studioSocket, firebaseHosted, operationalStore, appCheck, accountSecurity, url, loopbackHttp,
  } = resolveRuntimeOptions(options);
  const [fixtures, engineReady] = await Promise.all([readFixtures(), scannerDisabled ? false : probeScanner(engine)]);
  const dist = await realpath(assets).catch(() => resolve(assets));
  if (dbPath !== ':memory:') {
    const databaseFile = await realpath(dbPath).catch(() => resolve(dbPath));
    if (databaseFile.startsWith(dist + sep)) throw new Error('Keep the database outside the public asset directory.');
  }
  const db = openDatabase(dbPath);
  if (dbPath !== ':memory:' && (await realpath(dbPath)).startsWith(dist + sep)) {
    db.close();
    throw new Error('Keep the database outside the public asset directory.');
  }
  const api = createApi({db, operationalStore, firebaseHosted, engine, engineReady, fixtures, origin, detective, github, githubApp, registrationCode,accountSecurity,studioRunner:studioRunner(studioSocket,host,origin)});
  let closing:Promise<void>|undefined;
  const server = createServer({requestTimeout: 20_000, headersTimeout: 10_000, maxHeaderSize: 12 * 1024}, (req, res) => {
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
    if (url.protocol === 'https:') res.setHeader('Strict-Transport-Security','max-age=31536000');
    const run = async () => {
      if (!req.url?.startsWith('/') || req.url.startsWith('//')) return json(res, 400, {error:'Invalid request target.'});
      const target = new URL(req.url, origin);
      if (target.origin !== origin) return json(res, 400, {error:'Invalid request target.'});
      if (req.method === 'GET' && target.pathname === '/api/ready') {
        const ready = !closing && (scannerDisabled || engineReady);
        return json(res, ready ? 200 : 503, {status:ready ? 'ready' : 'unavailable'});
      }
      if (req.method === 'GET' && target.pathname === '/api/health' && !loopbackHttp) {
        return json(res, 200, {status:'ok'});
      }
      // The proxy preserves Host. Forwarded headers never supply the trusted origin or client identity.
      if (firebaseHosted && req.headers.host !== url.host) {
        return json(res, 421, {error:'Use the configured HTTPS workspace host.'});
      }
      if (target.pathname.startsWith('/api/')) {
        if (!target.pathname.startsWith('/api/academic/v1/') && !['/api/health','/api/v1/session'].includes(target.pathname)) {
          return json(res, 404, {error:'Endpoint not found.'});
        }
        if (appCheck && (target.pathname.startsWith(operationalPrefix+'/') ||
          /^\/api\/academic\/v1\/(?:firebase|platform)(?:\/|$)/.test(target.pathname))) {
          await appCheck.verify(req.headers);
        }
        await api.handle(req, res, target);
      } else {
        await serve(req, res, target, dist,accountSecurity.firebaseWeb);
      }
    };
    void withCookieScope(accountSecurity.validateFirebaseSession?'_firebase':'',run).catch(error => {
      if (res.headersSent) { res.destroy(); return; }
      if (error instanceof HttpError) {
        if (error.status === 413) res.setHeader('Connection','close');
        json(res, error.status, {error:error.message});
      }
      else if (error instanceof URIError) json(res, 400, {error:'Invalid request path.'});
      else {
        console.error('An unexpected service error occurred.');
        json(res, 500, {error:'The service could not complete the request.'});
      }
    });
  });
  try {
    await new Promise<void>((ok, fail) => {
      server.once('error', fail);
      server.listen(port, host, () => { server.off('error', fail); ok(); });
    });
  } catch (error) {
    db.close();
    throw error;
  }
  return {
    server, engineReady,
    close() {
      closing ??= (async () => {
        await new Promise<void>((ok, fail) => {
          server.close(error => error ? fail(error) : ok());
          server.closeIdleConnections();
        });
        await api.drain();
        db.close();
      })();
      return closing;
    },
  };
}

if (import.meta.main) {
  const hosted = process.env.CS_FIREBASE_HOSTED === '1'
    ? await (await import('./firebase/hosted.ts')).loadHostedFirebase()
    : undefined;
  const application = await startServer(hosted?.options).catch(async error => {
    await hosted?.close();
    throw error;
  });
  const address = application.server.address();
  console.log('CodeSentinel academic service listening on port ' + (typeof address === 'object' ? address?.port : address));
  console.log('Pinned Semgrep scanner ' + (application.engineReady ? 'ready' : 'unavailable'));
  const stop = () => { void application.close().finally(() => hosted?.close()).catch(() => { process.exitCode = 1; }); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
