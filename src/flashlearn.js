import crypto from "node:crypto";
import { JsonStore } from "./store.js";
import {
  DEFAULT_BOX_INTERVAL_DAYS,
  applyLeitnerReview,
  buildBoxCounts,
  clampBox,
  isDue,
  maxBox,
  normalizeIntervals,
  scheduleForBox
} from "./leitner.js";

function nowIso() {
  return new Date().toISOString();
}

function localDateKey(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function slugify(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "item";
}

function makeId(prefix, label = "") {
  return `${prefix}_${slugify(label)}_${crypto.randomUUID().slice(0, 8)}`;
}

function compactCard(card) {
  return {
    id: card.id,
    deckId: card.deckId,
    front: card.front,
    back: card.back,
    notes: card.notes,
    tags: card.tags,
    box: card.box,
    dueAt: card.dueAt,
    lastReviewedAt: card.lastReviewedAt,
    reviewCount: card.reviewCount,
    correctCount: card.correctCount,
    incorrectCount: card.incorrectCount,
    lapses: card.lapses,
    masteredAt: card.masteredAt,
    suspended: card.suspended,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt
  };
}

function normalizeTags(tags) {
  if (!tags) {
    return [];
  }
  if (Array.isArray(tags)) {
    return tags.map((tag) => String(tag).trim()).filter(Boolean);
  }
  return String(tags)
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function normalizedTag(tag) {
  return String(tag || "").trim().toLowerCase();
}

function matchesTag(card, tag) {
  const wanted = normalizedTag(tag);
  if (!wanted) {
    return true;
  }
  const tags = Array.isArray(card.tags) ? card.tags : [];
  if (wanted === "__uncategorized") {
    return tags.length === 0;
  }
  return tags.some((cardTag) => normalizedTag(cardTag) === wanted);
}

function requireText(value, fieldName) {
  const text = String(value || "").trim();
  if (!text) {
    throw new Error(`${fieldName} is required.`);
  }
  return text;
}

function parseOptionalDate(value, fieldName) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${fieldName} must be a valid date.`);
  }
  return date;
}

function csvEscape(value) {
  let text = String(value ?? "");
  if (/^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@]/u.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function compareCardsByDueDateAndFront(a, b) {
  const dueOrder = new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
  if (dueOrder !== 0) {
    return dueOrder;
  }
  return a.front.localeCompare(b.front);
}

function compactDeck(deck) {
  return {
    id: deck.id,
    name: deck.name,
    description: deck.description,
    settings: deck.settings,
    cardIds: deck.cardIds,
    archived: deck.archived,
    createdAt: deck.createdAt,
    updatedAt: deck.updatedAt
  };
}

export class FlashLearn {
  constructor({ store = new JsonStore() } = {}) {
    this.store = store;
  }

  createDeck({ name, description = "", boxIntervalsDays = DEFAULT_BOX_INTERVAL_DAYS } = {}) {
    const deckName = requireText(name, "Deck name");
    const intervals = normalizeIntervals(boxIntervalsDays);
    const timestamp = nowIso();
    const deck = {
      id: makeId("deck", deckName),
      name: deckName,
      description: String(description || "").trim(),
      settings: {
        boxIntervalsDays: intervals
      },
      cardIds: [],
      archived: false,
      createdAt: timestamp,
      updatedAt: timestamp
    };

    return this.store.transact((db) => {
      db.decks[deck.id] = deck;
      return compactDeck(deck);
    });
  }

  listDecks({ includeArchived = false } = {}) {
    const db = this.store.read();
    return Object.values(db.decks)
      .filter((deck) => includeArchived || !deck.archived)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(compactDeck);
  }

  getDeck(deckId, db = this.store.read()) {
    const deck = db.decks[deckId];
    if (!deck) {
      throw new Error(`Deck not found: ${deckId}`);
    }
    return deck;
  }

  updateDeck({ deckId, name, description, boxIntervalsDays, archived } = {}) {
    const timestamp = nowIso();
    return this.store.transact((db) => {
      const deck = this.getDeck(deckId, db);
      if (name !== undefined) {
        deck.name = requireText(name, "Deck name");
      }
      if (description !== undefined) {
        deck.description = String(description || "").trim();
      }
      if (boxIntervalsDays !== undefined) {
        const intervals = normalizeIntervals(boxIntervalsDays);
        deck.settings = {
          ...(deck.settings || {}),
          boxIntervalsDays: intervals
        };
        for (const cardId of deck.cardIds) {
          const card = db.cards[cardId];
          if (card) {
            card.box = clampBox(card.box, deck.settings);
            card.updatedAt = timestamp;
          }
        }
      }
      if (archived !== undefined) {
        deck.archived = Boolean(archived);
      }
      deck.updatedAt = timestamp;
      return compactDeck(deck);
    });
  }

  archiveDeck({ deckId, archived = true } = {}) {
    return this.updateDeck({ deckId, archived });
  }

  deleteDeck({ deckId } = {}) {
    return this.store.transact((db) => {
      const deck = this.getDeck(deckId, db);
      const deletedCardIds = new Set(deck.cardIds);
      for (const cardId of deletedCardIds) {
        delete db.cards[cardId];
      }
      db.reviews = db.reviews.filter((review) => !deletedCardIds.has(review.cardId) && review.deckId !== deck.id);
      delete db.decks[deck.id];
      return {
        deletedDeckId: deck.id,
        deletedCards: deletedCardIds.size
      };
    });
  }

  createCard({ deckId, front, back, notes = "", tags = [] } = {}) {
    const cardFront = requireText(front, "Card front");
    const cardBack = requireText(back, "Card back");
    const timestamp = nowIso();

    return this.store.transact((db) => {
      const deck = this.getDeck(deckId, db);
      const card = {
        id: makeId("card", cardFront),
        deckId: deck.id,
        front: cardFront,
        back: cardBack,
        notes: String(notes || "").trim(),
        tags: normalizeTags(tags),
        box: 1,
        dueAt: timestamp,
        lastReviewedAt: null,
        reviewCount: 0,
        correctCount: 0,
        incorrectCount: 0,
        lapses: 0,
        masteredAt: null,
        suspended: false,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      db.cards[card.id] = card;
      deck.cardIds.push(card.id);
      deck.updatedAt = timestamp;
      return compactCard(card);
    });
  }

  getCard(cardId, db = this.store.read()) {
    const card = db.cards[cardId];
    if (!card) {
      throw new Error(`Card not found: ${cardId}`);
    }
    return card;
  }

  updateCard({ cardId, deckId, front, back, notes, tags, suspended } = {}) {
    const timestamp = nowIso();
    return this.store.transact((db) => {
      const card = this.getCard(cardId, db);
      if (deckId !== undefined && deckId !== card.deckId) {
        const currentDeck = this.getDeck(card.deckId, db);
        const nextDeck = this.getDeck(deckId, db);
        currentDeck.cardIds = currentDeck.cardIds.filter((id) => id !== card.id);
        if (!nextDeck.cardIds.includes(card.id)) {
          nextDeck.cardIds.push(card.id);
        }
        currentDeck.updatedAt = timestamp;
        nextDeck.updatedAt = timestamp;
        card.deckId = nextDeck.id;
        card.box = clampBox(card.box, nextDeck.settings);
      }
      if (front !== undefined) {
        card.front = requireText(front, "Card front");
      }
      if (back !== undefined) {
        card.back = requireText(back, "Card back");
      }
      if (notes !== undefined) {
        card.notes = String(notes || "").trim();
      }
      if (tags !== undefined) {
        card.tags = normalizeTags(tags);
      }
      if (suspended !== undefined) {
        card.suspended = Boolean(suspended);
      }
      card.updatedAt = timestamp;
      return compactCard(card);
    });
  }

  deleteCard({ cardId } = {}) {
    return this.store.transact((db) => {
      const card = this.getCard(cardId, db);
      const deck = this.getDeck(card.deckId, db);
      deck.cardIds = deck.cardIds.filter((id) => id !== card.id);
      deck.updatedAt = nowIso();
      db.reviews = db.reviews.filter((review) => review.cardId !== card.id);
      delete db.cards[card.id];
      return {
        deletedCardId: card.id,
        deckId: deck.id
      };
    });
  }

  listCards({
    deckId,
    query = "",
    tag = "",
    dueOnly = false,
    dueBefore,
    dueAfter,
    box,
    mastered,
    reviewCountMin,
    reviewCountMax,
    hideMastered = false,
    includeSuspended = false,
    includeArchived = false,
    limit = 200,
    offset = 0
  } = {}) {
    const db = this.store.read();
    const timestamp = new Date();
    const normalizedQuery = String(query || "").trim().toLowerCase();
    const beforeDate = parseOptionalDate(dueBefore, "dueBefore");
    const afterDate = parseOptionalDate(dueAfter, "dueAfter");
    const boxFilter = box ? Number.parseInt(box, 10) : null;
    const minReviews = reviewCountMin !== undefined && reviewCountMin !== "" ? Number.parseInt(reviewCountMin, 10) : null;
    const maxReviews = reviewCountMax !== undefined && reviewCountMax !== "" ? Number.parseInt(reviewCountMax, 10) : null;
    const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 200, 1), 1000);
    const safeOffset = Math.max(Number.parseInt(offset, 10) || 0, 0);

    let cards = Object.values(db.cards);
    if (!includeArchived) {
      cards = cards.filter((card) => !db.decks[card.deckId]?.archived);
    }
    if (deckId) {
      cards = cards.filter((card) => card.deckId === deckId);
    }
    if (!includeSuspended) {
      cards = cards.filter((card) => !card.suspended);
    }
    if (tag) {
      cards = cards.filter((card) => matchesTag(card, tag));
    }
    if (dueOnly) {
      cards = cards.filter((card) => isDue(card, timestamp));
    }
    if (beforeDate) {
      cards = cards.filter((card) => new Date(card.dueAt).getTime() <= beforeDate.getTime());
    }
    if (afterDate) {
      cards = cards.filter((card) => new Date(card.dueAt).getTime() >= afterDate.getTime());
    }
    if (boxFilter) {
      cards = cards.filter((card) => Number.parseInt(card.box, 10) === boxFilter);
    }
    if (minReviews !== null && Number.isFinite(minReviews)) {
      cards = cards.filter((card) => card.reviewCount >= minReviews);
    }
    if (maxReviews !== null && Number.isFinite(maxReviews)) {
      cards = cards.filter((card) => card.reviewCount <= maxReviews);
    }
    if (mastered !== undefined && mastered !== "") {
      const wantMastered = mastered === true || mastered === "true";
      cards = cards.filter((card) => {
        const deck = db.decks[card.deckId];
        const isMasteredCard = deck ? card.box === maxBox(deck.settings) : false;
        return isMasteredCard === wantMastered;
      });
    }
    if (hideMastered) {
      cards = cards.filter((card) => {
        const deck = db.decks[card.deckId];
        return deck ? card.box < maxBox(deck.settings) : true;
      });
    }
    if (normalizedQuery) {
      cards = cards.filter((card) => {
        const haystack = [card.front, card.back, card.notes, ...(card.tags || [])]
          .join(" ")
          .toLowerCase();
        return haystack.includes(normalizedQuery);
      });
    }

    cards = cards.sort(compareCardsByDueDateAndFront);

    return {
      total: cards.length,
      cards: cards.slice(safeOffset, safeOffset + safeLimit).map(compactCard)
    };
  }

  getDueCards({ deckId, tag = "", limit = 20, includeNotDue = false, hideMastered = false, includeArchived = false } = {}) {
    const db = this.store.read();
    const timestamp = new Date();
    const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 20, 1), 200);
    let cards = Object.values(db.cards).filter((card) => !card.suspended);

    if (!includeArchived) {
      cards = cards.filter((card) => !db.decks[card.deckId]?.archived);
    }

    if (deckId) {
      cards = cards.filter((card) => card.deckId === deckId);
    }

    if (tag) {
      cards = cards.filter((card) => matchesTag(card, tag));
    }

    if (hideMastered) {
      cards = cards.filter((card) => {
        const deck = db.decks[card.deckId];
        return deck ? card.box < maxBox(deck.settings) : true;
      });
    }

    if (!includeNotDue) {
      cards = cards.filter((card) => isDue(card, timestamp));
    }

    cards = cards.sort((a, b) => {
      const dueOrder = new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
      if (dueOrder !== 0) {
        return dueOrder;
      }
      if (a.box !== b.box) {
        return a.box - b.box;
      }
      return a.createdAt.localeCompare(b.createdAt);
    });

    return cards.slice(0, safeLimit).map(compactCard);
  }

  recordReview({ cardId, correct, reviewedAt = nowIso() } = {}) {
    if (typeof correct !== "boolean") {
      throw new Error("correct must be true or false.");
    }

    return this.store.transact((db) => {
      const card = this.getCard(cardId, db);
      const deck = this.getDeck(card.deckId, db);
      const reviewedDate = new Date(reviewedAt);
      const reviewTime = reviewedDate.toISOString();
      const result = applyLeitnerReview(card, correct, deck.settings, reviewedDate);

      card.box = result.toBox;
      card.dueAt = result.nextDueAt;
      card.lastReviewedAt = reviewTime;
      card.reviewCount += 1;
      card.correctCount += correct ? 1 : 0;
      card.incorrectCount += correct ? 0 : 1;
      card.lapses += correct ? 0 : 1;
      card.masteredAt = result.mastered ? (card.masteredAt || reviewTime) : correct ? card.masteredAt : null;
      card.updatedAt = reviewTime;
      deck.updatedAt = reviewTime;

      const review = {
        id: makeId("review", card.id),
        cardId: card.id,
        deckId: deck.id,
        correct,
        action: correct ? "remembered" : "forgot",
        fromBox: result.fromBox,
        toBox: result.toBox,
        reviewedAt: reviewTime,
        nextDueAt: result.nextDueAt
      };
      db.reviews.unshift(review);
      return { card: compactCard(card), review };
    });
  }

  moveCard({ cardId, direction, steps = 1 } = {}) {
    if (!["promote", "demote"].includes(direction)) {
      throw new Error("direction must be promote or demote.");
    }

    const safeSteps = Math.min(Math.max(Number.parseInt(steps, 10) || 1, 1), 10);
    const timestamp = nowIso();

    return this.store.transact((db) => {
      const card = this.getCard(cardId, db);
      const deck = this.getDeck(card.deckId, db);
      const fromBox = clampBox(card.box, deck.settings);
      const delta = direction === "promote" ? safeSteps : -safeSteps;
      const toBox = clampBox(fromBox + delta, deck.settings);

      card.box = toBox;
      card.dueAt = scheduleForBox(toBox, deck.settings, new Date(timestamp));
      card.reviewCount += 1;
      card.correctCount += direction === "promote" ? 1 : 0;
      card.incorrectCount += direction === "demote" ? 1 : 0;
      card.masteredAt = toBox === maxBox(deck.settings) ? (card.masteredAt || timestamp) : null;
      card.updatedAt = timestamp;
      deck.updatedAt = timestamp;

      const review = {
        id: makeId("review", card.id),
        cardId: card.id,
        deckId: deck.id,
        correct: direction === "promote",
        action: `manual_${direction}`,
        fromBox,
        toBox,
        reviewedAt: timestamp,
        nextDueAt: card.dueAt
      };
      db.reviews.unshift(review);
      return { card: compactCard(card), review };
    });
  }

  promoteCard({ cardId, steps = 1 } = {}) {
    return this.moveCard({ cardId, direction: "promote", steps });
  }

  demoteCard({ cardId, steps = 1 } = {}) {
    return this.moveCard({ cardId, direction: "demote", steps });
  }

  exportData({ format = "json", deckId, includeArchived = true } = {}) {
    const db = this.store.read();
    if (format === "json") {
      if (!deckId && includeArchived) {
        return db;
      }
      const deckIds = new Set(
        Object.values(db.decks)
          .filter((deck) => (!deckId || deck.id === deckId) && (includeArchived || !deck.archived))
          .map((deck) => deck.id)
      );
      const cards = Object.fromEntries(Object.entries(db.cards).filter(([, card]) => deckIds.has(card.deckId)));
      return {
        ...db,
        decks: Object.fromEntries(Object.entries(db.decks).filter(([id]) => deckIds.has(id))),
        cards,
        reviews: db.reviews.filter((review) => deckIds.has(review.deckId))
      };
    }

    if (format === "csv") {
      let cards = Object.values(db.cards);
      if (!includeArchived) {
        cards = cards.filter((card) => !db.decks[card.deckId]?.archived);
      }
      if (deckId) {
        cards = cards.filter((card) => card.deckId === deckId);
      }
      cards = cards.sort(compareCardsByDueDateAndFront).map(compactCard);
      const header = ["id", "deckId", "front", "back", "notes", "tags", "box", "dueAt", "reviewCount", "correctCount", "incorrectCount", "masteredAt", "suspended"];
      const rows = cards.map((card) => [
        card.id,
        card.deckId,
        card.front,
        card.back,
        card.notes,
        (card.tags || []).join(";"),
        card.box,
        card.dueAt,
        card.reviewCount,
        card.correctCount,
        card.incorrectCount,
        card.masteredAt || "",
        card.suspended
      ].map(csvEscape).join(","));
      return `${header.join(",")}\n${rows.join("\n")}\n`;
    }

    throw new Error("format must be json or csv.");
  }

  buildDailyPractice(reviews, days = 14, now = new Date()) {
    const byDate = new Map();
    const newest = new Date(now);
    newest.setHours(0, 0, 0, 0);

    for (let index = days - 1; index >= 0; index -= 1) {
      const date = new Date(newest);
      date.setDate(newest.getDate() - index);
      const key = localDateKey(date);
      byDate.set(key, {
        date: key,
        total: 0,
        remembered: 0,
        forgotten: 0,
        manual: 0
      });
    }

    for (const review of reviews) {
      const key = localDateKey(review.reviewedAt);
      const bucket = byDate.get(key);
      if (!bucket) {
        continue;
      }
      bucket.total += 1;
      if (String(review.action || "").startsWith("manual_")) {
        bucket.manual += 1;
      } else if (review.correct) {
        bucket.remembered += 1;
      } else {
        bucket.forgotten += 1;
      }
    }

    return Array.from(byDate.values());
  }

  buildPracticeHeatmap(reviews, days = 365, now = new Date()) {
    const dailyPractice = this.buildDailyPractice(reviews, days, now);
    const totalReviews = dailyPractice.reduce((sum, day) => sum + day.total, 0);
    const daysLearned = dailyPractice.filter((day) => day.total > 0).length;
    const maxDailyReviews = Math.max(0, ...dailyPractice.map((day) => day.total));

    let longestStreak = 0;
    let activeStreak = 0;
    for (const day of dailyPractice) {
      if (day.total > 0) {
        activeStreak += 1;
        longestStreak = Math.max(longestStreak, activeStreak);
      } else {
        activeStreak = 0;
      }
    }

    let currentStreak = 0;
    for (let index = dailyPractice.length - 1; index >= 0; index -= 1) {
      if (dailyPractice[index].total <= 0) {
        break;
      }
      currentStreak += 1;
    }

    const cells = dailyPractice.map((day) => {
      let level = 0;
      if (day.total > 0 && maxDailyReviews > 0) {
        level = Math.max(1, Math.ceil((day.total / maxDailyReviews) * 5));
      }
      return {
        ...day,
        level
      };
    });

    return {
      rangeDays: days,
      totalReviews,
      daysLearned,
      dailyAverage: daysLearned ? Math.round(totalReviews / daysLearned) : 0,
      longestStreak,
      currentStreak,
      maxDailyReviews,
      cells
    };
  }

  buildCategoryStats(cards, db, now = new Date()) {
    const categories = new Map();

    const ensureCategory = (id, label) => {
      if (!categories.has(id)) {
        categories.set(id, {
          id,
          label,
          totalCards: 0,
          dueCards: 0,
          newCards: 0,
          masteredCards: 0,
          deckIds: []
        });
      }
      return categories.get(id);
    };

    for (const card of cards) {
      if (card.suspended) {
        continue;
      }
      const tags = Array.isArray(card.tags) && card.tags.length ? card.tags : ["Uncategorized"];
      for (const tag of tags) {
        const id = tag === "Uncategorized" ? "__uncategorized" : normalizedTag(tag);
        const category = ensureCategory(id, tag);
        const deck = db.decks[card.deckId];
        category.totalCards += 1;
        category.dueCards += isDue(card, now) ? 1 : 0;
        category.newCards += card.reviewCount === 0 ? 1 : 0;
        category.masteredCards += deck && card.box === maxBox(deck.settings) ? 1 : 0;
        if (!category.deckIds.includes(card.deckId)) {
          category.deckIds.push(card.deckId);
        }
      }
    }

    return Array.from(categories.values())
      .map((category) => ({
        ...category,
        masteryPercent: category.totalCards
          ? Math.round((category.masteredCards / category.totalCards) * 100)
          : 0
      }))
      .sort((a, b) => b.dueCards - a.dueCards || b.totalCards - a.totalCards || a.label.localeCompare(b.label));
  }

  getProgress({ includeArchived = false } = {}) {
    const db = this.store.read();
    const timestamp = new Date();
    const visibleDeckIds = new Set(Object.values(db.decks)
      .filter((deck) => includeArchived || !deck.archived)
      .map((deck) => deck.id));
    const allCards = Object.values(db.cards).filter((card) => visibleDeckIds.has(card.deckId));
    const decks = Object.values(db.decks)
      .filter((deck) => visibleDeckIds.has(deck.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((deck) => {
        const cards = deck.cardIds.map((cardId) => db.cards[cardId]).filter(Boolean);
        const activeCards = cards.filter((card) => !card.suspended);
        const dueCards = activeCards.filter((card) => isDue(card, timestamp));
        const newCards = activeCards.filter((card) => card.reviewCount === 0);
        const masteredCards = activeCards.filter((card) => card.box === maxBox(deck.settings));
        const totalCards = activeCards.length;
        return {
          id: deck.id,
          name: deck.name,
          description: deck.description,
          settings: deck.settings,
          archived: deck.archived,
          totalCards,
          dueCards: dueCards.length,
          newCards: newCards.length,
          masteredCards: masteredCards.length,
          masteryPercent: totalCards ? Math.round((masteredCards.length / totalCards) * 100) : 0,
          boxCounts: buildBoxCounts(activeCards, deck.settings),
          updatedAt: deck.updatedAt,
          createdAt: deck.createdAt
        };
      });

    return {
      generatedAt: timestamp.toISOString(),
      dataFile: this.store.filePath,
      totals: {
        decks: decks.length,
        cards: decks.reduce((sum, deck) => sum + deck.totalCards, 0),
        dueCards: decks.reduce((sum, deck) => sum + deck.dueCards, 0),
        masteredCards: decks.reduce((sum, deck) => sum + deck.masteredCards, 0)
      },
      dailyPractice: this.buildDailyPractice(db.reviews, 14, timestamp),
      practiceHeatmap: this.buildPracticeHeatmap(db.reviews, 365, timestamp),
      categories: this.buildCategoryStats(allCards, db, timestamp),
      decks
    };
  }
}
