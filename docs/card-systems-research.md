# Card Systems Research

FlashLearn uses the Leitner system as its default because it is understandable, transparent, and easy to operate through both MCP tools and a manual dashboard. This note records other systems worth knowing about when deciding how FlashLearn should evolve.

## Leitner System

Leitner sorts cards into boxes based on recall success. Correct recall moves a card to a less frequent box; missed recall moves it back to the frequent-review box. It is a simple spaced repetition system that works well for physical or digital cards because the learner can inspect the box state directly.

Use when:

- the learner wants a visible mastery ladder
- manual promotion and demotion should stay easy
- the system should remain predictable without a large review-history model

Tradeoff: it does not personalize intervals from long-term recall data; intervals are fixed by box.

Sources:

- Model description: https://en.wikipedia.org/wiki/Leitner_system
- Spaced repetition overview: https://en.wikipedia.org/wiki/Spaced_repetition

## SuperMemo SM-2

SM-2 schedules cards with a per-card easiness factor, repetition count, and interval. A learner grades recall from 0 to 5; successful recalls increase intervals according to the easiness factor, while failures reset the repetition sequence. Many flashcard apps have used SM-2 or modified SM-2 as a baseline.

Use when:

- you want an algorithmic schedule that adapts per card
- self-rated difficulty is acceptable
- the learner is studying many cards over months or years

Tradeoff: the model is less visually obvious than Leitner boxes, and a small implementation mistake can change scheduling behavior.

Sources:

- SuperMemo history and method: https://www.supermemo.com/en/blog/the-true-history-of-spaced-repetition
- SM-2 overview and pseudocode summary: https://en.wikipedia.org/wiki/SuperMemo#Description_of_SM-2_algorithm

## Anki Scheduling

Anki is a mature open-source flashcard application. Its scheduling exposes learning steps, relearning steps, graduating intervals, easy intervals, and other deck options. Historically, Anki used a modified SM-2 style scheduler; newer versions also support FSRS.

Use when:

- the learner wants many deck-level controls
- cards need media, templates, typed answers, or mature import/export
- compatibility with a large existing ecosystem matters

Tradeoff: the configuration surface is large, which can distract from the simple goal of making and studying cards.

Source:

- Anki deck options manual: https://docs.ankiweb.net/deck-options.html

## FSRS

FSRS, the Free Spaced Repetition Scheduler, models memory with difficulty, stability, and retrievability values. It estimates when a card is likely to be forgotten and schedules reviews around a target retention level. FSRS is attractive when there is enough review history to tune or optimize scheduling.

Use when:

- the system has enough review data for adaptive scheduling
- target retention matters more than visible boxes
- a more advanced scheduler is worth the added complexity

Tradeoff: it is harder to explain at a glance, and it needs careful defaults and validation.

Source:

- FSRS algorithm notes: https://github.com/open-spaced-repetition/fsrs4anki/wiki/The-Algorithm

## Pimsleur Graduated Interval Recall

Pimsleur uses very short initial recall intervals, especially for audio language learning. Published interval examples include seconds, minutes, hours, days, months, and years. This is useful when the lesson itself controls the timing of prompts.

Use when:

- content is audio-first
- recall prompts happen inside a timed lesson
- the system needs rapid early repetition

Tradeoff: this is more of a lesson-script timing system than a general deck management system.

Sources:

- Spaced repetition overview with Pimsleur intervals: https://en.wikipedia.org/wiki/Spaced_repetition
- Pimsleur method overview: https://en.wikipedia.org/wiki/Pimsleur_Language_Programs

## Confidence-Based Card Systems

Some systems ask learners to rate confidence or difficulty, then repeat low-confidence cards more often. This can be simple to implement and gives the learner more nuance than a binary remembered/forgot response.

Use when:

- learners want more than pass/fail scoring
- cards vary widely in subjective difficulty
- scheduling does not need to match a formal algorithm

Tradeoff: confidence is self-reported and can be noisy. Some learners also overuse middle ratings.

Source:

- Spaced repetition implementation overview: https://en.wikipedia.org/wiki/Spaced_repetition

## Why FlashLearn Starts With Leitner

The user goal emphasizes mastery, learning by heart, reading cards, creating new entries, promoting and demoting cards, and studying as much as desired. Leitner matches those requirements directly:

- boxes make progress visible in the web dashboard
- promote and demote are first-class operations
- due study and unlimited manual study can coexist
- the data model is readable JSON instead of a hidden scheduler state

Future improvements could add optional SM-2 or FSRS scheduling per deck, but Leitner is the best default for this local MCP-first tool.
