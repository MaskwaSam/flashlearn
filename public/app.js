const state = {
  progress: null,
  decks: [],
  cards: [],
  studyQueue: [],
  currentCard: null,
  answerVisible: false
};

const elements = {
  dataFile: document.querySelector("#dataFile"),
  deckSelect: document.querySelector("#deckSelect"),
  categorySelect: document.querySelector("#categorySelect"),
  allCardsToggle: document.querySelector("#allCardsToggle"),
  backupButton: document.querySelector("#backupButton"),
  exportCsvButton: document.querySelector("#exportCsvButton"),
  dueOnlyToggle: document.querySelector("#dueOnlyToggle"),
  hideMasteredToggle: document.querySelector("#hideMasteredToggle"),
  focusModeToggle: document.querySelector("#focusModeToggle"),
  hideEmptyDecksToggle: document.querySelector("#hideEmptyDecksToggle"),
  showArchivedToggle: document.querySelector("#showArchivedToggle"),
  refreshButton: document.querySelector("#refreshButton"),
  startStudyButton: document.querySelector("#startStudyButton"),
  summaryStrip: document.querySelector("#summaryStrip"),
  dailyPractice: document.querySelector("#dailyPractice"),
  heatmapStats: document.querySelector("#heatmapStats"),
  practiceStreak: document.querySelector("#practiceStreak"),
  categoryVisuals: document.querySelector("#categoryVisuals"),
  categoryCount: document.querySelector("#categoryCount"),
  deckProgress: document.querySelector("#deckProgress"),
  studyCount: document.querySelector("#studyCount"),
  studyCard: document.querySelector("#studyCard"),
  revealButton: document.querySelector("#revealButton"),
  forgotButton: document.querySelector("#forgotButton"),
  rememberedButton: document.querySelector("#rememberedButton"),
  manualPromoteButton: document.querySelector("#manualPromoteButton"),
  manualDemoteButton: document.querySelector("#manualDemoteButton"),
  skipButton: document.querySelector("#skipButton"),
  deckForm: document.querySelector("#deckForm"),
  deckName: document.querySelector("#deckName"),
  deckDescription: document.querySelector("#deckDescription"),
  deckIntervals: document.querySelector("#deckIntervals"),
  deckSettingsForm: document.querySelector("#deckSettingsForm"),
  selectedDeckName: document.querySelector("#selectedDeckName"),
  selectedDeckDescription: document.querySelector("#selectedDeckDescription"),
  selectedDeckIntervals: document.querySelector("#selectedDeckIntervals"),
  deckArchivedState: document.querySelector("#deckArchivedState"),
  archiveDeckButton: document.querySelector("#archiveDeckButton"),
  deleteDeckButton: document.querySelector("#deleteDeckButton"),
  cardForm: document.querySelector("#cardForm"),
  cardFront: document.querySelector("#cardFront"),
  cardBack: document.querySelector("#cardBack"),
  cardTags: document.querySelector("#cardTags"),
  cardSearch: document.querySelector("#cardSearch"),
  boxFilter: document.querySelector("#boxFilter"),
  dueRangeFilter: document.querySelector("#dueRangeFilter"),
  masteredFilter: document.querySelector("#masteredFilter"),
  reviewMinFilter: document.querySelector("#reviewMinFilter"),
  reviewMaxFilter: document.querySelector("#reviewMaxFilter"),
  cardLibrary: document.querySelector("#cardLibrary"),
  toast: document.querySelector("#toast")
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: {
      "content-type": "application/json",
      ...(options.headers || {})
    },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || `Request failed: ${response.status}`);
  }
  return payload;
}

function selectedDeckId() {
  return elements.deckSelect.value || "";
}

function selectedCategory() {
  return elements.categorySelect.value || "";
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("visible");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => elements.toast.classList.remove("visible"), 2200);
}

function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[character]));
}

function deckById(deckId) {
  return state.decks.find((deck) => deck.id === deckId);
}

function isDue(card) {
  return new Date(card.dueAt).getTime() <= Date.now();
}

function maxBoxForCard(card) {
  const deck = deckById(card.deckId);
  return deck?.settings?.boxIntervalsDays?.length || 7;
}

