#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FlashLearn } from "./flashlearn.js";
import { isMainModule } from "./is-main.js";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(moduleDir, "..");
const publicDir = path.join(projectRoot, "public");
const flashlearn = new FlashLearn();
const maxRequestBodyBytes = 1024 * 1024;

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function sendDownload(res, statusCode, body, { filename, contentType }) {
  res.writeHead(statusCode, {
    "content-type": contentType,
    "content-disposition": `attachment; filename="${filename}"`,
    "cache-control": "no-store"
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function requestBodyTooLargeError() {
  const error = new Error("Request body exceeds the 1 MiB limit.");
  error.statusCode = 413;
  return error;
}

async function readBody(req) {
  const declaredLength = Number(req.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > maxRequestBodyBytes) {
    req.resume();
    throw requestBodyTooLargeError();
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let receivedBytes = 0;
    let settled = false;

    req.on("data", (chunk) => {
      if (settled) {
        return;
      }
      receivedBytes += chunk.length;
      if (receivedBytes > maxRequestBodyBytes) {
        settled = true;
        chunks.length = 0;
        req.resume();
        reject(requestBodyTooLargeError());
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) {
        return;
      }
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(error);
      }
    });

    req.on("aborted", () => {
      if (!settled) {
        settled = true;
        reject(new Error("Request body was aborted."));
      }
    });
    req.on("error", (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

function parseBoolean(value) {
  return value === "1" || value === "true" || value === true;
}

function getLoopbackOrigin(hostHeader) {
  if (typeof hostHeader !== "string" || !hostHeader.trim()) {
    return null;
  }

  try {
    const url = new URL(`http://${hostHeader}`);
    const hostname = url.hostname.toLowerCase();
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      return null;
    }
    if (hostname !== "localhost" && hostname !== "127.0.0.1" && hostname !== "[::1]") {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

function normalizeLoopbackBindHost(host) {
  const normalized = typeof host === "string" ? host.trim().toLowerCase() : "";
  if (normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1") {
    return normalized;
  }
  throw new Error("FlashLearn only listens on loopback hosts: localhost, 127.0.0.1, or ::1.");
}

function formatHostForUrl(host) {
  return host === "::1" ? "[::1]" : host;
}

function isStateChangingApiRequest(req, url) {
  return url.pathname.startsWith("/api/")
    && !["GET", "HEAD", "OPTIONS"].includes(req.method || "");
}

function isTrustedBrowserMutation(req, requestOrigin) {
  const originHeader = req.headers.origin;
  if (originHeader) {
    try {
      if (new URL(originHeader).origin !== requestOrigin) {
        return false;
      }
    } catch {
      return false;
    }
  }

  const fetchSite = req.headers["sec-fetch-site"];
  if (fetchSite && fetchSite.toLowerCase() !== "same-origin") {
    return false;
  }

  return true;
}

async function handleApi(req, res, url) {
  try {
    if (req.method === "GET" && url.pathname === "/api/progress") {
      return sendJson(res, 200, flashlearn.getProgress({
        includeArchived: parseBoolean(url.searchParams.get("includeArchived"))
      }));
    }

    if (req.method === "GET" && url.pathname === "/api/export") {
      const format = url.searchParams.get("format") || "json";
      const exported = flashlearn.exportData({
        format,
        deckId: url.searchParams.get("deckId") || undefined,
        includeArchived: !url.searchParams.has("includeArchived") || parseBoolean(url.searchParams.get("includeArchived"))
      });
      if (format === "csv") {
        return sendDownload(res, 200, exported, {
          filename: "flashlearn-cards.csv",
          contentType: "text/csv; charset=utf-8"
        });
      }
      return sendDownload(res, 200, `${JSON.stringify(exported, null, 2)}\n`, {
        filename: "flashlearn-backup.json",
        contentType: "application/json; charset=utf-8"
      });
    }

    if (req.method === "GET" && url.pathname === "/api/decks") {
      return sendJson(res, 200, {
        decks: flashlearn.listDecks({
          includeArchived: parseBoolean(url.searchParams.get("includeArchived"))
        })
      });
    }

    if (req.method === "POST" && url.pathname === "/api/decks") {
      return sendJson(res, 201, flashlearn.createDeck(await readBody(req)));
    }

    const deckMatch = url.pathname.match(/^\/api\/decks\/([^/]+)$/);
    if (deckMatch && req.method === "PATCH") {
      return sendJson(res, 200, flashlearn.updateDeck({ deckId: deckMatch[1], ...await readBody(req) }));
    }
    if (deckMatch && req.method === "DELETE") {
      return sendJson(res, 200, flashlearn.deleteDeck({ deckId: deckMatch[1] }));
    }

    const archiveDeckMatch = url.pathname.match(/^\/api\/decks\/([^/]+)\/archive$/);
    if (archiveDeckMatch && req.method === "POST") {
      const body = await readBody(req);
      return sendJson(res, 200, flashlearn.archiveDeck({ deckId: archiveDeckMatch[1], archived: body.archived !== false }));
    }

    if (req.method === "GET" && url.pathname === "/api/cards") {
      return sendJson(res, 200, flashlearn.listCards({
        deckId: url.searchParams.get("deckId") || undefined,
        query: url.searchParams.get("query") || "",
        tag: url.searchParams.get("tag") || "",
        dueOnly: parseBoolean(url.searchParams.get("dueOnly")),
        dueBefore: url.searchParams.get("dueBefore") || undefined,
        dueAfter: url.searchParams.get("dueAfter") || undefined,
        box: url.searchParams.get("box") || undefined,
        mastered: url.searchParams.has("mastered") ? url.searchParams.get("mastered") : undefined,
        reviewCountMin: url.searchParams.get("reviewCountMin") || undefined,
        reviewCountMax: url.searchParams.get("reviewCountMax") || undefined,
        hideMastered: parseBoolean(url.searchParams.get("hideMastered")),
        includeSuspended: parseBoolean(url.searchParams.get("includeSuspended")),
        includeArchived: parseBoolean(url.searchParams.get("includeArchived")),
        limit: url.searchParams.get("limit") || 200,
        offset: url.searchParams.get("offset") || 0
      }));
    }

    if (req.method === "POST" && url.pathname === "/api/cards") {
      return sendJson(res, 201, flashlearn.createCard(await readBody(req)));
    }

    const cardMatch = url.pathname.match(/^\/api\/cards\/([^/]+)$/);
    if (cardMatch && req.method === "PATCH") {
      return sendJson(res, 200, flashlearn.updateCard({ cardId: cardMatch[1], ...await readBody(req) }));
    }
    if (cardMatch && req.method === "DELETE") {
      return sendJson(res, 200, flashlearn.deleteCard({ cardId: cardMatch[1] }));
    }

    if (req.method === "GET" && url.pathname === "/api/study") {
      return sendJson(res, 200, {
        cards: flashlearn.getDueCards({
          deckId: url.searchParams.get("deckId") || undefined,
          tag: url.searchParams.get("tag") || "",
          limit: url.searchParams.get("limit") || 20,
          includeNotDue: parseBoolean(url.searchParams.get("includeNotDue")),
          hideMastered: parseBoolean(url.searchParams.get("hideMastered")),
          includeArchived: parseBoolean(url.searchParams.get("includeArchived"))
        })
      });
    }

    if (req.method === "POST" && url.pathname === "/api/reviews") {
      return sendJson(res, 200, flashlearn.recordReview(await readBody(req)));
    }

    const promoteMatch = url.pathname.match(/^\/api\/cards\/([^/]+)\/promote$/);
    if (req.method === "POST" && promoteMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, flashlearn.promoteCard({ cardId: promoteMatch[1], steps: body.steps || 1 }));
    }

    const demoteMatch = url.pathname.match(/^\/api\/cards\/([^/]+)\/demote$/);
    if (req.method === "POST" && demoteMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, flashlearn.demoteCard({ cardId: demoteMatch[1], steps: body.steps || 1 }));
    }

    if (req.method === "GET" && url.pathname === "/healthz") {
      return sendJson(res, 200, { ok: true });
    }

    return sendError(res, 404, "API route not found.");
  } catch (error) {
    return sendError(res, error.statusCode === 413 ? 413 : 400, error.message || "Request failed.");
  }
}

function serveStatic(req, res, url) {
  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const safePath = path
    .normalize(requestedPath)
    .replace(/^(\.\.[/\\])+/, "")
    .replace(/^[/\\]/, "");
  const filePath = path.join(publicDir, safePath);

  if (!filePath.startsWith(publicDir)) {
    return sendError(res, 403, "Forbidden.");
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return sendError(res, 404, "File not found.");
  }

  const extension = path.extname(filePath);
  res.writeHead(200, {
    "content-type": contentTypes[extension] || "application/octet-stream",
    "cache-control": "no-store"
  });
  fs.createReadStream(filePath).pipe(res);
}

function listen(server, host, initialPort, maxFallbackAttempts) {
  let currentPort = Number(initialPort);
  let attemptsRemaining = maxFallbackAttempts;

  server.on("error", (error) => {
    if ((error.code === "EADDRINUSE" || error.code === "EPERM") && attemptsRemaining > 0) {
      const unavailablePort = currentPort;
      currentPort = currentPort === 0 ? 5731 : currentPort + 1;
      attemptsRemaining -= 1;
      console.warn(`Port ${unavailablePort} unavailable (${error.code}); trying ${currentPort}.`);
      server.listen(currentPort, host);
      return;
    }
    throw error;
  });

  server.on("listening", () => {
    const address = server.address();
    const activePort = typeof address === "object" && address ? address.port : currentPort;
    console.log(`FlashLearn web app: http://${formatHostForUrl(host)}:${activePort}`);
  });

  server.listen(currentPort, host);
}

export function startWebServer({ port = process.env.PORT || 5731, host = process.env.HOST || "127.0.0.1" } = {}) {
  const bindHost = normalizeLoopbackBindHost(host);
  const server = http.createServer(async (req, res) => {
    const requestOrigin = getLoopbackOrigin(req.headers.host);
    if (!requestOrigin) {
      return sendError(res, 403, "Invalid Host header.");
    }

    const url = new URL(req.url, requestOrigin);
    if (isStateChangingApiRequest(req, url) && !isTrustedBrowserMutation(req, requestOrigin)) {
      return sendError(res, 403, "Cross-origin API request rejected.");
    }

    if (url.pathname.startsWith("/api/") || url.pathname === "/healthz") {
      return handleApi(req, res, url);
    }
    return serveStatic(req, res, url);
  });

  listen(server, bindHost, Number(port), 20);
  return server;
}

if (isMainModule(import.meta.url)) {
  startWebServer();
}
