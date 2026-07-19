import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-web-"));
const dataFile = path.join(dataDir, "flashlearn.json");

const child = spawn(process.execPath, [path.join(projectRoot, "src", "web-server.js")], {
  cwd: projectRoot,
  env: {
    ...process.env,
    FLASHLEARN_DATA: dataFile,
    PORT: "0",
    HOST: "127.0.0.1"
  },
  stdio: ["ignore", "pipe", "pipe"]
});

let stdout = "";
let stderr = "";
child.stdout.on("data", (chunk) => {
  stdout += chunk.toString("utf8");
});
child.stderr.on("data", (chunk) => {
  stderr += chunk.toString("utf8");
});

function waitForUrl(timeoutMs = 10000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const match = stdout.match(/FlashLearn web app: (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) {
        resolve(match[1]);
        return;
      }
      if (child.exitCode !== null) {
        reject(new Error(`Server exited before startup.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
        return;
      }
      if (Date.now() - startedAt > timeoutMs) {
        reject(new Error(`Timed out waiting for server URL.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

async function rawRequest(baseUrl, route, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: {
      "content-type": "application/json",
      ...(options.headers || {})
    },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  return { payload, response, text };
}

async function request(baseUrl, route, options = {}) {
  const { payload, response, text } = await rawRequest(baseUrl, route, options);
  if (!response.ok) {
    throw new Error(`${route} failed with ${response.status}: ${text}`);
  }
  return payload;
}

function requestWithHost(baseUrl, route, hostHeader) {
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(route, baseUrl), {
      headers: { host: hostHeader }
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let payload;
        try {
          payload = text ? JSON.parse(text) : null;
        } catch {
          payload = text;
        }
        resolve({ payload, status: response.statusCode, text });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

async function expectRejectedBindHost(host) {
  const rejectedChild = spawn(process.execPath, [path.join(projectRoot, "src", "web-server.js")], {
    cwd: projectRoot,
    env: {
      ...process.env,
      FLASHLEARN_DATA: dataFile,
      PORT: "0",
      HOST: host
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let rejectedStdout = "";
  let rejectedStderr = "";
  rejectedChild.stdout.on("data", (chunk) => {
    rejectedStdout += chunk.toString("utf8");
  });
  rejectedChild.stderr.on("data", (chunk) => {
    rejectedStderr += chunk.toString("utf8");
  });

  const exitCode = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      rejectedChild.kill();
      reject(new Error(`Server did not reject bind host ${host}.`));
    }, 5000);
    rejectedChild.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    rejectedChild.on("close", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });

  assert.equal(exitCode, 1);
  assert.doesNotMatch(rejectedStdout, /FlashLearn web app:/);
  assert.match(rejectedStderr, /only listens on loopback hosts/);
}

try {
  await expectRejectedBindHost("0.0.0.0");
  await expectRejectedBindHost("school-lan.local");
  const baseUrl = await waitForUrl();

  assert.deepEqual(await request(baseUrl, "/healthz"), { ok: true });

  const html = await request(baseUrl, "/");
  assert.equal(typeof html, "string");
  assert.match(html, /id="dailyPractice"/);
  assert.match(html, /id="categorySelect"/);
  assert.match(html, /id="focusModeToggle"/);
  assert.match(html, /id="backupButton"/);
  assert.match(html, /id="skipButton"/);
  assert.match(html, /id="selectedDeckIntervals"/);
  assert.match(html, /id="boxFilter"/);

  const js = await request(baseUrl, "/app.js");
  assert.match(js, /renderDailyPractice/);
  assert.match(js, /renderCategoryVisuals/);
  assert.match(js, /practiceCard/);
  assert.match(js, /skipCard/);
  assert.match(js, /editCard/);

  const css = await request(baseUrl, "/styles.css");
  assert.match(css, /\.practice-rhythm/);
  assert.match(css, /\.practice-heatmap/);
  assert.match(css, /\.heatmap-cell/);
  assert.match(css, /\.category-chip/);
  assert.match(css, /\.library-filters/);
  assert.match(css, /\.button-row/);
  assert.match(css, /practice-focus/);

  const activePort = new URL(baseUrl).port;
  for (const hostHeader of [
    "localhost",
    `localhost:${activePort}`,
    "127.0.0.1",
    `127.0.0.1:${activePort}`,
    "[::1]",
    `[::1]:${activePort}`
  ]) {
    const loopbackHealth = await requestWithHost(baseUrl, "/healthz", hostHeader);
    assert.equal(loopbackHealth.status, 200);
    assert.deepEqual(loopbackHealth.payload, { ok: true });
  }

  const maliciousHostExport = await requestWithHost(baseUrl, "/api/export?format=json", "attacker.example");
  assert.equal(maliciousHostExport.status, 403);
  assert.deepEqual(maliciousHostExport.payload, { error: "Invalid Host header." });

  const mismatchedOriginMutation = await rawRequest(baseUrl, "/api/decks", {
    method: "POST",
    headers: {
      origin: "https://attacker.example",
      "sec-fetch-site": "same-origin"
    },
    body: { name: "Mismatched-origin attack" }
  });
  assert.equal(mismatchedOriginMutation.response.status, 403);
  assert.deepEqual(mismatchedOriginMutation.payload, { error: "Cross-origin API request rejected." });

  const crossSiteMutation = await rawRequest(baseUrl, "/api/decks", {
    method: "POST",
    headers: {
      origin: baseUrl,
      "sec-fetch-site": "cross-site"
    },
    body: { name: "Cross-site attack" }
  });
  assert.equal(crossSiteMutation.response.status, 403);
  assert.deepEqual(crossSiteMutation.payload, { error: "Cross-origin API request rejected." });

  const oversizedMutation = await rawRequest(baseUrl, "/api/decks", {
    method: "POST",
    body: { name: "x".repeat((1024 * 1024) + 1) }
  });
  assert.equal(oversizedMutation.response.status, 413);
  assert.deepEqual(oversizedMutation.payload, { error: "Request body exceeds the 1 MiB limit." });
  assert.equal((await request(baseUrl, "/api/decks?includeArchived=true")).decks.length, 0);

  const deck = await request(baseUrl, "/api/decks", {
    method: "POST",
    headers: {
      origin: baseUrl,
      "sec-fetch-site": "same-origin"
    },
    body: {
      name: "Web Smoke",
      description: "End-to-end test"
    }
  });

  const updatedDeck = await request(baseUrl, `/api/decks/${deck.id}`, {
    method: "PATCH",
    body: {
      name: "Web Smoke Updated",
      boxIntervalsDays: [0, 2, 5]
    }
  });
  assert.equal(updatedDeck.name, "Web Smoke Updated");
  assert.deepEqual(updatedDeck.settings.boxIntervalsDays, [0, 2, 5]);

  const physics = await request(baseUrl, "/api/cards", {
    method: "POST",
    body: {
      deckId: deck.id,
      front: "What is acceleration?",
      back: "Change in velocity per unit time.",
      tags: ["physics", "motion"]
    }
  });

  const math = await request(baseUrl, "/api/cards", {
    method: "POST",
    body: {
      deckId: deck.id,
      front: "Derivative of x^2",
      back: "2x",
      tags: "math"
    }
  });

  let progress = await request(baseUrl, "/api/progress");
  assert.equal(progress.totals.decks, 1);
  assert.equal(progress.totals.cards, 2);
  assert.ok(progress.categories.some((category) => category.id === "physics" && category.totalCards === 1));
  assert.equal(progress.dailyPractice.length, 14);
  assert.equal(progress.practiceHeatmap.cells.length, 365);

  const physicsCards = await request(baseUrl, `/api/cards?deckId=${deck.id}&tag=physics`);
  assert.equal(physicsCards.total, 1);
  assert.equal(physicsCards.cards[0].id, physics.id);

  const dueBeforeReview = await request(baseUrl, `/api/study?deckId=${deck.id}&tag=physics`);
  assert.deepEqual(dueBeforeReview.cards.map((card) => card.id), [physics.id]);

  const review = await request(baseUrl, "/api/reviews", {
    method: "POST",
    body: {
      cardId: physics.id,
      correct: true
    }
  });
  assert.equal(review.card.box, 2);

  const dueAfterReview = await request(baseUrl, `/api/study?deckId=${deck.id}&tag=physics`);
  assert.equal(dueAfterReview.cards.length, 0);

  const allPhysics = await request(baseUrl, `/api/study?deckId=${deck.id}&tag=physics&includeNotDue=true`);
  assert.equal(allPhysics.cards.length, 1);

  await request(baseUrl, `/api/cards/${math.id}/promote`, { method: "POST", body: { steps: 20 } });
  const visibleCards = await request(baseUrl, `/api/cards?deckId=${deck.id}&hideMastered=true&includeSuspended=false`);
  assert.equal(visibleCards.cards.some((card) => card.id === math.id), false);

  const boxFiltered = await request(baseUrl, `/api/cards?deckId=${deck.id}&box=2&includeNotDue=true`);
  assert.ok(boxFiltered.cards.some((card) => card.id === physics.id));

  const backup = await request(baseUrl, "/api/export?format=json");
  assert.ok(backup.decks[deck.id]);
  const csv = await request(baseUrl, "/api/export?format=csv");
  assert.equal(typeof csv, "string");
  assert.match(csv, /front,back/);

  const archived = await request(baseUrl, `/api/decks/${deck.id}/archive`, {
    method: "POST",
    body: { archived: true }
  });
  assert.equal(archived.archived, true);
  assert.equal((await request(baseUrl, "/api/decks")).decks.length, 0);
  assert.equal((await request(baseUrl, "/api/decks?includeArchived=true")).decks.length, 1);
  await request(baseUrl, `/api/decks/${deck.id}/archive`, {
    method: "POST",
    body: { archived: false }
  });

  progress = await request(baseUrl, "/api/progress");
  const today = progress.dailyPractice.at(-1);
  assert.ok(today.total >= 2);
  assert.ok(today.remembered >= 1);
  assert.ok(today.manual >= 1);
  assert.ok(progress.practiceHeatmap.currentStreak >= 1);
  assert.ok(progress.practiceHeatmap.longestStreak >= 1);

  const deletedCard = await request(baseUrl, `/api/cards/${math.id}`, { method: "DELETE" });
  assert.equal(deletedCard.deletedCardId, math.id);
  assert.equal((await request(baseUrl, `/api/cards?deckId=${deck.id}&includeSuspended=true`)).cards.length, 1);

  console.log(`Web smoke passed at ${baseUrl}`);
} finally {
  child.kill();
}