function parseIntervals(value) {
  const text = String(value || "").trim();
  if (!text) {
    return undefined;
  }
  return text
    .split(",")
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isFinite(item));
}

function intervalsToText(deck) {
  return (deck?.settings?.boxIntervalsDays || []).join(",");
}

function isFormField(element) {
  return ["INPUT", "TEXTAREA", "SELECT"].includes(element?.tagName);
}

function categoriesForSelectedDeck() {
  const deckId = selectedDeckId();
  const categories = state.progress?.categories || [];
  if (!deckId) {
    return categories;
  }
  return categories.filter((category) => category.deckIds.includes(deckId));
}

function currentFilterLabel() {
  const category = categoriesForSelectedDeck().find((item) => item.id === selectedCategory());
  return category ? category.label : "all categories";
}

function renderDeckSelect() {
  const current = selectedDeckId();
  elements.deckSelect.innerHTML = "";

  if (!state.decks.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No decks";
    elements.deckSelect.append(option);
    return;
  }

  for (const deck of state.decks) {
    const option = document.createElement("option");
    option.value = deck.id;
    option.textContent = deck.name;
    elements.deckSelect.append(option);
  }

  if (state.decks.some((deck) => deck.id === current)) {
    elements.deckSelect.value = current;
  }
}

function renderDeckSettings() {
  const deck = deckById(selectedDeckId());
  const hasDeck = Boolean(deck);
  elements.selectedDeckName.value = deck?.name || "";
  elements.selectedDeckDescription.value = deck?.description || "";
  elements.selectedDeckIntervals.value = intervalsToText(deck);
  elements.deckArchivedState.textContent = deck?.archived ? "Archived" : "Active";
  elements.archiveDeckButton.textContent = deck?.archived ? "Restore" : "Archive";
  for (const control of [
    elements.selectedDeckName,
    elements.selectedDeckDescription,
    elements.selectedDeckIntervals,
    elements.archiveDeckButton,
    elements.deleteDeckButton
  ]) {
    control.disabled = !hasDeck;
  }
}

function renderBoxFilter() {
  const current = elements.boxFilter.value;
  const deck = deckById(selectedDeckId());
  const maxBox = deck?.settings?.boxIntervalsDays?.length || 7;
  elements.boxFilter.innerHTML = '<option value="">All boxes</option>';
  for (let box = 1; box <= maxBox; box += 1) {
    const option = document.createElement("option");
    option.value = String(box);
    option.textContent = `Box ${box}`;
    elements.boxFilter.append(option);
  }
  if ([...elements.boxFilter.options].some((option) => option.value === current)) {
    elements.boxFilter.value = current;
  }
}

function renderCategorySelect() {
  const current = selectedCategory();
  const categories = categoriesForSelectedDeck();
  elements.categorySelect.innerHTML = '<option value="">All categories</option>';

  for (const category of categories) {
    const option = document.createElement("option");
    option.value = category.id;
    option.textContent = `${category.label} (${category.totalCards})`;
    elements.categorySelect.append(option);
  }

  if (categories.some((category) => category.id === current)) {
    elements.categorySelect.value = current;
  }
}

function renderSummary() {
  const totals = state.progress?.totals || { decks: 0, cards: 0, dueCards: 0, masteredCards: 0 };
  const today = state.progress?.dailyPractice?.at(-1)?.total || 0;
  const items = [
    ["Decks", totals.decks],
    ["Cards", totals.cards],
    ["Due", totals.dueCards],
    ["Mastered", totals.masteredCards],
    ["Today", today]
  ];

  elements.summaryStrip.innerHTML = "";
  for (const [label, value] of items) {
    const item = document.createElement("div");
    item.className = "summary-item";
    item.innerHTML = `<strong>${value}</strong><span>${label}</span>`;
    elements.summaryStrip.append(item);
  }
}

function practiceStreak(days) {
  let streak = 0;
  for (let index = days.length - 1; index >= 0; index -= 1) {
    if (days[index].total <= 0) {
      break;
    }
    streak += 1;
  }
  return streak;
}

