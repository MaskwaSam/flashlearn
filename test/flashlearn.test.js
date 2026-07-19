import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FlashLearn } from "../src/flashlearn.js";
import { JsonStore } from "../src/store.js";

function makeApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-test-"));
  const store = new JsonStore(path.join(dir, "flashlearn.json"));
  return new FlashLearn({ store });
}

function makeStoreWithData(data) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-migrate-"));
  const file = path.join(dir, "flashlearn.json");
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  return new JsonStore(file);
}

function addDaysIso(value, days) {
  const date = new Date(value);
  date.setTime(date.getTime() + days * 24 * 60 * 60 * 1000);
  return date.toISOString();
}

function futureIso(days = 30) {
  return addDaysIso(new Date().toISOString(), days);
}

test("creates decks and due cards", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Physics 30" });
  const card = app.createCard({
    deckId: deck.id,
    front: "What is impulse?",
    back: "Change in momentum."
  });

  const due = app.getDueCards({ deckId: deck.id });
  assert.equal(due.length, 1);
  assert.equal(due[0].id, card.id);
  assert.equal(due[0].box, 1);
});

test("correct reviews promote and schedule with Leitner intervals", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Math", boxIntervalsDays: [0, 1, 3] });
  const card = app.createCard({ deckId: deck.id, front: "2 + 2", back: "4" });

  const reviewedAt = futureIso();
  const result = app.recordReview({ cardId: card.id, correct: true, reviewedAt });

  assert.equal(result.card.box, 2);
  assert.equal(result.review.fromBox, 1);
  assert.equal(result.review.toBox, 2);
  assert.equal(result.card.dueAt, addDaysIso(reviewedAt, 1));
  assert.equal(app.getDueCards({ deckId: deck.id, limit: 10 }).length, 0);
  assert.equal(app.getDueCards({ deckId: deck.id, includeNotDue: true }).length, 1);
});

test("incorrect reviews return cards to box one", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Cree", boxIntervalsDays: [0, 1, 3] });
  const card = app.createCard({ deckId: deck.id, front: "tansi", back: "hello" });
  app.recordReview({ cardId: card.id, correct: true, reviewedAt: "2026-07-04T12:00:00.000Z" });

  const result = app.recordReview({ cardId: card.id, correct: false, reviewedAt: "2026-07-05T12:00:00.000Z" });

  assert.equal(result.card.box, 1);
  assert.equal(result.card.lapses, 1);
  assert.equal(result.card.dueAt, "2026-07-05T12:00:00.000Z");
});

test("manual promote and demote update progress", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "History", boxIntervalsDays: [0, 1, 3] });
  const card = app.createCard({ deckId: deck.id, front: "Confederation", back: "1867" });

  app.promoteCard({ cardId: card.id, steps: 2 });
  let progress = app.getProgress();
  assert.equal(progress.decks[0].masteredCards, 1);
  assert.equal(progress.decks[0].boxCounts[3], 1);

  app.demoteCard({ cardId: card.id, steps: 1 });
  progress = app.getProgress();
  assert.equal(progress.decks[0].masteredCards, 0);
  assert.equal(progress.decks[0].boxCounts[2], 1);
});

test("manual moves clamp at first and final Leitner boxes", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Clamp", boxIntervalsDays: [0, 1, 3] });
  const card = app.createCard({ deckId: deck.id, front: "A", back: "B" });

  let result = app.demoteCard({ cardId: card.id, steps: 5 });
  assert.equal(result.card.box, 1);

  result = app.promoteCard({ cardId: card.id, steps: 99 });
  assert.equal(result.card.box, 3);
  assert.ok(result.card.masteredAt);

  result = app.recordReview({ cardId: card.id, correct: false, reviewedAt: "2026-07-04T12:00:00.000Z" });
  assert.equal(result.card.box, 1);
  assert.equal(result.card.masteredAt, null);
});

