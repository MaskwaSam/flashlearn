import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(moduleDir, "..");

const DEFAULT_LOCK_TIMEOUT_MS = 5_000;
const DEFAULT_LOCK_RETRY_MS = 25;
const DEFAULT_STALE_LOCK_MS = 30_000;
const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(milliseconds) {
  Atomics.wait(sleepBuffer, 0, 0, milliseconds);
}

function processIsAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

export function defaultDataFile() {
  if (process.env.FLASHLEARN_DATA) {
    return path.resolve(process.env.FLASHLEARN_DATA);
  }
  return path.join(PROJECT_ROOT, "data", "flashlearn.json");
}

export function emptyDatabase() {
  const now = new Date().toISOString();
  return {
    version: 2,
    createdAt: now,
    updatedAt: now,
    decks: {},
    cards: {},
    reviews: []
  };
}

export class JsonStore {
  constructor(filePath = defaultDataFile(), options = {}) {
    this.filePath = filePath;
    this.lockPath = `${filePath}.lock`;
    this.recoveryPath = `${this.lockPath}.recovery`;
    this.lockTimeoutMs = options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
    this.lockRetryMs = options.lockRetryMs ?? DEFAULT_LOCK_RETRY_MS;
    this.staleLockMs = options.staleLockMs ?? DEFAULT_STALE_LOCK_MS;
  }

  ensure() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (fs.existsSync(this.filePath)) {
      return;
    }