function renderDailyPractice() {
  const heatmap = state.progress?.practiceHeatmap;
  const days = heatmap?.cells || state.progress?.dailyPractice || [];
  const currentStreak = heatmap?.currentStreak ?? practiceStreak(days);
  const longestStreak = heatmap?.longestStreak ?? currentStreak;
  const daysLearned = heatmap?.daysLearned ?? days.filter((day) => day.total > 0).length;
  const dailyAverage = heatmap?.dailyAverage ?? 0;

  elements.practiceStreak.textContent = `${currentStreak} day${currentStreak === 1 ? "" : "s"} streak`;
  elements.heatmapStats.innerHTML = `
    <span>Daily average: <strong>${dailyAverage}</strong> cards</span>
    <span>Days learned: <strong>${daysLearned}</strong></span>
    <span>Longest streak: <strong>${longestStreak}</strong> days</span>
    <span>Current streak: <strong>${currentStreak}</strong></span>
  `;
  elements.dailyPractice.innerHTML = "";

  const scroll = document.createElement("div");
  scroll.className = "heatmap-scroll";
  const monthRow = document.createElement("div");
  monthRow.className = "heatmap-months";
  const grid = document.createElement("div");
  grid.className = "practice-heatmap";

  const endDate = days.length ? new Date(`${days.at(-1).date}T00:00:00`) : new Date();
  const monthNames = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const monthDate = new Date(endDate);
    monthDate.setDate(1);
    monthDate.setMonth(endDate.getMonth() - offset);
    monthNames.push(monthDate.toLocaleDateString(undefined, { month: "short" }));
  }

  for (const day of days) {
    const node = document.createElement("div");
    node.className = `heatmap-cell level-${day.level || 0}`;
    node.title = `${day.date}: ${day.total} card${day.total === 1 ? "" : "s"} practiced`;
    node.setAttribute("aria-label", node.title);
    grid.append(node);
  }

  monthRow.innerHTML = monthNames.map((month) => `<span>${month}</span>`).join("");
  scroll.append(monthRow, grid);
  elements.dailyPractice.append(scroll);
}

function renderCategoryVisuals() {
  const categories = categoriesForSelectedDeck();
  elements.categoryCount.textContent = `${categories.length} categor${categories.length === 1 ? "y" : "ies"}`;
  elements.categoryVisuals.innerHTML = "";

  if (!categories.length) {
    elements.categoryVisuals.innerHTML = '<p class="empty-state">Add tags to cards to build category visuals.</p>';
    return;
  }

  const allButton = document.createElement("button");
  allButton.type = "button";
  allButton.className = `category-chip ${selectedCategory() ? "" : "active"}`;
  allButton.dataset.category = "";
  const selectedDeck = state.progress?.decks.find((deck) => deck.id === selectedDeckId());
  const allCardsCount = selectedDeck ? selectedDeck.totalCards : state.progress?.totals?.cards || 0;
  allButton.innerHTML = `<strong>All</strong><span>${allCardsCount} cards</span>`;
  elements.categoryVisuals.append(allButton);

  for (const category of categories) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `category-chip ${selectedCategory() === category.id ? "active" : ""}`;
    chip.dataset.category = category.id;
    chip.innerHTML = `
      <strong>${escapeText(category.label)}</strong>
      <span>${category.dueCards} due / ${category.totalCards} cards</span>
      <i style="width: ${category.masteryPercent}%"></i>
    `;
    elements.categoryVisuals.append(chip);
  }
}