test("category, due, and mastery filters narrow visible cards", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Science", boxIntervalsDays: [0, 1, 3] });
  const force = app.createCard({ deckId: deck.id, front: "Force", back: "ma", tags: ["forces"] });
  const energy = app.createCard({ deckId: deck.id, front: "Energy", back: "Work capacity", tags: ["energy"] });

  app.recordReview({ cardId: energy.id, correct: true, reviewedAt: futureIso() });

  assert.deepEqual(app.listCards({ deckId: deck.id, tag: "forces" }).cards.map((card) => card.id), [force.id]);
  assert.deepEqual(app.listCards({ deckId: deck.id, dueOnly: true }).cards.map((card) => card.id), [force.id]);

  app.promoteCard({ cardId: force.id, steps: 2 });
  assert.equal(app.listCards({ deckId: deck.id, hideMastered: true }).cards.some((card) => card.id === force.id), false);
});

test("uncategorized and study filters work together", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Mixed", boxIntervalsDays: [0, 1, 3] });
  const untagged = app.createCard({ deckId: deck.id, front: "No tag", back: "Still study" });
  const tagged = app.createCard({ deckId: deck.id, front: "Tagged", back: "Category", tags: "alpha, beta" });

  app.promoteCard({ cardId: tagged.id, steps: 2 });

  assert.deepEqual(app.listCards({ tag: "__uncategorized" }).cards.map((card) => card.id), [untagged.id]);
  assert.deepEqual(app.getDueCards({ tag: "__uncategorized" }).map((card) => card.id), [untagged.id]);
  assert.equal(app.getDueCards({ includeNotDue: true, hideMastered: true }).some((card) => card.id === tagged.id), false);
});

test("progress includes daily practice and category visuals", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Languages", boxIntervalsDays: [0, 1, 3] });
  const card = app.createCard({ deckId: deck.id, front: "tansi", back: "hello", tags: ["Cree"] });
  app.recordReview({ cardId: card.id, correct: true });

  const progress = app.getProgress();
  const todayBucket = progress.dailyPractice.at(-1);
  const cree = progress.categories.find((category) => category.id === "cree");

  assert.ok(todayBucket);
  assert.equal(todayBucket.total, 1);
  assert.equal(todayBucket.remembered, 1);
  assert.equal(progress.practiceHeatmap.cells.length, 365);
  assert.equal(progress.practiceHeatmap.daysLearned, 1);
  assert.equal(progress.practiceHeatmap.currentStreak, 1);
  assert.ok(cree);
  assert.equal(cree.totalCards, 1);
});

test("daily practice separates remembered, forgotten, and manual actions", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Practice", boxIntervalsDays: [0, 1, 3] });
  const card = app.createCard({ deckId: deck.id, front: "F", back: "B", tags: ["topic"] });

  app.recordReview({ cardId: card.id, correct: true, reviewedAt: "2026-07-04T09:00:00.000Z" });
  app.recordReview({ cardId: card.id, correct: false, reviewedAt: "2026-07-04T10:00:00.000Z" });
  app.promoteCard({ cardId: card.id });

  const db = app.store.read();
  db.reviews[0].reviewedAt = "2026-07-04T11:00:00.000Z";
  app.store.write(db);

  const days = app.buildDailyPractice(app.store.read().reviews, 14, new Date("2026-07-04T12:00:00.000Z"));
  const bucket = days.find((day) => day.date === "2026-07-04");
  const heatmap = app.buildPracticeHeatmap(app.store.read().reviews, 14, new Date("2026-07-04T12:00:00.000Z"));

  assert.equal(bucket.total, 3);
  assert.equal(bucket.remembered, 1);
  assert.equal(bucket.forgotten, 1);
  assert.equal(bucket.manual, 1);
  assert.equal(heatmap.dailyAverage, 3);
  assert.equal(heatmap.daysLearned, 1);
  assert.equal(heatmap.longestStreak, 1);
  assert.equal(heatmap.currentStreak, 1);
  assert.equal(heatmap.cells.at(-1).level, 5);
});

test("validates required fields and interval settings", () => {
  const app = makeApp();
  assert.throws(() => app.createDeck({ name: "" }), /Deck name is required/);
  assert.throws(() => app.createDeck({ name: "Bad", boxIntervalsDays: [0] }), /at least two boxes/);
  assert.throws(() => app.createDeck({ name: "Bad", boxIntervalsDays: [0, -1] }), /non-negative/);

  const deck = app.createDeck({ name: "Good" });
  assert.throws(() => app.createCard({ deckId: deck.id, front: "", back: "B" }), /Card front is required/);
  assert.throws(() => app.createCard({ deckId: "missing", front: "F", back: "B" }), /Deck not found/);
  assert.throws(() => app.recordReview({ cardId: "missing", correct: true }), /Card not found/);
  assert.throws(() => app.recordReview({ cardId: "missing", correct: "yes" }), /correct must be true or false/);
});

