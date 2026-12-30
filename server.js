// 라스트 존 2.0 서버: 게임 페이지를 내보내고, /ws 로 접속한 사람들을 한 대기실로 이어 줍니다.
// 게임은 원래 claude.ai 의 "room" 기능(각자 상태를 올리고 남의 상태를 읽는 방식)으로 대전했어요.
// 이 서버가 그 역할을 대신합니다: 각자 올린 상태(presence)를 모아 두고 다른 모두에게 전해 줍니다.
// 누가 맞았는지, 언제 시작하는지는 원래 게임 규칙대로 브라우저끼리 정합니다.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const zlib = require("zlib");

const PORT = Number(process.env.PORT) || 8080;
const PUBLIC = path.join(__dirname, "dist"); // npm run build 결과물
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 30;
// 인간 대전을 시작하는 인원 (2.0 기본 5명)
const MIN_PLAYERS = Math.max(2, Math.min(12, Number(process.env.MIN_PLAYERS) || 2));
// 한 판에 함께하는 최대 인원 (남는 사람은 다음 판을 기다려요)
const MATCH_MAX = Math.max(MIN_PLAYERS, Math.min(12, Number(process.env.MATCH_MAX) || 8));
// 최소 인원이 모인 뒤 더 들어올 사람을 기다리는 시간(초). 최대 인원이 차면 바로 시작
const LOBBY_WAIT = Math.max(0, Math.min(120, Number(process.env.LOBBY_WAIT ?? 15)));
const MAX_MSG = 16 * 1024; // 한 번에 보내는 상태 크기 한도

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".svg": "image/svg+xml",
  ".glb": "model/gltf-binary", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".gltf": "model/gltf+json", ".wasm": "application/wasm", ".json": "application/json", ".ktx2": "image/ktx2",
};
const ZIP = new Set([".html", ".js", ".css", ".svg", ".json", ".gltf", ".wasm", ".glb"]);

// 파일을 한 번 읽어 미리 압축해 두고(br, gzip) 메모리에서 바로 내보내요.
const cache = new Map(); // file -> { mtime, raw, br, gz, etag }
function load(file, cb) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return cb(err || new Error("not file"));
    const c = cache.get(file);
    if (c && c.mtime === st.mtimeMs) return cb(null, c);
    fs.readFile(file, (err2, raw) => {
      if (err2) return cb(err2);
      const e = { mtime: st.mtimeMs, raw, etag: '"' + crypto.createHash("sha1").update(raw).digest("base64url").slice(0, 16) + '"' };
      if (ZIP.has(path.extname(file)) && raw.length > 1024) {
        e.br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
        e.gz = zlib.gzipSync(raw, { level: 9 });
      }
      cache.set(file, e);
      cb(null, e);
    });
  });
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, "http://x"); } catch { res.writeHead(400); return res.end(); }
  if (url.pathname === "/healthz") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("ok"); }
  let file;
  try { file = path.normalize(path.join(PUBLIC, decodeURIComponent(url.pathname))); } catch { res.writeHead(400); return res.end(); }
  if (file.includes("\0")) { res.writeHead(400); return res.end(); } // 널 문자(%00)가 든 주소는 파일을 읽을 때 예외가 나 서버가 꺼져요
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  if (url.pathname.endsWith("/")) file = path.join(file, "index.html");
  load(file, (err, e) => {
    if (err) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("not found"); }
    // 이름에 해시가 붙은 파일(assets/)은 오래 캐시, 나머지는 매번 바뀌었는지 확인
    const hashed = url.pathname.startsWith("/assets/"); // 모델(models/)은 이름이 그대로라 매번 ETag 로 확인
    const h = {
      "content-type": TYPES[path.extname(file)] || "application/octet-stream",
      "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
      etag: e.etag, vary: "accept-encoding",
    };
    if (req.headers["if-none-match"] === e.etag) { res.writeHead(304, h); return res.end(); }
    const ae = String(req.headers["accept-encoding"] || "");
    let body = e.raw;
    if (e.br && /\bbr\b/.test(ae)) { body = e.br; h["content-encoding"] = "br"; }
    else if (e.gz && /\bgzip\b/.test(ae)) { body = e.gz; h["content-encoding"] = "gzip"; }
    h["content-length"] = body.length;
    res.writeHead(200, h);
    res.end(req.method === "HEAD" ? undefined : body);
  });
});

const peers = new Map(); // id -> { ws, alive, presence }
function broadcast(msg, except) {
  const s = JSON.stringify(msg);
  for (const [id, p] of peers) if (id !== except && p.ws.readyState === 1) p.ws.send(s);
}

const wss = new WebSocketServer({ server, path: "/ws", maxPayload: MAX_MSG });
wss.on("connection", (ws) => {
  ws.on("error", () => {}); // 가득 차서 거절한 접속의 오류도 받아야 서버가 꺼지지 않아요
  if (peers.size >= MAX_PLAYERS) { ws.send(JSON.stringify({ t: "full" })); return ws.close(); }
  const id = crypto.randomBytes(6).toString("hex");
  const me = { ws, alive: true, presence: {} };
  peers.set(id, me);
  ws.send(JSON.stringify({ t: "hello", id, min: MIN_PLAYERS, max: MATCH_MAX, wait: LOBBY_WAIT, peers: [...peers].map(([pid, p]) => [pid, p.presence]) }));
  broadcast({ t: "join", id }, id);

  ws.on("pong", () => { me.alive = true; });
  ws.on("message", (buf) => {
    let m;
    try { m = JSON.parse(buf); } catch { return; }
    if (!m || m.t !== "p" || typeof m.p !== "object" || m.p === null || Array.isArray(m.p)) return;
    // 바뀐 칸만 덮어쓰기. null 이면 지우기 (claude.ai room 과 같은 방식)
    for (const [k, v] of Object.entries(m.p)) {
      if (k === "__proto__" || k === "constructor") continue;
      if (v === null) delete me.presence[k]; else me.presence[k] = v;
    }
    broadcast({ t: "p", id, p: m.p }, id);
  });
  ws.on("close", () => { peers.delete(id); broadcast({ t: "leave", id }); });
});

// 끊긴 연결 정리
setInterval(() => {
  for (const [id, p] of peers) {
    if (!p.alive) { p.ws.terminate(); peers.delete(id); broadcast({ t: "leave", id }); continue; }
    p.alive = false; p.ws.ping();
  }
}, 15000);

server.listen(PORT, () => console.log(`라스트 존 서버: http://localhost:${PORT}  (대전 ${MIN_PLAYERS}~${MATCH_MAX}명, 모이면 ${LOBBY_WAIT}초 뒤 시작)`));
