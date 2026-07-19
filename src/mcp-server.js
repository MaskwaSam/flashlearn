#!/usr/bin/env node
import readline from "node:readline";
import { FlashLearn } from "./flashlearn.js";
import { isMainModule } from "./is-main.js";

const PROTOCOL_VERSION = "2025-06-18";
const SUPPORTED_PROTOCOL_VERSIONS = new Set([PROTOCOL_VERSION, "2025-03-26", "2024-11-05"]);

const flashlearn = new FlashLearn();

const tools = [
  {
    name: "create_deck",
    title: "Create Deck",
    description: "Create a deck for a subject you want to learn to mastery.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Deck name." },
        description: { type: "string", description: "Optional deck description." },
        boxIntervalsDays: {
          type: "array",
          description: "Optional Leitner intervals in days for each box. Defaults to 0, 1, 2, 4, 7, 14, 30.",
          items: { type: "number", minimum: 0 }
        }
      },
      required: ["name"]
    }
  },
  {
    name: "list_decks",
    title: "List Decks",
    description: "List all FlashLearn decks.",
    inputSchema: {
      type: "object",
      properties: {
        includeArchived: { type: "boolean", default: false }
      }
    }
  },
  {
    name: "update_deck",
    title: "Update Deck",
    description: "Update deck name, description, archive state, or custom Leitner intervals.",
    inputSchema: {
      type: "object",
      properties: {
        deckId: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        archived: { type: "boolean" },
        boxIntervalsDays: { type: "array", items: { type: "number", minimum: 0 } }
      },
      required: ["deckId"]
    }
  },
  {
    name: "archive_deck",
    title: "Archive Deck",
    description: "Archive or restore a deck without deleting cards.",
    inputSchema: {
      type: "object",
      properties: {
        deckId: { type: "string" },
        archived: { type: "boolean", default: true }
      },
      required: ["deckId"]
    }
  },
  {
    name: "delete_deck",
    title: "Delete Deck",
    description: "Delete a deck and its cards/reviews.",
    inputSchema: {
      type: "object",
      properties: {
        deckId: { type: "string" }
      },
      required: ["deckId"]
    }
  },
  {
    name: "create_card",
    title: "Create Card",
    description: "Create a flashcard in a deck. New cards start in Leitner box 1 and are due immediately.",
    inputSchema: {
      type: "object",
      properties: {
        deckId: { type: "string", description: "Deck id." },
        front: { type: "string", description: "Prompt side of the card." },
        back: { type: "string", description: "Answer side of the card." },
        notes: { type: "string", description: "Optional notes." },
        tags: {
          description: "Optional tags as an array or comma-separated string.",
          oneOf: [
            { type: "array", items: { type: "string" } },
            { type: "string" }
          ]
        }
      },
      required: ["deckId", "front", "back"]
    }
  },
  {
    name: "update_card",
    title: "Update Card",
    description: "Update a card prompt, answer, notes, tags, deck, or suspended state.",
    inputSchema: {
      type: "object",
      properties: {
        cardId: { type: "string" },
        deckId: { type: "string" },
        front: { type: "string" },
        back: { type: "string" },
        notes: { type: "string" },
        tags: {
          oneOf: [
            { type: "array", items: { type: "string" } },
            { type: "string" }
          ]
        },
        suspended: { type: "boolean" }
      },
      required: ["cardId"]
    }
  },
  {
    name: "delete_card",
    title: "Delete Card",
    description: "Delete one card and its review history.",
    inputSchema: {
      type: "object",
      properties: {
        cardId: { type: "string" }
      },
      required: ["cardId"]
    }
  },
  {
    name: "read_cards",
    title: "Read Cards",
    description: "Read or search cards. Use deckId to narrow to one deck.",
    inputSchema: {
      type: "object",
      properties: {
        deckId: { type: "string" },
        query: { type: "string" },
        tag: { type: "string", description: "Only return cards with this tag. Use __uncategorized for cards with no tags." },
        dueOnly: { type: "boolean", default: false },
        dueBefore: { type: "string", description: "Only cards due on or before this date/time." },
        dueAfter: { type: "string", description: "Only cards due on or after this date/time." },
        box: { type: "integer", minimum: 1 },
        mastered: { type: "boolean" },
        reviewCountMin: { type: "integer", minimum: 0 },
        reviewCountMax: { type: "integer", minimum: 0 },
        hideMastered: { type: "boolean", default: false },
        includeSuspended: { type: "boolean", default: false },
        includeArchived: { type: "boolean", default: false },
        limit: { type: "integer", minimum: 1, maximum: 1000, default: 200 },
        offset: { type: "integer", minimum: 0, default: 0 }
      }
    }
  },
  {
    name: "due_cards",
    title: "Due Cards",
    description: "Get cards for a study session. Set includeNotDue to true to study as much as you want.",
    inputSchema: {
      type: "object",
      properties: {
        deckId: { type: "string" },
        tag: { type: "string", description: "Only study cards with this tag. Use __uncategorized for cards with no tags." },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 20 },
        includeNotDue: { type: "boolean", default: false },
        hideMastered: { type: "boolean", default: false },
        includeArchived: { type: "boolean", default: false }
      }
    }
  },
  {
    name: "review_card",
    title: "Review Card",
    description: "Record a Leitner review. correct=true promotes one box; correct=false sends the card to box 1.",
    inputSchema: {
      type: "object",
      properties: {
        cardId: { type: "string" },
        correct: { type: "boolean" }
      },
      required: ["cardId", "correct"]
    }
  },
  {
    name: "promote_card",
    title: "Promote Card",
    description: "Manually promote a card by one or more Leitner boxes.",
    inputSchema: {
      type: "object",
      properties: {
        cardId: { type: "string" },
        steps: { type: "integer", minimum: 1, maximum: 10, default: 1 }
      },
      required: ["cardId"]
    }
  },
  {
    name: "demote_card",
    title: "Demote Card",
    description: "Manually demote a card by one or more Leitner boxes.",
    inputSchema: {
      type: "object",
      properties: {
        cardId: { type: "string" },
        steps: { type: "integer", minimum: 1, maximum: 10, default: 1 }
      },
      required: ["cardId"]
    }
  },
  {
    name: "progress",
    title: "Progress",
    description: "Show progress across each deck, including due cards, new cards, mastered cards, and Leitner box counts.",
    inputSchema: {
      type: "object",
      properties: {
        includeArchived: { type: "boolean", default: false }
      }
    }
  },
  {
    name: "export_data",
    title: "Export Data",
    description: "Export FlashLearn data as JSON or card CSV for backup or migration.",
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string", enum: ["json", "csv"], default: "json" },
        deckId: { type: "string" },
        includeArchived: { type: "boolean", default: true }
      }
    }
  }
];