test("migrates older data to current deck and card defaults", () => {
  const store = makeStoreWithData({
    version: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    decks: {
      deck_old: {
        id: "deck_old",
        name: "Old",
        cardIds: ["card_old"]
      }
    },
    cards: {
      card_old: {
        id: "card_old",
        deckId: "deck_old",
        front: "F",
        back: "B",
        dueAt: "2026-01-01T00:00:00.000Z"
      }
    },
    reviews: {}
  });

  const db = store.read();
  assert.equal(db.version, 2);
  assert.equal(db.decks.deck_old.archived, false);
  assert.deepEqual(db.decks.deck_old.settings.boxIntervalsDays, [0, 1, 2, 4, 7, 14, 30]);
  assert.deepEqual(db.cards.card_old.tags, []);
  assert.equal(db.cards.card_old.reviewCount, 0);
  assert.deepEqual(db.reviews, []);
});

test("updates, archives, restores, and deletes decks", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Deck", boxIntervalsDays: [0, 1, 3] });
  const card = app.createCard({ deckId: deck.id, front: "F", back: "B" });
  app.promoteCard({ cardId: card.id, steps: 5 });

  const updated = app.updateDeck({
    deckId: deck.id,
    name: "Updated",
    description: "Desc",
    boxIntervalsDays: [0, 2]
  });
  assert.equal(updated.name, "Updated");
  assert.deepEqual(updated.settings.boxIntervalsDays, [0, 2]);
  assert.equal(app.getCard(card.id).box, 2);

  app.archiveDeck({ deckId: deck.id, archived: true });
  assert.equal(app.listDecks().length, 0);
  assert.equal(app.listDecks({ includeArchived: true }).length, 1);
  assert.equal(app.getDueCards({ includeNotDue: true }).length, 0);
  assert.equal(app.getDueCards({ includeNotDue: true, includeArchived: true }).length, 1);

  app.archiveDeck({ deckId: deck.id, archived: false });
  const deleted = app.deleteDeck({ deckId: deck.id });
  assert.equal(deleted.deletedCards, 1);
  assert.equal(app.listDecks({ includeArchived: true }).length, 0);
  assert.throws(() => app.getCard(card.id), /Card not found/);
});

test("updates and deletes cards", () => {
  const app = makeApp();
  const first = app.createDeck({ name: "First" });
  const second = app.createDeck({ name: "Second" });
  const card = app.createCard({ deckId: first.id, front: "F", back: "B", tags: ["old"] });

  const updated = app.updateCard({
    cardId: card.id,
    deckId: second.id,
    front: "F2",
    back: "B2",
    notes: "N",
    tags: "new, moved",
    suspended: true
  });
  assert.equal(updated.deckId, second.id);
  assert.equal(updated.front, "F2");
  assert.deepEqual(updated.tags, ["new", "moved"]);
  assert.equal(updated.suspended, true);
  assert.equal(app.listCards({ includeSuspended: true }).cards.length, 1);

  const deleted = app.deleteCard({ cardId: card.id });
  assert.equal(deleted.deletedCardId, card.id);
  assert.equal(app.listCards({ includeSuspended: true }).cards.length, 0);
});

test("filters by box, due range, mastery, and review count", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Filters", boxIntervalsDays: [0, 1, 3] });
  const due = app.createCard({ deckId: deck.id, front: "Due", back: "B" });
  const later = app.createCard({ deckId: deck.id, front: "Later", back: "B" });
  app.recordReview({ cardId: later.id, correct: true, reviewedAt: futureIso() });
  const dueBeforePromotion = app.getCard(due.id);
  const beforeNow = addDaysIso(new Date().toISOString(), -1);

  assert.deepEqual(app.listCards({ box: 2 }).cards.map((card) => card.id), [later.id]);
  assert.deepEqual(app.listCards({ dueBefore: dueBeforePromotion.dueAt }).cards.map((card) => card.id), [due.id]);
  assert.deepEqual(app.listCards({ mastered: false }).cards.map((card) => card.id).sort(), [due.id, later.id].sort());
  app.promoteCard({ cardId: due.id, steps: 2 });
  assert.deepEqual(app.listCards({ mastered: true }).cards.map((card) => card.id), [due.id]);
  assert.deepEqual(app.listCards({ reviewCountMin: 1 }).cards.map((card) => card.id).sort(), [due.id, later.id].sort());
  assert.deepEqual(app.listCards({ dueAfter: beforeNow }).cards.map((card) => card.id).sort(), [due.id, later.id].sort());
});

