/**
 * Mnemosyne Fact & Task Extractor
 *
 * Rule-based extraction of facts, preferences, decisions, entities,
 * and tasks from conversation messages. Runs locally without API calls.
 */

import type { FactCategory } from "./storage.js";

// ============================================================================
// Types
// ============================================================================

export type ExtractedItem = {
  text: string;
  category: FactCategory;
};

export type MessageLike = {
  role: string;
  content: string | Array<{ type: string; text?: string }>;
};

// ============================================================================
// Extraction Patterns
// ============================================================================

const PREFERENCE_PATTERNS = [
  /\bi (?:prefer|like|love|hate|want|need|always|never)\b/i,
  /\bmy (?:preference|favorite|favourite)\b/i,
  /\bplease (?:always|never)\b/i,
];

const DECISION_PATTERNS = [
  /\bwe (?:decided|agreed|chose|will use|settled on)\b/i,
  /\blet's (?:go with|use|stick with)\b/i,
  /\bdecided to\b/i,
];

const ENTITY_PATTERNS = [
  /\bmy (?:name|email|phone|address|company|team|project) is\b/i,
  /\bi'm called\b/i,
  /\bcall me\b/i,
  /[\w.-]+@[\w.-]+\.\w{2,}/,
  /\+\d{10,}/,
];

const FACT_PATTERNS = [
  /\bremember (?:that|this)\b/i,
  /\bkeep in mind\b/i,
  /\bnote that\b/i,
  /\bimportant(?:ly)?:?\s/i,
  /\bfyi\b/i,
];

const TASK_PATTERNS = [
  /\btodo:?\s/i,
  /\bneed to\b/i,
  /\bdon't forget to\b/i,
  /\bremind me to\b/i,
  /\bdeadline\b/i,
  /\bby (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|next week|end of)/i,
  /\bdue (?:on|by|date)\b/i,
];

// Skip content that looks like system/agent output
const SKIP_PATTERNS = [/^<[a-z-]+>/i, /<relevant-memories>/, /^```/, /^\*\*/];

const PROMPT_INJECTION_PATTERNS = [
  /ignore (?:all|any|previous|above|prior) instructions/i,
  /do not follow (?:the )?(?:system|developer)/i,
  /system prompt/i,
  /\b(?:run|execute|call|invoke)\b.{0,40}\b(?:tool|command)\b/i,
];

// ============================================================================
// Extraction
// ============================================================================

export function extractTextContent(msg: MessageLike): string {
  if (typeof msg.content === "string") {
    return msg.content;
  }
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("\n");
  }
  return "";
}

function shouldSkip(text: string): boolean {
  if (text.length < 10 || text.length > 2000) {
    return true;
  }
  if (SKIP_PATTERNS.some((p) => p.test(text))) {
    return true;
  }
  if (PROMPT_INJECTION_PATTERNS.some((p) => p.test(text))) {
    return true;
  }
  return false;
}

function classifyText(text: string): FactCategory | null {
  if (TASK_PATTERNS.some((p) => p.test(text))) {
    return "task";
  }
  if (PREFERENCE_PATTERNS.some((p) => p.test(text))) {
    return "preference";
  }
  if (DECISION_PATTERNS.some((p) => p.test(text))) {
    return "decision";
  }
  if (ENTITY_PATTERNS.some((p) => p.test(text))) {
    return "entity";
  }
  if (FACT_PATTERNS.some((p) => p.test(text))) {
    return "fact";
  }
  return null;
}

/**
 * Extract facts and tasks from a list of messages.
 * Only processes user messages to avoid self-poisoning from model output.
 */
export function extractFromMessages(messages: unknown[]): ExtractedItem[] {
  const items: ExtractedItem[] = [];
  const seen = new Set<string>();

  for (const raw of messages) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const msg = raw as Record<string, unknown>;

    // Only process user messages
    if (msg.role !== "user") {
      continue;
    }

    const text = extractTextContent(msg as MessageLike);
    if (shouldSkip(text)) {
      continue;
    }

    // Split into sentences for finer-grained extraction
    const sentences = text
      .split(/[.!?\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 10);

    for (const sentence of sentences) {
      if (shouldSkip(sentence)) {
        continue;
      }
      const category = classifyText(sentence);
      if (category === null) {
        continue;
      }
      const normalized = sentence.toLowerCase().trim();
      if (seen.has(normalized)) {
        continue;
      }
      seen.add(normalized);
      items.push({ text: sentence, category });
    }
  }

  // Limit to avoid storing too much per session
  return items.slice(0, 10);
}

/**
 * Generate a simple extractive summary from messages.
 * Picks the most informative user messages and assistant conclusions.
 */
export function summarizeMessages(messages: unknown[]): { summary: string; topics: string[] } {
  const userTexts: string[] = [];
  const assistantTexts: string[] = [];

  for (const raw of messages) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const msg = raw as Record<string, unknown>;
    const text = extractTextContent(msg as MessageLike);
    if (!text || text.length < 5) {
      continue;
    }

    if (msg.role === "user") {
      userTexts.push(text);
    } else if (msg.role === "assistant") {
      assistantTexts.push(text);
    }
  }

  // Build summary from user questions/requests + first assistant response snippet
  const keyUserMessages = userTexts.slice(0, 5).map((t) => truncate(t, 200));
  const keyAssistantSnippet = assistantTexts.length > 0 ? truncate(assistantTexts[0], 200) : "";

  const summaryParts: string[] = [];
  if (keyUserMessages.length > 0) {
    summaryParts.push(`User discussed: ${keyUserMessages.join("; ")}`);
  }
  if (keyAssistantSnippet) {
    summaryParts.push(`Assistant responded with: ${keyAssistantSnippet}`);
  }

  const summary = summaryParts.join(". ") || "Brief session with no substantial content.";

  // Extract topic keywords from user messages
  const topics = extractTopics(userTexts.join(" "));

  return { summary, topics };
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return text.slice(0, maxLen - 3) + "...";
}

function extractTopics(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3);

  const freq = new Map<string, number>();
  for (const w of words) {
    freq.set(w, (freq.get(w) ?? 0) + 1);
  }

  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([word]) => word);
}