function renderProgress() {
  elements.deckProgress.innerHTML = "";

  if (!state.progress?.decks.length) {
    elements.deckProgress.innerHTML = '<p class="empty-state">No decks yet.</p>';
    return;
  }

  const decks = elements.hideEmptyDecksToggle.checked
    ? state.progress.decks.filter((deck) => deck.totalCards > 0)
    : state.progress.decks;

  if (!decks.length) {
    elements.deckProgress.innerHTML = '<p class="empty-state">Empty decks are hidden.</p>';
    return;
  }

  for (const deck of decks) {
    const deckNode = document.createElement("article");
    deckNode.className = `deck-card ${deck.id === selectedDeckId() ? "selected" : ""}`;
    const intervals = deck.settings.boxIntervalsDays || [];
    const boxes = intervals.map((days, index) => {
      const box = index + 1;
      const count = deck.boxCounts[box] || 0;
      return `
        <div class="box-cell ${count ? "filled" : ""}">
          <span>B${box} ${days}d</span>
          <strong>${count}</strong>
        </div>
      `;
    }).join("");

    deckNode.innerHTML = `
      <h3>${escapeText(deck.name)}</h3>
      ${deck.archived ? '<span class="status-dot archived-dot">Archived</span>' : ""}
      <div class="deck-meta">
        <span>${deck.totalCards} cards</span>
        <span>${deck.dueCards} due</span>
        <span>${deck.masteryPercent}% mastered</span>
      </div>
      <div class="progress-track" aria-label="${deck.masteryPercent}% mastered">
        <div class="progress-fill" style="width: ${deck.masteryPercent}%"></div>
      </div>
      <div class="box-row">${boxes}</div>
    `;
    elements.deckProgress.append(deckNode);
  }
}

function renderStudyCard() {
  const card = state.currentCard;
  const deck = card ? deckById(card.deckId) : null;
  elements.studyCount.textContent = `${state.studyQueue.length} cards`;
  const hasCard = Boolean(card);

  for (const button of [
    elements.revealButton,
    elements.forgotButton,
    elements.rememberedButton,
    elements.manualPromoteButton,
    elements.manualDemoteButton,
    elements.skipButton
  ]) {
    button.disabled = !hasCard;
  }
  elements.forgotButton.disabled = !hasCard || !state.answerVisible;
  elements.rememberedButton.disabled = !hasCard || !state.answerVisible;

  if (!card) {
    elements.studyCard.innerHTML = '<p class="empty-state">No cards ready in this view.</p>';
    return;
  }

  const tags = card.tags?.length
    ? card.tags.map((tag) => `<span>${escapeText(tag)}</span>`).join("")
    : "<span>Uncategorized</span>";

  elements.studyCard.innerHTML = `
    <div class="study-context">
      <span>${escapeText(deck?.name || "Deck")}</span>
      <span>Box ${card.box}/${maxBoxForCard(card)}</span>
      <span>${escapeText(currentFilterLabel())}</span>
    </div>
    <div>
      <div class="study-face-label">Front</div>
      <div class="study-face">${escapeText(card.front)}</div>
    </div>
    ${state.answerVisible ? `
      <div>
        <div class="study-face-label">Back</div>
        <div class="study-face">${escapeText(card.back)}</div>
      </div>
    ` : ""}
    <div class="tag-row">${tags}</div>
  `;
}

function renderCards() {
  elements.cardLibrary.innerHTML = "";

  if (!state.cards.length) {
    elements.cardLibrary.innerHTML = '<p class="empty-state">No cards match this view.</p>';
    return;
  }

  for (const card of state.cards) {
    const node = document.createElement("article");
    const mastered = card.box >= maxBoxForCard(card);
    node.className = `library-card ${isDue(card) ? "due" : ""} ${mastered ? "mastered" : ""}`;
    const dueDate = new Date(card.dueAt).toLocaleString();
    const deck = deckById(card.deckId);
    const tags = card.tags?.length ? card.tags.map((tag) => `<span>${escapeText(tag)}</span>`).join("") : "<span>Uncategorized</span>";
    node.innerHTML = `
      <div>
        <div class="library-title-row">
          <h3>${escapeText(card.front)}</h3>
          <span class="status-dot">${isDue(card) ? "Due" : mastered ? "Mastered" : "Later"}</span>
        </div>
        <p>${escapeText(card.back)}</p>
        <div class="tag-row">${tags}</div>
        <div class="deck-meta">
          <span>${escapeText(deck?.name || "Deck")}</span>
          <span>Box ${card.box}/${maxBoxForCard(card)}</span>
          <span>Due ${dueDate}</span>
          <span>${card.reviewCount} reviews</span>
        </div>
      </div>
      <div class="library-actions">
        <button class="secondary" data-action="practice" data-card-id="${card.id}" type="button">Practice</button>
        <button class="secondary" data-action="edit" data-card-id="${card.id}" type="button">Edit</button>
        <button class="secondary" data-action="promote" data-card-id="${card.id}" type="button">+</button>
        <button class="secondary" data-action="demote" data-card-id="${card.id}" type="button">-</button>
        <button class="secondary danger-text" data-action="delete" data-card-id="${card.id}" type="button">Delete</button>
      </div>
    `;
    elements.cardLibrary.append(node);
  }
}

