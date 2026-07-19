export const DEFAULT_BOX_INTERVAL_DAYS = [0, 1, 2, 4, 7, 14, 30];

export function normalizeIntervals(intervals = DEFAULT_BOX_INTERVAL_DAYS) {
  if (!Array.isArray(intervals) || intervals.length < 2) {
    throw new Error("Leitner intervals must be an array with at least two boxes.");
  }

  return intervals.map((value, index) => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric < 0) {
      throw new Error(`Leitner interval at index ${index} must be a non-negative number.`);
    }
    return numeric;
  });
}

export function maxBox(settings = {}) {
  return normalizeIntervals(settings.boxIntervalsDays).length;
}

export function clampBox(box, settings = {}) {
  const numeric = Number.parseInt(box, 10);
  if (!Number.isFinite(numeric)) {
    return 1;
  }
  return Math.min(Math.max(numeric, 1), maxBox(settings));
}

export function addDays(date, days) {
  const next = new Date(date);
  next.setTime(next.getTime() + days * 24 * 60 * 60 * 1000);
  return next;
}

export function scheduleForBox(box, settings = {}, now = new Date()) {
  const intervals = normalizeIntervals(settings.boxIntervalsDays);
  const safeBox = Math.min(Math.max(Number.parseInt(box, 10) || 1, 1), intervals.length);
  const intervalDays = intervals[safeBox - 1];
  return addDays(now, intervalDays).toISOString();
}

export function isDue(card, now = new Date()) {
  if (card.suspended) {
    return false;
  }
  return new Date(card.dueAt).getTime() <= now.getTime();
}

export function nextBoxAfterReview(card, correct, settings = {}) {
  const current = clampBox(card.box, settings);
  if (correct) {
    return Math.min(current + 1, maxBox(settings));
  }
  return 1;
}

export function applyLeitnerReview(card, correct, settings = {}, now = new Date()) {
  const fromBox = clampBox(card.box, settings);
  const toBox = nextBoxAfterReview({ ...card, box: fromBox }, correct, settings);

  return {
    fromBox,
    toBox,
    nextDueAt: scheduleForBox(toBox, settings, now),
    mastered: correct && toBox === maxBox(settings)
  };
}

export function buildBoxCounts(cards, settings = {}) {
  const counts = {};
  for (let index = 1; index <= maxBox(settings); index += 1) {
    counts[index] = 0;
  }

  for (const card of cards) {
    const box = clampBox(card.box, settings);
    counts[box] = (counts[box] || 0) + 1;
  }

  return counts;
}
