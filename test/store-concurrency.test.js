import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { JsonStore } from "../src/store.js";

const writerPath = fileURLToPath(import.meta.url);

function runWriterOperations(filePath, workerId, operationCount) {
  const store = new JsonStore(filePath, {
    lockTimeoutMs: 15_000,
    lockRetryMs: 5,
    staleLockMs: 30_000
  });

  for (let index = 0; index < operationCount; index += 1) {
    const id = `${workerId}-${index}`;
    store.transact((database) => {
      database.decks[id] = {
        id,
        name: id,
        description: "concurrency regression entry",
        settings: { boxIntervalsDays: [0, 1] },
        cardIds: [],
        archived: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    });
  }
}

function runWriter(filePath, workerId, operationCount) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [writerPath, filePath, workerId, String(operationCount)], {
      env: { ...process.env, FLASHLEARN_STORE_WRITER: "1" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`writer ${workerId} exited with ${code ?? signal}: ${stderr}`));
      }
    });
  });
}

if (process.env.FLASHLEARN_STORE_WRITER === "1") {
  const [filePath, workerId, operationCountText] = process.argv.slice(2);
  runWriterOperations(filePath, workerId, Number.parseInt(operationCountText, 10));
  process.exit(0);
}

test("concurrent processes retain every transaction", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-concurrency-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "flashlearn.json");
  const workerCount = 6;
  const operationsPerWorker = 30;

  await Promise.all(
    Array.from({ length: workerCount }, (_, index) =>
      runWriter(filePath, `worker-${index}`, operationsPerWorker)
    )
  );

  const database = new JsonStore(filePath).read();
  assert.equal(Object.keys(database.decks).length, workerCount * operationsPerWorker);
  for (let worker = 0; worker < workerCount; worker += 1) {
    for (let operation = 0; operation < operationsPerWorker; operation += 1) {
      assert.ok(database.decks[`worker-${worker}-${operation}`]);
    }
  }
  assert.equal(fs.existsSync(`${filePath}.lock`), false);
});

test("immediately recovers a fresh lock when its owner is gone", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-stale-lock-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "flashlearn.json");
  const lockPath = `${filePath}.lock`;
  fs.mkdirSync(lockPath, { recursive: true });
  fs.writeFileSync(
    path.join(lockPath, "owner.json"),
    JSON.stringify({ pid: 2_147_483_647, createdAt: Date.now(), token: "abandoned" })
  );

  const store = new JsonStore(filePath, {
    staleLockMs: 60_000,
    lockTimeoutMs: 500,
    lockRetryMs: 5
  });
  store.transact((database) => {
    database.decks.recovered = { id: "recovered" };
  });

  assert.ok(store.read().decks.recovered);
  assert.equal(fs.existsSync(lockPath), false);
});

test("a second recovery contender revalidates and preserves a live replacement lock", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-recovery-race-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "flashlearn.json");
  const lockPath = `${filePath}.lock`;
  const firstContender = new JsonStore(filePath);
  const secondContender = new JsonStore(filePath);

  fs.mkdirSync(lockPath, { recursive: true });
  fs.writeFileSync(
    path.join(lockPath, "owner.json"),
    JSON.stringify({ pid: 2_147_483_647, createdAt: Date.now(), token: "dead-original" })
  );

  const firstClaim = firstContender.acquireRecoveryClaim();
  assert.ok(firstClaim);
  assert.equal(secondContender.recoverStaleLock(), false);

  fs.rmSync(lockPath, { recursive: true, force: true });
  fs.mkdirSync(lockPath);
  fs.writeFileSync(
    path.join(lockPath, "owner.json"),
    JSON.stringify({ pid: process.pid, createdAt: Date.now(), token: "live-replacement" })
  );
  firstContender.releaseRecoveryClaim(firstClaim);

  assert.equal(secondContender.recoverStaleLock(), false);
  const replacementOwner = JSON.parse(
    fs.readFileSync(path.join(lockPath, "owner.json"), "utf8")
  );
  assert.equal(replacementOwner.token, "live-replacement");
});

test("does not steal a fresh lock whose owner metadata is incomplete", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-incomplete-lock-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "flashlearn.json");
  const lockPath = `${filePath}.lock`;
  fs.mkdirSync(lockPath, { recursive: true });

  const store = new JsonStore(filePath, {
    staleLockMs: 60_000,
    lockTimeoutMs: 75,
    lockRetryMs: 5
  });
  assert.throws(
    () => store.transact(() => {}),
    /Timed out after 75ms waiting for FlashLearn data lock/
  );
  assert.equal(fs.existsSync(lockPath), true);
});

test("recovers old incomplete lock metadata after the safety age", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-old-incomplete-lock-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "flashlearn.json");
  const lockPath = `${filePath}.lock`;
  fs.mkdirSync(lockPath, { recursive: true });
  const oldTimestamp = new Date(Date.now() - 60_000);
  fs.utimesSync(lockPath, oldTimestamp, oldTimestamp);

  const store = new JsonStore(filePath, {
    staleLockMs: 10,
    lockTimeoutMs: 500,
    lockRetryMs: 5
  });
  store.transact((database) => {
    database.decks.recoveredIncomplete = { id: "recoveredIncomplete" };
  });

  assert.ok(store.read().decks.recoveredIncomplete);
  assert.equal(fs.existsSync(lockPath), false);
});

test("times out instead of stealing an old lock from a live owner", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-live-lock-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "flashlearn.json");
  const lockPath = `${filePath}.lock`;
  fs.mkdirSync(lockPath, { recursive: true });
  fs.writeFileSync(
    path.join(lockPath, "owner.json"),
    JSON.stringify({ pid: process.pid, createdAt: Date.now() - 60_000, token: "live" })
  );

  const store = new JsonStore(filePath, { staleLockMs: 10, lockTimeoutMs: 75, lockRetryMs: 5 });
  assert.throws(
    () => store.transact(() => {}),
    /Timed out after 75ms waiting for FlashLearn data lock/
  );
  assert.equal(fs.existsSync(lockPath), true);
});

test("releases the lock when a transaction throws", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-thrown-transaction-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "flashlearn.json");
  const store = new JsonStore(filePath);

  assert.throws(
    () => store.transact(() => {
      throw new Error("intentional mutator failure");
    }),
    /intentional mutator failure/
  );
  assert.equal(fs.existsSync(`${filePath}.lock`), false);

  store.transact((database) => {
    database.decks.afterFailure = { id: "afterFailure" };
  });
  assert.ok(store.read().decks.afterFailure);
});
