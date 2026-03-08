/**
 * Mnemosyne Storage Layer
 *
 * JSON-file-backed storage for session summaries, extracted facts,
 * and tracked tasks. No external dependencies required.
 */

import fs from "node:fs";
import path from "node:path";

// ============================================================================
// Types
// ============================================================================

export type FactCategory = "preference" | "fact" | "decision" | "entity" | "task" | "other";

export type ExtractedFact = {
  id: string;
  text: string;
  category: FactCategory;
  source: string;
  createdAt: number;
  lastReferencedAt?: number;
  referenceCount: number;
};

export type SessionSummary = {
  sessionId: string;
  summary: string;
  topics: string[];
  createdAt: number;
  messageCount: number;
  durationMs?: number;
};

export type TrackedTask = {
  id: string;
  description: string;
  status: "open" | "done" | "stale";
  createdAt: number;
  updatedAt: number;
  deadline?: number;
  source: string;
};

export type MnemosyneStore = {
  facts: ExtractedFact[];
  summaries: SessionSummary[];
  tasks: TrackedTask[];
  version: number;
};

// ============================================================================
// Storage
// ============================================================================

const STORE_VERSION = 1;

function emptyStore(): MnemosyneStore {
  return { facts: [], summaries: [], tasks: [], version: STORE_VERSION };
}

export class MnemosyneStorage {
  private store: MnemosyneStore;
  private dirty = false;
  private readonly storePath: string;

  constructor(
    private readonly storagePath: string,
    private readonly maxSummaries: number,
  ) {
    this.storePath = path.join(storagePath, "store.json");
    this.store = this.load();
  }

  private load(): MnemosyneStore {
    try {
      if (!fs.existsSync(this.storePath)) {
        return emptyStore();
      }
      const data = fs.readFileSync(this.storePath, "utf-8");
      const parsed = JSON.parse(data) as MnemosyneStore;
      if (!parsed.facts || !parsed.summaries) {
        return emptyStore();
      }
      return parsed;
    } catch {
      return emptyStore();
    }
  }

  private save(): void {
    if (!this.dirty) {
      return;
    }
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(this.store, null, 2), "utf-8");
    this.dirty = false;
  }

  // -- Facts ------------------------------------------------------------------

  addFact(fact: Omit<ExtractedFact, "id" | "createdAt" | "referenceCount">): ExtractedFact {
    // Deduplicate by normalized text
    const normalized = fact.text.toLowerCase().trim();
    const existing = this.store.facts.find((f) => f.text.toLowerCase().trim() === normalized);
    if (existing) {
      existing.referenceCount++;
      existing.lastReferencedAt = Date.now();
      this.dirty = true;
      this.save();
      return existing;
    }

    const entry: ExtractedFact = {
      ...fact,
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      referenceCount: 1,
    };
    this.store.facts.push(entry);
    this.dirty = true;
    this.save();
    return entry;
  }

  searchFacts(query: string, limit = 10): ExtractedFact[] {
    const terms = tokenize(query);
    if (terms.length === 0) {
      return this.store.facts.slice(0, limit);
    }

    const scored = this.store.facts
      .map((fact) => ({
        fact,
        score: scoreTf(terms, fact.text) + (fact.category === "preference" ? 0.1 : 0),
      }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);

    return scored.slice(0, limit).map((r) => r.fact);
  }

  getFacts(): ExtractedFact[] {
    return [...this.store.facts];
  }

  removeFact(id: string): boolean {
    const idx = this.store.facts.findIndex((f) => f.id === id);
    if (idx === -1) {
      return false;
    }
    this.store.facts.splice(idx, 1);
    this.dirty = true;
    this.save();
    return true;
  }

  factCount(): number {
    return this.store.facts.length;
  }

  // -- Summaries ---------------------------------------------------------------

  addSummary(summary: Omit<SessionSummary, "createdAt">): SessionSummary {
    const entry: SessionSummary = { ...summary, createdAt: Date.now() };
    this.store.summaries.push(entry);

    // Prune old summaries
    if (this.store.summaries.length > this.maxSummaries) {
      this.store.summaries = this.store.summaries.slice(-this.maxSummaries);
    }

    this.dirty = true;
    this.save();
    return entry;
  }

  searchSummaries(query: string, limit = 5): SessionSummary[] {
    const terms = tokenize(query);
    if (terms.length === 0) {
      return this.store.summaries.slice(-limit).reverse();
    }

    const scored = this.store.summaries
      .map((s) => {
        const textScore = scoreTf(terms, s.summary);
        const topicScore = s.topics.some((t) =>
          terms.some((term) => t.toLowerCase().includes(term)),
        )
          ? 0.3
          : 0;
        return { summary: s, score: textScore + topicScore };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);

    return scored.slice(0, limit).map((r) => r.summary);
  }

  getRecentSummaries(limit = 5): SessionSummary[] {
    return this.store.summaries.slice(-limit).reverse();
  }

  summaryCount(): number {
    return this.store.summaries.length;
  }

  // -- Tasks -------------------------------------------------------------------

  addTask(task: Omit<TrackedTask, "id" | "createdAt" | "updatedAt">): TrackedTask {
    const entry: TrackedTask = {
      ...task,
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.store.tasks.push(entry);
    this.dirty = true;
    this.save();
    return entry;
  }

  getOpenTasks(): TrackedTask[] {
    return this.store.tasks.filter((t) => t.status === "open");
  }

  getOverdueTasks(): TrackedTask[] {
    const now = Date.now();
    return this.store.tasks.filter(
      (t) => t.status === "open" && t.deadline != null && t.deadline < now,
    );
  }

  completeTask(id: string): boolean {
    const task = this.store.tasks.find((t) => t.id === id);
    if (!task) {
      return false;
    }
    task.status = "done";
    task.updatedAt = Date.now();
    this.dirty = true;
    this.save();
    return true;
  }

  taskCount(): number {
    return this.store.tasks.length;
  }

  // -- Stats -------------------------------------------------------------------

  stats(): { facts: number; summaries: number; tasks: number; openTasks: number } {
    return {
      facts: this.store.facts.length,
      summaries: this.store.summaries.length,
      tasks: this.store.tasks.length,
      openTasks: this.getOpenTasks().length,
    };
  }
}

// ============================================================================
// Text Search Utilities
// ============================================================================

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "will",
  "would",
  "could",
  "should",
  "may",
  "might",
  "can",
  "shall",
  "to",
  "of",
  "in",
  "for",
  "on",
  "with",
  "at",
  "by",
  "from",
  "as",
  "into",
  "about",
  "that",
  "this",
  "it",
  "its",
  "i",
  "my",
  "me",
  "we",
  "our",
  "you",
  "your",
  "he",
  "she",
  "they",
  "them",
  "and",
  "or",
  "but",
  "not",
  "no",
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

export function scoreTf(queryTerms: string[], text: string): number {
  const docTokens = tokenize(text);
  if (docTokens.length === 0) {
    return 0;
  }
  let hits = 0;
  for (const term of queryTerms) {
    if (docTokens.some((dt) => dt.includes(term) || term.includes(dt))) {
      hits++;
    }
  }
  return hits / queryTerms.length;
}
