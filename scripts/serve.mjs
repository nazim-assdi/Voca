import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(process.cwd(), "dist");
const port = Number(process.env.PORT || 4173);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8"
};

if (!existsSync(path.join(root, "index.html"))) {
  console.error("Voca has not been built yet. Run npm run build first.");
  process.exit(1);
}

const server = createServer((request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405);
    response.end("Method not allowed");
    return;
  }

  let pathname = "/";
  try { pathname = decodeURIComponent(new URL(request.url || "/", "http://localhost").pathname); }
  catch {
    response.writeHead(400);
    response.end("Bad request");
    return;
  }

  let filePath = path.resolve(root, "." + pathname);
  const relative = path.relative(root, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, "index.html");
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    if ((request.headers.accept || "").includes("text/html")) {
      filePath = path.join(root, "index.html");
    } else {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
  }

  const extension = path.extname(filePath).toLowerCase();
  response.setHeader("Content-Type", types[extension] || "application/octet-stream");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Cache-Control", extension === ".html" ? "no-cache" : "public, max-age=31536000, immutable");
  if (request.method === "HEAD") {
    response.writeHead(200);
    response.end();
    return;
  }
  const stream = createReadStream(filePath);
  stream.on("error", () => {
    if (!response.headersSent) response.writeHead(500);
    response.end();
  });
  response.writeHead(200);
  stream.pipe(response);
});

server.listen(port, "127.0.0.1", () => {
  console.log("Voca is running locally at http://127.0.0.1:" + port);
  console.log("Internet access is not required after the offline build is prepared.");
});