    this.withLock(() => this.ensureUnlocked());
  }

  read() {
    this.ensure();
    return this.readUnlocked();
  }

  readUnlocked() {
    const raw = fs.readFileSync(this.filePath, "utf8");
    const parsed = raw.trim() ? JSON.parse(raw) : emptyDatabase();
    return this.migrate(parsed);
  }

  write(data) {
    return this.withLock(() => this.writeUnlocked(data));
  }

  writeUnlocked(data) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const output = {
      ...data,
      version: 2,
      updatedAt: new Date().toISOString()
    };
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tempPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");
      fs.renameSync(tempPath, this.filePath);
    } catch (error) {
      fs.rmSync(tempPath, { force: true });
      throw error;
    }
  }

  transact(mutator) {
    return this.withLock(() => {
      this.ensureUnlocked();
      const data = this.readUnlocked();
      const result = mutator(data);
      this.writeUnlocked(data);
      return result;
    });
  }

  ensureUnlocked() {
    if (!fs.existsSync(this.filePath)) {
      this.writeUnlocked(emptyDatabase());
    }
  }

  withLock(operation) {
    const token = this.acquireLock();
    try {
      return operation();
    } finally {
      this.releaseLock(token);
    }
  }

  acquireLock() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const deadline = Date.now() + this.lockTimeoutMs;
    const token = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    while (true) {
      try {
        fs.mkdirSync(this.lockPath);
        try {
          fs.writeFileSync(
            path.join(this.lockPath, "owner.json"),
            `${JSON.stringify({ pid: process.pid, createdAt: Date.now(), token })}\n`,
            { encoding: "utf8", flag: "wx" }
          );
          return token;
        } catch (error) {
          fs.rmSync(this.lockPath, { recursive: true, force: true });
          throw error;
        }
      } catch (error) {
        if (error?.code !== "EEXIST") {
          throw new Error(`Unable to acquire FlashLearn data lock ${this.lockPath}: ${error.message}`, {
            cause: error
          });
        }
      }

      this.recoverStaleLock();
      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out after ${this.lockTimeoutMs}ms waiting for FlashLearn data lock ${this.lockPath}`
        );
      }
      sleepSync(Math.min(this.lockRetryMs, Math.max(1, deadline - Date.now())));
    }
  }

  recoverStaleLock() {
    const recoveryToken = this.acquireRecoveryClaim();
    if (!recoveryToken) {
      return false;
    }

    try {
      return this.recoverStaleLockUnderClaim();
    } finally {
      this.releaseRecoveryClaim(recoveryToken);
    }
  }

  acquireRecoveryClaim() {
    const token = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    try {
      fs.mkdirSync(this.recoveryPath);
      try {
        fs.writeFileSync(
          path.join(this.recoveryPath, "owner.json"),
          `${JSON.stringify({ pid: process.pid, createdAt: Date.now(), token })}\n`,
          { encoding: "utf8", flag: "wx" }
        );
        return token;
      } catch (error) {
        fs.rmSync(this.recoveryPath, { recursive: true, force: true });
        throw error;
      }
    } catch (error) {
      if (error?.code === "EEXIST") {
        return null;
      }
      throw new Error(`Unable to claim FlashLearn lock recovery ${this.recoveryPath}: ${error.message}`, {
        cause: error
      });
    }
  }

  releaseRecoveryClaim(token) {
    try {
      const owner = JSON.parse(fs.readFileSync(path.join(this.recoveryPath, "owner.json"), "utf8"));
      if (owner.token === token) {
        fs.rmSync(this.recoveryPath, { recursive: true, force: true });
      }
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw new Error(`Unable to release FlashLearn lock recovery ${this.recoveryPath}: ${error.message}`, {
          cause: error
        });
      }
    }
  }

  recoverStaleLockUnderClaim() {
    let lockStats;
    try {
      lockStats = fs.statSync(this.lockPath);
    } catch (error) {
      if (error?.code === "ENOENT") {
        return false;
      }
      throw new Error(`Unable to inspect FlashLearn data lock ${this.lockPath}: ${error.message}`, {
        cause: error
      });
    }

    let owner;
    try {
      owner = JSON.parse(fs.readFileSync(path.join(this.lockPath, "owner.json"), "utf8"));
    } catch (error) {
      if (error?.code !== "ENOENT" && !(error instanceof SyntaxError)) {
        throw new Error(`Unable to inspect FlashLearn data lock owner ${this.lockPath}: ${error.message}`, {
          cause: error
        });
      }
    }

    const ownerPid = Number(owner?.pid);
    const hasValidOwnerPid = Number.isSafeInteger(ownerPid) && ownerPid > 0;
    if (hasValidOwnerPid) {
      if (processIsAlive(ownerPid)) {
        return false;
      }
    } else {
      const createdAt = Number(owner?.createdAt) || lockStats?.mtimeMs || Date.now();
      if (Date.now() - createdAt < this.staleLockMs) {
        return false;
      }
    }

    const stalePath = `${this.lockPath}.stale-${process.pid}-${Date.now()}`;
    try {
      fs.renameSync(this.lockPath, stalePath);
      fs.rmSync(stalePath, { recursive: true, force: true });
      return true;
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "EEXIST") {
        return false;
      }
      throw new Error(`Unable to recover stale FlashLearn data lock ${this.lockPath}: ${error.message}`, {
        cause: error
      });
    }
  }

  releaseLock(token) {
    try {
      const owner = JSON.parse(fs.readFileSync(path.join(this.lockPath, "owner.json"), "utf8"));
      if (owner.token === token) {
        fs.rmSync(this.lockPath, { recursive: true, force: true });
      }
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw new Error(`Unable to release FlashLearn data lock ${this.lockPath}: ${error.message}`, {
          cause: error
        });
      }
    }
  }

  migrate(data) {
    const base = {
      ...emptyDatabase(),
      ...data,
      decks: data.decks || {},
      cards: data.cards || {},
      reviews: Array.isArray(data.reviews) ? data.reviews : []
    };

    for (const deck of Object.values(base.decks)) {
      deck.description = deck.description || "";
      deck.settings = deck.settings || {};
      if (!Array.isArray(deck.settings.boxIntervalsDays)) {
        deck.settings.boxIntervalsDays = [0, 1, 2, 4, 7, 14, 30];
      }
      deck.cardIds = Array.isArray(deck.cardIds) ? deck.cardIds : [];
      deck.archived = Boolean(deck.archived);
      deck.createdAt = deck.createdAt || base.createdAt;
      deck.updatedAt = deck.updatedAt || deck.createdAt;
    }

    for (const card of Object.values(base.cards)) {
      card.notes = card.notes || "";
      card.tags = Array.isArray(card.tags) ? card.tags : [];
      card.box = Number.parseInt(card.box, 10) || 1;
      card.lastReviewedAt = card.lastReviewedAt || null;
      card.reviewCount = Number.parseInt(card.reviewCount, 10) || 0;
      card.correctCount = Number.parseInt(card.correctCount, 10) || 0;
      card.incorrectCount = Number.parseInt(card.incorrectCount, 10) || 0;
      card.lapses = Number.parseInt(card.lapses, 10) || 0;
      card.masteredAt = card.masteredAt || null;
      card.suspended = Boolean(card.suspended);
      card.createdAt = card.createdAt || base.createdAt;
      card.updatedAt = card.updatedAt || card.createdAt;
    }

    return {
      ...base,
      version: 2
    };
  }
}