function applyVisibilityToggles() {
  document.body.classList.toggle("practice-focus", elements.focusModeToggle.checked);
}

function selectNextStudyCard() {
  state.currentCard = state.studyQueue[0] || null;
  state.answerVisible = false;
  renderStudyCard();
}

async function refreshAll() {
  const archiveParam = elements.showArchivedToggle.checked ? "?includeArchived=true" : "";
  state.progress = await api(`/api/progress${archiveParam}`);
  state.decks = (await api(`/api/decks${archiveParam}`)).decks;
  elements.dataFile.textContent = state.progress.dataFile;
  renderDeckSelect();
  renderDeckSettings();
  renderBoxFilter();
  renderCategorySelect();
  renderSummary();
  renderDailyPractice();
  renderCategoryVisuals();
  renderProgress();
  applyVisibilityToggles();
  await refreshCards();
}

async function refreshCards() {
  const params = new URLSearchParams();
  if (selectedDeckId()) {
    params.set("deckId", selectedDeckId());
  }
  if (selectedCategory()) {
    params.set("tag", selectedCategory());
  }
  if (elements.cardSearch.value.trim()) {
    params.set("query", elements.cardSearch.value.trim());
  }
  if (elements.dueOnlyToggle.checked) {
    params.set("dueOnly", "true");
  }
  if (elements.showArchivedToggle.checked) {
    params.set("includeArchived", "true");
  }
  if (elements.hideMasteredToggle.checked) {
    params.set("hideMastered", "true");
  }
  if (elements.boxFilter.value) {
    params.set("box", elements.boxFilter.value);
  }
  if (elements.masteredFilter.value) {
    params.set("mastered", elements.masteredFilter.value);
  }
  if (elements.reviewMinFilter.value) {
    params.set("reviewCountMin", elements.reviewMinFilter.value);
  }
  if (elements.reviewMaxFilter.value) {
    params.set("reviewCountMax", elements.reviewMaxFilter.value);
  }
  const dueRange = elements.dueRangeFilter.value;
  const now = new Date();
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  if (dueRange === "overdue") {
    params.set("dueBefore", now.toISOString());
  } else if (dueRange === "today") {
    params.set("dueBefore", endOfToday.toISOString());
  } else if (dueRange === "week") {
    const week = new Date(now);
    week.setDate(now.getDate() + 7);
    params.set("dueBefore", week.toISOString());
  } else if (dueRange === "future") {
    params.set("dueAfter", now.toISOString());
  }
  params.set("limit", "500");

  const payload = await api(`/api/cards?${params}`);
  state.cards = payload.cards;
  renderCards();
}

async function startStudy() {
  const params = new URLSearchParams();
  if (selectedDeckId()) {
    params.set("deckId", selectedDeckId());
  }
  if (selectedCategory()) {
    params.set("tag", selectedCategory());
  }
  params.set("limit", "50");
  if (elements.allCardsToggle.checked) {
    params.set("includeNotDue", "true");
  }
  if (elements.hideMasteredToggle.checked) {
    params.set("hideMastered", "true");
  }
  if (elements.showArchivedToggle.checked) {
    params.set("includeArchived", "true");
  }
  const payload = await api(`/api/study?${params}`);
  state.studyQueue = payload.cards;
  selectNextStudyCard();
}

function skipCard() {
  if (!state.currentCard) {
    return;
  }
  const skipped = state.studyQueue.shift();
  state.studyQueue.push(skipped);
  showToast("Skipped");
  selectNextStudyCard();
}

async function recordReview(correct) {
  if (!state.currentCard) {
    return;
  }
  await api("/api/reviews", {
    method: "POST",
    body: {
      cardId: state.currentCard.id,
      correct
    }
  });
  state.studyQueue.shift();
  showToast(correct ? "Promoted" : "Returned to box 1");
  await refreshAll();
  selectNextStudyCard();
}

