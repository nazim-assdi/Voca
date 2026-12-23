const { app, BrowserWindow, session, shell } = require("electron");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const MIME = {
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

let server;
let mainWindow;

function startLocalServer() {
  const root = path.join(app.getAppPath(), "dist");
  if (!fs.existsSync(path.join(root, "index.html"))) {
    throw new Error("Voca application files are missing. Reinstall Voca.");
  }

  server = http.createServer((request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405);
      response.end("Method not allowed");
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url || "/", "http://127.0.0.1").pathname);
    } catch {
      response.writeHead(400);
      response.end("Bad request");
      return;
    }

    const filePath = path.resolve(root, "." + pathname);
    const relative = path.relative(root, filePath);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      response.writeHead(403);
      response.end("Forbidden");
      return;
    }

    let target = filePath;
    try {
      if (fs.statSync(target).isDirectory()) target = path.join(target, "index.html");
      if (!fs.statSync(target).isFile()) throw new Error("Not a file");
    } catch {
      if ((request.headers.accept || "").includes("text/html")) {
        target = path.join(root, "index.html");
      } else {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
    }

    const extension = path.extname(target).toLowerCase();
    response.setHeader("Content-Type", MIME[extension] || "application/octet-stream");
    response.setHeader("X-Content-Type-Options", "nosniff");
    // Enable cross-origin isolation so ONNX Runtime can use shared-memory WASM threads.
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    response.setHeader("Origin-Agent-Cluster", "?1");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https: wss:; worker-src 'self' blob:; media-src 'self' blob:; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'"
    );
    response.setHeader("Cache-Control", extension === ".html" ? "no-cache" : "public, max-age=31536000, immutable");

    if (request.method === "HEAD") {
      response.writeHead(200);
      response.end();
      return;
    }

    const stream = fs.createReadStream(target);
    stream.on("error", () => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
    response.writeHead(200);
    stream.pipe(response);
  });

  return new Promise((resolve, reject) => {
    const listenOn = (port) => {
      const onError = (error) => {
        server.removeListener("error", onError);
        if (error.code === "EADDRINUSE" && port < 47833) {
          listenOn(port + 1);
        } else {
          reject(error);
        }
      };
      server.once("error", onError);
      server.listen(port, "127.0.0.1", () => {
        server.removeListener("error", onError);
        resolve(server.address().port);
      });
    };
    listenOn(47831);
  });
}

async function createMainWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 760,
    minHeight: 560,
    show: false,
    backgroundColor: "#080d16",
    title: "Voca — Live Speech to Text",
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      spellcheck: true
    }
  });

  mainWindow.removeMenu();
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const localAppUrl = "http://127.0.0.1:" + port + "/";
    const isGeminiKeyPage = url.startsWith("https://aistudio.google.com/apikey");
    if (url.startsWith(localAppUrl) || isGeminiKeyPage) {
      void shell.openExternal(url).catch((error) => {
        console.error("Could not open external Voca link:", error);
      });
    }
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("http://127.0.0.1:" + port + "/")) event.preventDefault();
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  await mainWindow.loadURL("http://127.0.0.1:" + port + "/");
  mainWindow.on("closed", () => { mainWindow = null; });
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const origin = details?.requestingUrl || "";
      const isLocal = origin.startsWith("http://127.0.0.1:");
      callback(isLocal && permission === "media");
    });
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
      return requestingOrigin.startsWith("http://127.0.0.1:") && permission === "media";
    });

    const port = await startLocalServer();
    await createMainWindow(port);
  }).catch((error) => {
    console.error("Voca failed to start:", error);
    app.quit();
  });

  app.on("activate", async () => {
    if (BrowserWindow.getAllWindows().length === 0 && server?.address()) {
      await createMainWindow(server.address().port);
    }
  });

  app.on("before-quit", () => {
    if (server) server.close();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
