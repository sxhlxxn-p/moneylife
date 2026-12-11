"use strict";

// Thin HTTP container entrypoint delegating to pure calculation modules under Engine/src/.
const http = require("node:http");
const { calculateSnapshot } = require("./src/snapshot.cjs");
const { compareWithTrading } = require("./src/monthly-trading.cjs");
const { previewOrder } = require("./src/order-preview.cjs");
const news = require("./src/news-scenario.js");

const MAX_BODY_BYTES = 500_000;

function execute(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Invalid payload");
  }
  const { state, months, investment, mode, order, choices } = payload;
  if (mode === "news-game") {
    return news.replay(state, choices);
  }
  const minimum = ["monthly-investment", "order-preview"].includes(mode)
    ? 0
    : 1;
  if (!Number.isInteger(months) || months < minimum || months > 120) {
    throw new Error("Invalid period");
  }
  if (mode === "monthly-investment") {
    return compareWithTrading(state, investment, months);
  }
  if (mode === "order-preview") {
    return previewOrder(state, investment, months, order);
  }
  if (mode === undefined) {
    return calculateSnapshot(state, months);
  }
  throw new Error("Unknown mode");
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const error = new Error("Payload too large");
        error.status = 413;
        reject(error);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    const pathname = new URL(req.url || "/", "http://engine.local").pathname;
    if (req.method === "GET" && pathname === "/health") {
      return sendJson(res, 200, { status: "ok" });
    }
    if (req.method === "POST" && pathname === "/run") {
      let raw;
      try {
        raw = await readBody(req);
      } catch (error) {
        if (error.status === 413) {
          return sendJson(res, 413, { detail: "PAYLOAD_TOO_LARGE" });
        }
        return sendJson(res, 400, { detail: "INVALID_REQUEST" });
      }
      try {
        const result = execute(JSON.parse(raw));
        return sendJson(res, 200, result);
      } catch {
        return sendJson(res, 422, { detail: "CALCULATION_FAILED" });
      }
    }
    return sendJson(res, 404, { detail: "NOT_FOUND" });
  });
}

if (require.main === module) {
  const host = process.env.HOST || "0.0.0.0";
  const port = Number(process.env.PORT || 4000);
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`MoneyLife Engine listening on http://${host}:${port}`);
  });
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
    });
  }
}

module.exports = { createServer, execute };