async function manualMove(direction, cardId = state.currentCard?.id) {
  if (!cardId) {
    return;
  }
  await api(`/api/cards/${cardId}/${direction}`, { method: "POST", body: { steps: 1 } });
  showToast(direction === "promote" ? "Card promoted" : "Card demoted");
  await refreshAll();
  if (state.currentCard?.id === cardId) {
    state.studyQueue.shift();
    selectNextStudyCard();
  }
}

function practiceCard(cardId) {
  const card = state.cards.find((item) => item.id === cardId);
  if (!card) {
    showToast("Card is hidden by the current filters.");
    return;
  }
  state.studyQueue = [card, ...state.studyQueue.filter((item) => item.id !== card.id)];
  selectNextStudyCard();
  document.querySelector(".study-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function editCard(cardId) {
  const card = state.cards.find((item) => item.id === cardId);
  if (!card) {
    return;
  }
  const front = window.prompt("Front", card.front);
  if (front === null) {
    return;
  }
  const back = window.prompt("Back", card.back);
  if (back === null) {
    return;
  }
  const tags = window.prompt("Tags", (card.tags || []).join(", "));
  if (tags === null) {
    return;
  }
  await api(`/api/cards/${cardId}`, {
    method: "PATCH",
    body: { front, back, tags }
  });
  showToast("Card updated");
  await refreshAll();
}

async function deleteCard(cardId) {
  const card = state.cards.find((item) => item.id === cardId);
  if (!card || !window.confirm(`Delete card "${card.front}"?`)) {
    return;
  }
  await api(`/api/cards/${cardId}`, { method: "DELETE" });
  showToast("Card deleted");
  await refreshAll();
  if (state.currentCard?.id === cardId) {
    state.studyQueue.shift();
    selectNextStudyCard();
  }
}

function refreshFilteredView() {
  renderCategorySelect();
  renderCategoryVisuals();
  renderProgress();
  refreshCards().catch((error) => showToast(error.message));
}

elements.refreshButton.addEventListener("click", () => refreshAll().catch((error) => showToast(error.message)));
elements.backupButton.addEventListener("click", () => {
  window.location.href = "/api/export?format=json";
});
elements.exportCsvButton.addEventListener("click", () => {
  window.location.href = "/api/export?format=csv";
});
elements.deckSelect.addEventListener("change", () => {
  elements.categorySelect.value = "";
  renderDeckSettings();
  renderBoxFilter();
  refreshFilteredView();
});
elements.categorySelect.addEventListener("change", () => {
  renderCategoryVisuals();
  refreshCards().catch((error) => showToast(error.message));
});
elements.cardSearch.addEventListener("input", () => {
  window.clearTimeout(elements.cardSearch.timer);
  elements.cardSearch.timer = window.setTimeout(() => {
    refreshCards().catch((error) => showToast(error.message));
  }, 180);
});
elements.startStudyButton.addEventListener("click", () => startStudy().catch((error) => showToast(error.message)));
elements.revealButton.addEventListener("click", () => {
  state.answerVisible = true;
  renderStudyCard();
});
elements.forgotButton.addEventListener("click", () => recordReview(false).catch((error) => showToast(error.message)));
elements.rememberedButton.addEventListener("click", () => recordReview(true).catch((error) => showToast(error.message)));
elements.manualPromoteButton.addEventListener("click", () => manualMove("promote").catch((error) => showToast(error.message)));
elements.manualDemoteButton.addEventListener("click", () => manualMove("demote").catch((error) => showToast(error.message)));
elements.skipButton.addEventListener("click", skipCard);

for (const toggle of [
  elements.dueOnlyToggle,
  elements.hideMasteredToggle,
  elements.hideEmptyDecksToggle,
  elements.showArchivedToggle
]) {
  toggle.addEventListener("change", () => {
    refreshAll().catch((error) => showToast(error.message));
  });
}

for (const filter of [
  elements.boxFilter,
  elements.dueRangeFilter,
  elements.masteredFilter,
  elements.reviewMinFilter,
  elements.reviewMaxFilter
]) {
  filter.addEventListener("change", () => refreshCards().catch((error) => showToast(error.message)));
  filter.addEventListener("input", () => refreshCards().catch((error) => showToast(error.message)));
}

elements.focusModeToggle.addEventListener("change", applyVisibilityToggles);
elements.allCardsToggle.addEventListener("change", () => {
  if (state.currentCard) {
    startStudy().catch((error) => showToast(error.message));
  }
});

elements.categoryVisuals.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-category]");
  if (!button) {
    return;
  }
  elements.categorySelect.value = button.dataset.category;
  renderCategoryVisuals();
  refreshCards().catch((error) => showToast(error.message));
});