test("exports full JSON and filtered CSV backups", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Export" });
  const card = app.createCard({ deckId: deck.id, front: "F, quoted", back: "B", tags: ["csv"] });

  const json = app.exportData({ format: "json" });
  assert.ok(json.decks[deck.id]);
  assert.ok(json.cards[card.id]);

  const csv = app.exportData({ format: "csv", deckId: deck.id });
  assert.match(csv, /front,back/);
  assert.match(csv, /"F, quoted"/);
  assert.throws(() => app.exportData({ format: "xml" }), /format must be json or csv/);
});

test("CSV export neutralizes spreadsheet formulas after whitespace and control characters", () => {
  const app = makeApp();
  const deck = app.createDeck({ name: "Formula safety" });
  const card = app.createCard({ deckId: deck.id, front: "safe", back: "safe" });
  const db = app.store.read();
  Object.assign(db.cards[card.id], {
    front: "=2+2",
    back: "\u0001-10+20",
    notes: " \t@SUM(A1,A2)",
    tags: ["+CMD", "safe"]
  });
  app.store.write(db);

  const csv = app.exportData({ format: "csv", deckId: deck.id });
  assert.ok(csv.includes(",'=2+2,"));
  assert.ok(csv.includes(",'\u0001-10+20,"));
  assert.ok(csv.includes("\"' \t@SUM(A1,A2)\""));
  assert.ok(csv.includes(",'+CMD;safe,"));
  assert.doesNotMatch(csv, /,=2\+2,/);
});

test("CSV export includes every matching card in deterministic order", () => {
  const app = makeApp();
  const activeDeck = app.createDeck({ name: "Large active export" });
  const archivedDeck = app.createDeck({ name: "Archived export" });
  app.archiveDeck({ deckId: archivedDeck.id, archived: true });

  const db = app.store.read();
  const dueAt = "2026-01-01T00:00:00.000Z";
  for (let index = 0; index < 1005; index += 1) {
    const suffix = String(index).padStart(4, "0");
    const id = `card_${suffix}`;
    db.cards[id] = {
      id,
      deckId: activeDeck.id,
      front: `Card ${suffix}`,
      back: "Back",
      notes: "",
      tags: [],
      box: 1,
      dueAt,
      lastReviewedAt: null,
      reviewCount: 0,
      correctCount: 0,
      incorrectCount: 0,
      lapses: 0,
      masteredAt: null,
      suspended: index === 500,
      createdAt: dueAt,
      updatedAt: dueAt
    };
    db.decks[activeDeck.id].cardIds.push(id);
  }
  db.cards.card_archived = {
    ...db.cards.card_0000,
    id: "card_archived",
    deckId: archivedDeck.id,
    front: "Archived card"
  };
  db.decks[archivedDeck.id].cardIds.push("card_archived");
  app.store.write(db);

  const activeRows = app.exportData({ format: "csv", deckId: activeDeck.id }).trimEnd().split("\n");
  assert.equal(activeRows.length, 1006);
  assert.match(activeRows[1], /^card_0000,/);
  assert.match(activeRows[501], /^card_0500,.*true$/);
  assert.match(activeRows.at(-1), /^card_1004,/);

  const visibleRows = app.exportData({ format: "csv", includeArchived: false }).trimEnd().split("\n");
  assert.equal(visibleRows.length, 1006);
  assert.equal(visibleRows.some((row) => row.startsWith("card_archived,")), false);

  const archivedRows = app.exportData({ format: "csv", deckId: archivedDeck.id }).trimEnd().split("\n");
  assert.equal(archivedRows.length, 2);
  assert.match(archivedRows[1], /^card_archived,/);

  const hiddenArchivedRows = app.exportData({
    format: "csv",
    deckId: archivedDeck.id,
    includeArchived: false
  }).trimEnd().split("\n");
  assert.equal(hiddenArchivedRows.length, 1);
});
