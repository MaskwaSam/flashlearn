import { expect, test } from "@playwright/test";

function attachPageGuards(page) {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(`console error: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => {
    errors.push(`page error: ${error.message}`);
  });
  return errors;
}

async function expectNoPageErrors(errors) {
  expect(errors).toEqual([]);
}

async function expectNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);
}

async function expectButtonsFit(page) {
  const badButtons = await page.locator("button").evaluateAll((buttons) => buttons
    .filter((button) => {
      const style = window.getComputedStyle(button);
      if (style.display === "none" || style.visibility === "hidden") {
        return false;
      }
      return button.scrollWidth > button.clientWidth + 1 || button.scrollHeight > button.clientHeight + 1;
    })
    .map((button) => button.textContent.trim()));
  expect(badButtons).toEqual([]);
}

async function seedPracticeData(request) {
  const existing = await (await request.get("/api/decks?includeArchived=true")).json();
  for (const deck of existing.decks) {
    await request.delete(`/api/decks/${deck.id}`);
  }

  const deck = await (await request.post("/api/decks", {
    data: {
      name: "Visual QA Deck With A Long Name",
      description: "Seeded by Playwright"
    }
  })).json();

  const cards = [];
  for (const item of [
    ["What is impulse?", "Change in momentum.", ["physics", "graphs"]],
    ["Very long card prompt that must wrap without pushing buttons off screen", "A long answer that also wraps.", ["long category name", "visual stress"]],
    ["untagged card", "No category."]
  ]) {
    cards.push(await (await request.post("/api/cards", {
      data: {
        deckId: deck.id,
        front: item[0],
        back: item[1],
        tags: item[2]
      }
    })).json());
  }

  await request.post("/api/reviews", {
    data: {
      cardId: cards[0].id,
      correct: true,
      reviewedAt: "2026-07-01T12:00:00.000Z"
    }
  });
  await request.post("/api/reviews", {
    data: {
      cardId: cards[1].id,
      correct: false,
      reviewedAt: "2026-07-02T12:00:00.000Z"
    }
  });

  return { deck, cards };
}

test("dashboard renders without page errors or visual overflow", async ({ page, request }) => {
  const errors = attachPageGuards(page);
  await seedPracticeData(request);

  await page.goto("/");
  await expect(page.locator("#dailyPractice .heatmap-cell")).toHaveCount(365);
  await expect(page.getByRole("heading", { name: "Practice Heatmap" })).toBeVisible();
  await expect(page.getByText("Daily average:")).toBeVisible();
  await expect(page.locator(".category-chip")).toHaveCount(6);
  await expect(page.getByRole("button", { name: "Start Study" })).toBeVisible();

  await expectNoHorizontalOverflow(page);
  await expectButtonsFit(page);
  await page.screenshot({ path: "test-results/flashlearn-desktop-dashboard.png", fullPage: true });
  await expectNoPageErrors(errors);
});

test("mobile layout keeps heatmap and buttons contained", async ({ page, request }) => {
  const errors = attachPageGuards(page);
  await seedPracticeData(request);
  await page.setViewportSize({ width: 320, height: 1100 });

  await page.goto("/");
  await expect(page.locator("#dailyPractice .heatmap-cell")).toHaveCount(365);

  const heatmapContained = await page.evaluate(() => {
    const panel = document.querySelector(".visual-panel");
    const heatmap = document.querySelector("#dailyPractice");
    const panelBox = panel.getBoundingClientRect();
    const heatmapBox = heatmap.getBoundingClientRect();
    return heatmapBox.left >= panelBox.left - 1 && heatmapBox.right <= panelBox.right + 1;
  });
  expect(heatmapContained).toBe(true);

  await expectNoHorizontalOverflow(page);
  await expectButtonsFit(page);
  await page.screenshot({ path: "test-results/flashlearn-mobile-dashboard.png", fullPage: true });
  await expectNoPageErrors(errors);
});

test("practice flow has no client errors", async ({ page, request }) => {
  const errors = attachPageGuards(page);
  await seedPracticeData(request);

  await page.goto("/");
  await page.getByRole("button", { name: "Start Study" }).click();
  await page.getByRole("button", { name: "Reveal" }).click();
  await expect(page.locator(".study-face").nth(1)).toBeVisible();
  await page.getByRole("button", { name: "Remember" }).click();
  await expect(page.locator("#dailyPractice .heatmap-cell")).toHaveCount(365);

  await expectNoHorizontalOverflow(page);
  await expectButtonsFit(page);
  await expectNoPageErrors(errors);
});

test("stored category markup renders as text without executing", async ({ page, request }) => {
  const errors = attachPageGuards(page);
  const { deck } = await seedPracticeData(request);
  const maliciousTag = '</span><img src=x onerror="window.__flashlearnXss=true">';
  await request.post("/api/cards", {
    data: {
      deckId: deck.id,
      front: "Stored markup test",
      back: "The category label must stay text.",
      tags: [maliciousTag]
    }
  });
  await page.addInitScript(() => {
    window.__flashlearnXss = false;
  });

  await page.goto("/");
  await page.locator("#categorySelect").selectOption({ label: `${maliciousTag} (1)` });
  await page.getByRole("button", { name: "Start Study" }).click();

  await expect(page.locator("#studyCard .study-context > span").nth(2)).toHaveText(maliciousTag);
  await expect(page.locator("#studyCard .study-context img")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__flashlearnXss)).toBe(false);
  await expectNoPageErrors(errors);
});
