/**
 * OpenClaw Mnemosyne Plugin
 *
 * Persistent session memory with automatic summarization, fact extraction,
 * and task tracking. Inspired by github.com/oneandrewwang/mnemosyne.
 *
 * - session_end: summarizes the conversation and extracts facts/tasks
 * - before_prompt_build: injects relevant context from prior sessions
 * - Tools: memory_search, memory_facts, memory_tasks
 * - CLI: mnemosyne stats/search/facts/tasks
 */

import { Type } from "@sinclair/typebox";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/mnemosyne";
import { mnemosyneConfigSchema } from "./src/config.js";
import { extractFromMessages, summarizeMessages } from "./src/extractor.js";
import { MnemosyneStorage } from "./src/storage.js";

const FACT_CATEGORIES = ["preference", "fact", "decision", "entity", "task", "other"] as const;

const mnemosynePlugin = {
  id: "mnemosyne",
  name: "Mnemosyne",
  description: "Session memory with auto-summarization, fact extraction, and task tracking",
  kind: "memory" as const,
  configSchema: mnemosyneConfigSchema,

  register(api: OpenClawPluginApi) {
    const cfg = mnemosyneConfigSchema.parse(api.pluginConfig);
    const resolvedPath = api.resolvePath(cfg.storagePath);
    const storage = new MnemosyneStorage(resolvedPath, cfg.maxSummaries);

    api.logger.info(`mnemosyne: registered (storage: ${resolvedPath})`);

    // ========================================================================
    // Tools
    // ========================================================================

    api.registerTool(
      {
        name: "memory_search",
        label: "Memory Search",
        description:
          "Search through session summaries and stored facts. Use when you need context about past conversations, user preferences, or prior decisions.",
        parameters: Type.Object({
          query: Type.String({ description: "Search query" }),
          limit: Type.Optional(Type.Number({ description: "Max results (default: 5)" })),
        }),
        execute(_toolCallId: string, params: Record<string, unknown>) {
          const query = params.query as string;
          const limit = (params.limit as number) ?? 5;

          const facts = storage.searchFacts(query, limit);
          const summaries = storage.searchSummaries(query, limit);

          if (facts.length === 0 && summaries.length === 0) {
            return {
              content: [{ type: "text" as const, text: "No relevant memories found." }],
              details: { factCount: 0, summaryCount: 0 },
            };
          }

          const lines: string[] = [];
          if (facts.length > 0) {
            lines.push("**Facts:**");
            for (const f of facts) {
              lines.push(`- [${f.category}] ${f.text}`);
            }
          }
          if (summaries.length > 0) {
            lines.push("**Past Sessions:**");
            for (const s of summaries) {
              const date = new Date(s.createdAt).toLocaleDateString();
              lines.push(`- (${date}) ${s.summary.slice(0, 150)}`);
            }
          }

          return {
            content: [{ type: "text" as const, text: lines.join("\n") }],
            details: { factCount: facts.length, summaryCount: summaries.length },
          };
        },
      },
      { name: "memory_search" },
    );

    api.registerTool(
      {
        name: "memory_facts",
        label: "Memory Facts",
        description: "List all stored facts, preferences, and decisions.",
        parameters: Type.Object({
          category: Type.Optional(
            Type.Unsafe<string>({
              type: "string",
              enum: [...FACT_CATEGORIES],
              description: "Filter by category",
            }),
          ),
        }),
        execute(_toolCallId: string, params: Record<string, unknown>) {
          const category = params.category as string | undefined;
          let facts = storage.getFacts();
          if (category) {
            facts = facts.filter((f) => f.category === category);
          }

          if (facts.length === 0) {
            return {
              content: [{ type: "text" as const, text: "No facts stored yet." }],
              details: { count: 0 },
            };
          }

          const lines = facts.map(
            (f) => `- [${f.category}] ${f.text} (referenced ${f.referenceCount}x)`,
          );

          return {
            content: [
              { type: "text" as const, text: `${facts.length} facts:\n\n${lines.join("\n")}` },
            ],
            details: {
              count: facts.length,
              facts: facts.map((f) => ({ id: f.id, text: f.text, category: f.category })),
            },
          };
        },
      },
      { name: "memory_facts" },
    );

    api.registerTool(
      {
        name: "memory_tasks",
        label: "Memory Tasks",
        description: "List tracked tasks and reminders. Shows overdue items first.",
        parameters: Type.Object({
          showAll: Type.Optional(
            Type.Boolean({ description: "Include completed tasks (default: false)" }),
          ),
        }),
        execute(_toolCallId: string, params: Record<string, unknown>) {
          const showAll = params.showAll as boolean;
          const overdue = storage.getOverdueTasks();
          const open = storage.getOpenTasks();

          const lines: string[] = [];
          if (overdue.length > 0) {
            lines.push("**Overdue:**");
            for (const t of overdue) {
              lines.push(`- [!] ${t.description}`);
            }
          }
          if (open.length > 0) {
            lines.push("**Open:**");
            for (const t of open) {
              if (!overdue.some((o) => o.id === t.id)) {
                lines.push(`- ${t.description}`);
              }
            }
          }

          if (lines.length === 0 && !showAll) {
            return {
              content: [{ type: "text" as const, text: "No open tasks." }],
              details: { count: 0 },
            };
          }

          return {
            content: [{ type: "text" as const, text: lines.join("\n") || "No tasks." }],
            details: { overdueCount: overdue.length, openCount: open.length },
          };
        },
      },
      { name: "memory_tasks" },
    );

    // ========================================================================
    // Lifecycle Hooks
    // ========================================================================

    // Auto-context: inject relevant facts and recent summaries before prompt build
    if (cfg.autoContext) {
      api.on("before_prompt_build", (event) => {
        if (!event.prompt || event.prompt.length < 5) {
          return;
        }

        const facts = storage.searchFacts(event.prompt, 5);
        const recentSummaries = storage.getRecentSummaries(3);
        const overdueTasks = storage.getOverdueTasks();

        const contextParts: string[] = [];

        if (facts.length > 0) {
          const factLines = facts.map((f, i) => `${i + 1}. [${f.category}] ${f.text}`);
          contextParts.push(`Known facts:\n${factLines.join("\n")}`);
        }

        if (recentSummaries.length > 0) {
          const summaryLines = recentSummaries.map((s) => {
            const date = new Date(s.createdAt).toLocaleDateString();
            return `- (${date}) ${s.summary.slice(0, 120)}`;
          });
          contextParts.push(`Recent sessions:\n${summaryLines.join("\n")}`);
        }

        if (overdueTasks.length > 0) {
          const taskLines = overdueTasks.map((t) => `- [overdue] ${t.description}`);
          contextParts.push(`Overdue tasks:\n${taskLines.join("\n")}`);
        }

        if (contextParts.length === 0) {
          return;
        }

        api.logger.info?.(
          `mnemosyne: injecting ${facts.length} facts, ${recentSummaries.length} summaries into context`,
        );

        return {
          prependContext: `<session-memory>\n${contextParts.join("\n\n")}\n</session-memory>`,
        };
      });
    }

    // Auto-summarize: process session on end
    if (cfg.autoSummarize) {
      api.on("session_end", (event, ctx) => {
        api.logger.info?.(
          `mnemosyne: session ended (${event.messageCount} messages, session: ${event.sessionId})`,
        );

        // We don't have message content in session_end, so this hook
        // is primarily for logging. The real extraction happens in agent_end.
      });

      api.on("agent_end", async (event) => {
        if (!event.success || !event.messages || event.messages.length === 0) {
          return;
        }

        try {
          // Summarize the conversation
          const { summary, topics } = summarizeMessages(event.messages);
          storage.addSummary({
            sessionId: crypto.randomUUID(),
            summary,
            topics,
            messageCount: event.messages.length,
            durationMs: event.durationMs,
          });

          // Extract facts and tasks
          const extracted = extractFromMessages(event.messages);
          let storedCount = 0;
          for (const item of extracted) {
            if (item.category === "task") {
              storage.addTask({
                description: item.text,
                status: "open",
                source: "auto-extract",
              });
            } else {
              storage.addFact({
                text: item.text,
                category: item.category,
                source: "auto-extract",
              });
            }
            storedCount++;
          }

          if (storedCount > 0) {
            api.logger.info(`mnemosyne: extracted ${storedCount} items from session`);
          }
        } catch (err) {
          api.logger.warn(`mnemosyne: extraction failed: ${String(err)}`);
        }
      });
    }

    // ========================================================================
    // CLI Commands
    // ========================================================================

    api.registerCli(
      ({ program }) => {
        const cmd = program.command("mnemosyne").description("Mnemosyne session memory commands");

        cmd
          .command("stats")
          .description("Show memory statistics")
          .action(() => {
            const s = storage.stats();
            console.log(`Facts: ${s.facts}`);
            console.log(`Summaries: ${s.summaries}`);
            console.log(`Tasks: ${s.tasks} (${s.openTasks} open)`);
          });

        cmd
          .command("search")
          .description("Search memories")
          .argument("<query>", "Search query")
          .option("--limit <n>", "Max results", "5")
          .action((query: string, opts: { limit: string }) => {
            const facts = storage.searchFacts(query, parseInt(opts.limit));
            const summaries = storage.searchSummaries(query, parseInt(opts.limit));

            if (facts.length > 0) {
              console.log("Facts:");
              for (const f of facts) {
                console.log(`  [${f.category}] ${f.text}`);
              }
            }
            if (summaries.length > 0) {
              console.log("Summaries:");
              for (const s of summaries) {
                const date = new Date(s.createdAt).toLocaleDateString();
                console.log(`  (${date}) ${s.summary.slice(0, 120)}`);
              }
            }
            if (facts.length === 0 && summaries.length === 0) {
              console.log("No results found.");
            }
          });

        cmd
          .command("facts")
          .description("List stored facts")
          .action(() => {
            const facts = storage.getFacts();
            if (facts.length === 0) {
              console.log("No facts stored.");
              return;
            }
            for (const f of facts) {
              console.log(`[${f.category}] ${f.text} (${f.referenceCount}x)`);
            }
          });

        cmd
          .command("tasks")
          .description("List tracked tasks")
          .action(() => {
            const tasks = storage.getOpenTasks();
            const overdue = storage.getOverdueTasks();

            if (tasks.length === 0) {
              console.log("No open tasks.");
              return;
            }
            for (const t of tasks) {
              const prefix = overdue.some((o) => o.id === t.id) ? "[overdue]" : "[open]";
              console.log(`${prefix} ${t.description}`);
            }
          });
      },
      { commands: ["mnemosyne"] },
    );

    // ========================================================================
    // Service
    // ========================================================================

    api.registerService({
      id: "mnemosyne",
      start: () => {
        const s = storage.stats();
        api.logger.info(
          `mnemosyne: started (${s.facts} facts, ${s.summaries} summaries, ${s.openTasks} open tasks)`,
        );
      },
      stop: () => {
        api.logger.info("mnemosyne: stopped");
      },
    });
  },
};

export default mnemosynePlugin;