function asToolResult(value) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(value, null, 2)
      }
    ],
    structuredContent: value,
    isError: false
  };
}

async function callTool(name, args = {}) {
  switch (name) {
    case "create_deck":
      return asToolResult(flashlearn.createDeck(args));
    case "list_decks":
      return asToolResult({ decks: flashlearn.listDecks(args) });
    case "update_deck":
      return asToolResult(flashlearn.updateDeck(args));
    case "archive_deck":
      return asToolResult(flashlearn.archiveDeck(args));
    case "delete_deck":
      return asToolResult(flashlearn.deleteDeck(args));
    case "create_card":
      return asToolResult(flashlearn.createCard(args));
    case "update_card":
      return asToolResult(flashlearn.updateCard(args));
    case "delete_card":
      return asToolResult(flashlearn.deleteCard(args));
    case "read_cards":
      return asToolResult(flashlearn.listCards(args));
    case "due_cards":
      return asToolResult({ cards: flashlearn.getDueCards(args) });
    case "review_card":
      return asToolResult(flashlearn.recordReview(args));
    case "promote_card":
      return asToolResult(flashlearn.promoteCard(args));
    case "demote_card":
      return asToolResult(flashlearn.demoteCard(args));
    case "progress":
      return asToolResult(flashlearn.getProgress(args));
    case "export_data":
      return asToolResult({ format: args.format || "json", data: flashlearn.exportData(args) });
    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
  }
}

function response(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function errorResponse(id, code, message, data) {
  const error = { code, message };
  if (data) {
    error.data = data;
  }
  return { jsonrpc: "2.0", id, error };
}

async function handleMessage(message) {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") {
    return errorResponse(message?.id ?? null, -32600, "Invalid JSON-RPC request.");
  }

  const isNotification = !Object.prototype.hasOwnProperty.call(message, "id");

  try {
    switch (message.method) {
      case "initialize": {
        const requested = message.params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : PROTOCOL_VERSION;
        return response(message.id, {
          protocolVersion,
          capabilities: {
            tools: {
              listChanged: false
            }
          },
          serverInfo: {
            name: "flashlearn",
            title: "FlashLearn Leitner Study Server",
            version: "0.1.0"
          },
          instructions: "Use FlashLearn tools to create decks and cards, study due cards, review recall, and inspect progress."
        });
      }
      case "notifications/initialized":
        return null;
      case "ping":
        return isNotification ? null : response(message.id, {});
      case "tools/list":
        return response(message.id, { tools });
      case "tools/call": {
        const name = message.params?.name;
        const args = message.params?.arguments || {};
        if (!name) {
          return errorResponse(message.id, -32602, "tools/call requires params.name.");
        }
        return response(message.id, await callTool(name, args));
      }
      default:
        return isNotification ? null : errorResponse(message.id, -32601, `Method not found: ${message.method}`);
    }
  } catch (error) {
    const code = Number.isInteger(error.code) ? error.code : -32000;
    return errorResponse(message.id, code, error.message || "Server error.");
  }
}

export function startMcpServer({ input = process.stdin, output = process.stdout } = {}) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });

  rl.on("line", async (line) => {
    if (!line.trim()) {
      return;
    }

    let message;
    try {
      message = JSON.parse(line);
    } catch (error) {
      output.write(`${JSON.stringify(errorResponse(null, -32700, "Parse error."))}\n`);
      return;
    }

    const result = await handleMessage(message);
    if (result) {
      output.write(`${JSON.stringify(result)}\n`);
    }
  });
}

if (isMainModule(import.meta.url)) {
  startMcpServer();
}
