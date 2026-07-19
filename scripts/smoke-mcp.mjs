import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-mcp-"));
const child = spawn(process.execPath, [path.join(projectRoot, "src", "mcp-server.js")], {
  cwd: projectRoot,
  env: {
    ...process.env,
    FLASHLEARN_DATA: path.join(dataDir, "flashlearn.json")
  },
  stdio: ["pipe", "pipe", "pipe"]
});

const pending = [];
let buffer = "";
let nextId = 1;

child.stdout.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  let newlineIndex = buffer.indexOf("\n");
  while (newlineIndex !== -1) {
    const line = buffer.slice(0, newlineIndex);
    buffer = buffer.slice(newlineIndex + 1);
    if (line.trim()) {
      const resolver = pending.shift();
      resolver?.(JSON.parse(line));
    }
    newlineIndex = buffer.indexOf("\n");
  }
});

child.stderr.on("data", (chunk) => {
  process.stderr.write(chunk);
});

process.on("exit", () => {
  child.kill();
});

function request(method, params) {
  const id = nextId;
  nextId += 1;
  const message = { jsonrpc: "2.0", id, method };
  if (params !== undefined) {
    message.params = params;
  }
  const promise = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${method} response.`));
    }, 5000);
    pending.push((value) => {
      clearTimeout(timeout);
      resolve(value);
    });
  });
  child.stdin.write(`${JSON.stringify(message)}\n`);
  return promise;
}

function assertToolEnvelope(response) {
  assert.equal(response.error, undefined);
  assert.equal(response.result.isError, false);
  assert.equal(response.result.content.length, 1);
  assert.equal(response.result.content[0].type, "text");
  assert.deepEqual(JSON.parse(response.result.content[0].text), response.result.structuredContent);
}

const init = await request("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "flashlearn-smoke", version: "0.1.0" }
});
assert.equal(init.result.serverInfo.name, "flashlearn");
assert.equal(init.result.protocolVersion, "2025-06-18");
assert.equal(init.result.capabilities.tools.listChanged, false);

const fallbackInit = await request("initialize", {
  protocolVersion: "1900-01-01",
  capabilities: {},
  clientInfo: { name: "flashlearn-smoke", version: "0.1.0" }
});
assert.equal(fallbackInit.result.protocolVersion, "2025-06-18");

const ping = await request("ping", {});
assert.deepEqual(ping.result, {});

const unknownMethod = await request("unknown/method", {});
assert.equal(unknownMethod.error.code, -32601);

const missingToolName = await request("tools/call", {});
assert.equal(missingToolName.error.code, -32602);
assert.match(missingToolName.error.message, /params\.name/);

const unknownTool = await request("tools/call", {
  name: "missing_tool",
  arguments: {}
});
assert.equal(unknownTool.error.code, -32602);
assert.match(unknownTool.error.message, /Unknown tool/);

const invalidArgs = await request("tools/call", {
  name: "create_deck",
  arguments: { name: "" }
});
assert.equal(invalidArgs.error.code, -32000);
assert.match(invalidArgs.error.message, /Deck name is required/);

const list = await request("tools/list", {});
assert.ok(list.result.tools.some((tool) => tool.name === "create_card"));
assert.ok(list.result.tools.some((tool) => tool.name === "update_deck"));
assert.ok(list.result.tools.some((tool) => tool.name === "archive_deck"));
assert.ok(list.result.tools.some((tool) => tool.name === "delete_deck"));
assert.ok(list.result.tools.some((tool) => tool.name === "update_card"));
assert.ok(list.result.tools.some((tool) => tool.name === "delete_card"));
assert.ok(list.result.tools.some((tool) => tool.name === "export_data"));
const listDecksTool = list.result.tools.find((tool) => tool.name === "list_decks");
const readCardsTool = list.result.tools.find((tool) => tool.name === "read_cards");
const dueCardsTool = list.result.tools.find((tool) => tool.name === "due_cards");
const progressTool = list.result.tools.find((tool) => tool.name === "progress");
const exportTool = list.result.tools.find((tool) => tool.name === "export_data");
assert.ok(listDecksTool.inputSchema.properties.includeArchived);
assert.ok(readCardsTool.inputSchema.properties.tag);
assert.ok(readCardsTool.inputSchema.properties.dueOnly);
assert.ok(readCardsTool.inputSchema.properties.hideMastered);
assert.ok(readCardsTool.inputSchema.properties.box);
assert.ok(readCardsTool.inputSchema.properties.dueBefore);
assert.ok(readCardsTool.inputSchema.properties.dueAfter);
assert.ok(readCardsTool.inputSchema.properties.mastered);
assert.ok(readCardsTool.inputSchema.properties.reviewCountMin);
assert.ok(readCardsTool.inputSchema.properties.reviewCountMax);
assert.ok(readCardsTool.inputSchema.properties.includeArchived);
assert.ok(dueCardsTool.inputSchema.properties.tag);
assert.ok(dueCardsTool.inputSchema.properties.hideMastered);
assert.ok(dueCardsTool.inputSchema.properties.includeArchived);
assert.ok(progressTool.inputSchema.properties.includeArchived);
assert.deepEqual(exportTool.inputSchema.properties.format.enum, ["json", "csv"]);

const deck = await request("tools/call", {
  name: "create_deck",
  arguments: { name: "Smoke Deck", boxIntervalsDays: [0, 1, 3] }
});
assertToolEnvelope(deck);
const deckId = deck.result.structuredContent.id;

const updatedDeck = await request("tools/call", {
  name: "update_deck",
  arguments: { deckId, name: "Smoke Deck Updated", description: "MCP smoke", boxIntervalsDays: [0, 2, 5] }
});
assertToolEnvelope(updatedDeck);
assert.equal(updatedDeck.result.structuredContent.name, "Smoke Deck Updated");
assert.deepEqual(updatedDeck.result.structuredContent.settings.boxIntervalsDays, [0, 2, 5]);

const card = await request("tools/call", {
  name: "create_card",
  arguments: { deckId, front: "front", back: "back", tags: ["smoke"] }
});
assertToolEnvelope(card);
const cardId = card.result.structuredContent.id;

const otherCard = await request("tools/call", {
  name: "create_card",
  arguments: { deckId, front: "other", back: "answer", tags: ["other"] }
});
assertToolEnvelope(otherCard);
const otherCardId = otherCard.result.structuredContent.id;

const editedCard = await request("tools/call", {
  name: "update_card",
  arguments: { cardId: otherCardId, front: "other updated", back: "answer updated", tags: "other, edited", notes: "note" }
});
assertToolEnvelope(editedCard);
assert.equal(editedCard.result.structuredContent.front, "other updated");
assert.deepEqual(editedCard.result.structuredContent.tags, ["other", "edited"]);

const due = await request("tools/call", {
  name: "due_cards",
  arguments: { deckId, tag: "smoke" }
});
assertToolEnvelope(due);
assert.equal(due.result.structuredContent.cards.length, 1);
assert.equal(due.result.structuredContent.cards[0].id, cardId);

const review = await request("tools/call", {
  name: "review_card",
  arguments: { cardId, correct: true }
});
assertToolEnvelope(review);
assert.equal(review.result.structuredContent.card.box, 2);

const dueAfterReview = await request("tools/call", {
  name: "due_cards",
  arguments: { deckId, tag: "smoke" }
});
assertToolEnvelope(dueAfterReview);
assert.equal(dueAfterReview.result.structuredContent.cards.length, 0);

const unlimitedStudy = await request("tools/call", {
  name: "due_cards",
  arguments: { deckId, tag: "smoke", includeNotDue: true }
});
assertToolEnvelope(unlimitedStudy);
assert.equal(unlimitedStudy.result.structuredContent.cards.length, 1);

const promoted = await request("tools/call", {
  name: "promote_card",
  arguments: { cardId: otherCardId, steps: 10 }
});
assertToolEnvelope(promoted);

const hiddenMastered = await request("tools/call", {
  name: "read_cards",
  arguments: { deckId, hideMastered: true, includeSuspended: false }
});
assertToolEnvelope(hiddenMastered);
assert.equal(hiddenMastered.result.structuredContent.cards.some((item) => item.id === otherCardId), false);

const boxFiltered = await request("tools/call", {
  name: "read_cards",
  arguments: { deckId, box: 2 }
});
assertToolEnvelope(boxFiltered);
assert.ok(boxFiltered.result.structuredContent.cards.some((item) => item.id === cardId));

const archivedDeck = await request("tools/call", {
  name: "archive_deck",
  arguments: { deckId, archived: true }
});
assertToolEnvelope(archivedDeck);
assert.equal(archivedDeck.result.structuredContent.archived, true);

const visibleDecks = await request("tools/call", {
  name: "list_decks",
  arguments: {}
});
assertToolEnvelope(visibleDecks);
assert.equal(visibleDecks.result.structuredContent.decks.length, 0);

const allDecks = await request("tools/call", {
  name: "list_decks",
  arguments: { includeArchived: true }
});
assertToolEnvelope(allDecks);
assert.equal(allDecks.result.structuredContent.decks.length, 1);

const archivedDue = await request("tools/call", {
  name: "due_cards",
  arguments: { deckId, includeNotDue: true }
});
assertToolEnvelope(archivedDue);
assert.equal(archivedDue.result.structuredContent.cards.length, 0);

const restoredDeck = await request("tools/call", {
  name: "archive_deck",
  arguments: { deckId, archived: false }
});
assertToolEnvelope(restoredDeck);

const jsonExport = await request("tools/call", {
  name: "export_data",
  arguments: { format: "json", deckId }
});
assertToolEnvelope(jsonExport);
assert.ok(jsonExport.result.structuredContent.data.decks[deckId]);

const csvExport = await request("tools/call", {
  name: "export_data",
  arguments: { format: "csv", deckId }
});
assertToolEnvelope(csvExport);
assert.match(csvExport.result.structuredContent.data, /front,back/);

const progress = await request("tools/call", {
  name: "progress",
  arguments: {}
});
assertToolEnvelope(progress);
assert.equal(progress.result.structuredContent.dailyPractice.length, 14);
assert.equal(progress.result.structuredContent.practiceHeatmap.cells.length, 365);
assert.ok(progress.result.structuredContent.categories.some((category) => category.id === "smoke"));

const deletedCard = await request("tools/call", {
  name: "delete_card",
  arguments: { cardId: otherCardId }
});
assertToolEnvelope(deletedCard);
assert.equal(deletedCard.result.structuredContent.deletedCardId, otherCardId);

const deletedDeck = await request("tools/call", {
  name: "delete_deck",
  arguments: { deckId }
});
assertToolEnvelope(deletedDeck);
assert.equal(deletedDeck.result.structuredContent.deletedDeckId, deckId);
assert.equal(deletedDeck.result.structuredContent.deletedCards, 1);

child.kill();
console.log("MCP smoke passed");
