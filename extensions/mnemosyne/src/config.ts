/**
 * Mnemosyne Configuration
 */

import fs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type MnemosyneConfig = {
  storagePath: string;
  maxSummaries: number;
  autoSummarize: boolean;
  autoContext: boolean;
};

const DEFAULT_MAX_SUMMARIES = 50;

function resolveDefaultStoragePath(): string {
  const home = homedir();
  const preferred = join(home, ".openclaw", "memory", "mnemosyne");
  try {
    if (fs.existsSync(preferred)) {
      return preferred;
    }
  } catch {
    // best-effort
  }
  return preferred;
}

function assertAllowedKeys(value: Record<string, unknown>, allowed: string[], label: string) {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new Error(`${label} has unknown keys: ${unknown.join(", ")}`);
  }
}

export const mnemosyneConfigSchema = {
  parse(value: unknown): MnemosyneConfig {
    const cfg = (
      value && typeof value === "object" && !Array.isArray(value) ? value : {}
    ) as Record<string, unknown>;

    assertAllowedKeys(
      cfg,
      ["storagePath", "maxSummaries", "autoSummarize", "autoContext"],
      "mnemosyne config",
    );

    const maxSummaries =
      typeof cfg.maxSummaries === "number" ? Math.floor(cfg.maxSummaries) : DEFAULT_MAX_SUMMARIES;
    if (maxSummaries < 5 || maxSummaries > 500) {
      throw new Error("maxSummaries must be between 5 and 500");
    }

    return {
      storagePath:
        typeof cfg.storagePath === "string" ? cfg.storagePath : resolveDefaultStoragePath(),
      maxSummaries,
      autoSummarize: cfg.autoSummarize !== false,
      autoContext: cfg.autoContext !== false,
    };
  },
  uiHints: {
    storagePath: {
      label: "Storage Path",
      placeholder: "~/.openclaw/memory/mnemosyne",
      help: "Directory for session summaries and extracted facts",
      advanced: true,
    },
    maxSummaries: {
      label: "Max Summaries",
      placeholder: String(DEFAULT_MAX_SUMMARIES),
      help: "Maximum number of session summaries to retain",
      advanced: true,
    },
    autoSummarize: {
      label: "Auto-Summarize",
      help: "Automatically summarize sessions on end",
    },
    autoContext: {
      label: "Auto-Context",
      help: "Inject relevant context at session start",
    },
  },
};