elements.deckForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await api("/api/decks", {
      method: "POST",
      body: {
        name: elements.deckName.value,
        description: elements.deckDescription.value,
        boxIntervalsDays: parseIntervals(elements.deckIntervals.value)
      }
    });
    elements.deckForm.reset();
    showToast("Deck added");
    await refreshAll();
  } catch (error) {
    showToast(error.message);
  }
});

elements.deckSettingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const deckId = selectedDeckId();
    if (!deckId) {
      throw new Error("Select a deck first.");
    }
    await api(`/api/decks/${deckId}`, {
      method: "PATCH",
      body: {
        name: elements.selectedDeckName.value,
        description: elements.selectedDeckDescription.value,
        boxIntervalsDays: parseIntervals(elements.selectedDeckIntervals.value)
      }
    });
    showToast("Deck saved");
    await refreshAll();
  } catch (error) {
    showToast(error.message);
  }
});

elements.archiveDeckButton.addEventListener("click", async () => {
  try {
    const deck = deckById(selectedDeckId());
    if (!deck) {
      return;
    }
    await api(`/api/decks/${deck.id}/archive`, {
      method: "POST",
      body: { archived: !deck.archived }
    });
    showToast(deck.archived ? "Deck restored" : "Deck archived");
    await refreshAll();
  } catch (error) {
    showToast(error.message);
  }
});

elements.deleteDeckButton.addEventListener("click", async () => {
  try {
    const deck = deckById(selectedDeckId());
    if (!deck || !window.confirm(`Delete deck "${deck.name}" and all of its cards?`)) {
      return;
    }
    await api(`/api/decks/${deck.id}`, { method: "DELETE" });
    showToast("Deck deleted");
    state.studyQueue = [];
    selectNextStudyCard();
    await refreshAll();
  } catch (error) {
    showToast(error.message);
  }
});

elements.cardForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const deckId = selectedDeckId();
    if (!deckId) {
      throw new Error("Create or select a deck first.");
    }
    await api("/api/cards", {
      method: "POST",
      body: {
        deckId,
        front: elements.cardFront.value,
        back: elements.cardBack.value,
        tags: elements.cardTags.value
      }
    });
    elements.cardForm.reset();
    showToast("Card added");
    await refreshAll();
  } catch (error) {
    showToast(error.message);
  }
});

elements.cardLibrary.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) {
    return;
  }
  if (button.dataset.action === "practice") {
    practiceCard(button.dataset.cardId);
    return;
  }
  if (button.dataset.action === "edit") {
    editCard(button.dataset.cardId).catch((error) => showToast(error.message));
    return;
  }
  if (button.dataset.action === "delete") {
    deleteCard(button.dataset.cardId).catch((error) => showToast(error.message));
    return;
  }
  manualMove(button.dataset.action, button.dataset.cardId).catch((error) => showToast(error.message));
});

document.addEventListener("keydown", (event) => {
  if (isFormField(event.target) || event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  const key = event.key.toLowerCase();
  if (key === "r" || key === " ") {
    event.preventDefault();
    if (state.currentCard && !state.answerVisible) {
      state.answerVisible = true;
      renderStudyCard();
    }
  } else if (key === "1" || key === "f") {
    if (state.answerVisible) {
      recordReview(false).catch((error) => showToast(error.message));
    }
  } else if (key === "2" || key === "k") {
    if (state.answerVisible) {
      recordReview(true).catch((error) => showToast(error.message));
    }
  } else if (key === "s") {
    skipCard();
  } else if (key === "p") {
    manualMove("promote").catch((error) => showToast(error.message));
  } else if (key === "d") {
    manualMove("demote").catch((error) => showToast(error.message));
  }
});

refreshAll()
  .then(startStudy)
  .catch((error) => showToast(error.message));
