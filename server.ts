// bb-plugin-yougile — server side: talks to the YouGile REST API v2 and serves the board page over RPC.
// The API key never leaves the server. A background service counts new comments for the sidebar badge.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { htmlToText, textToHtml } from "./html-to-text";

const API = "https://ru.yougile.com/api-v2";
const PAGE = 1000; // YouGile's max page size
const TASKS_PER_COLUMN = 200; // shortcut: big archive columns are cut here; add paging in the UI if it matters
/** Thrown when the key is missing; the page shows a localized hint for it. */
export const NO_API_KEY = "YouGile API key is not set";

const boardSchema = z.object({
  id: z.string(),
  title: z.string(),
  projectTitle: z.string(),
});
const taskSchema = z.object({
  id: z.string(),
  key: z.string().nullable(),
  title: z.string(),
  completed: z.boolean(),
  assignees: z.array(z.string()),
  assigneeIds: z.array(z.string()),
  deadline: z.number().nullable(),
  deadlineWithTime: z.boolean(),
  /** stickerId → stateId, only stickers with states */
  stickers: z.record(z.string(), z.string()),
  subtaskIds: z.array(z.string()),
});
const columnSchema = z.object({
  id: z.string(),
  title: z.string(),
  tasks: z.array(taskSchema),
  more: z.boolean(),
});
const commentSchema = z.object({
  id: z.number(),
  author: z.string(),
  text: z.string(),
});
const stickerSchema = z.object({
  id: z.string(),
  name: z.string(),
  states: z.array(z.object({ id: z.string(), name: z.string(), color: z.string() })),
});
export type Sticker = z.infer<typeof stickerSchema>;
export type Comment = z.infer<typeof commentSchema>;
export type Board = z.infer<typeof boardSchema>;
export type Task = z.infer<typeof taskSchema>;
export type Column = z.infer<typeof columnSchema>;

export const rpcContract = defineRpcContract({
  boards_list: {
    input: z.null(),
    output: z.object({ boards: z.array(boardSchema) }),
  },
  board_get: {
    input: z.object({ boardId: z.string().uuid() }),
    output: z.object({
      columns: z.array(columnSchema),
      stickers: z.array(stickerSchema),
      /** subtasks of the board's tasks (any depth); they have no column */
      subtasks: z.array(taskSchema),
    }),
  },
  task_get: {
    input: z.object({ taskId: z.string().uuid() }),
    output: z.object({
      description: z.string(),
      comments: z.array(commentSchema),
      moreComments: z.boolean(),
    }),
  },
  task_update: {
    input: z.object({
      taskId: z.string().uuid(),
      columnId: z.string().uuid().optional(),
      completed: z.boolean().optional(),
      // full stickerId → stateId map; "-" detaches a sticker
      stickers: z.record(z.string().uuid(), z.string().regex(/^([0-9a-f]{12}|-)$/)).optional(),
      /** plain text from the editor; stored in YouGile as simple HTML */
      description: z.string().max(100_000).optional(),
      /** full list of assignee user ids */
      assigned: z.array(z.string().uuid()).max(100).optional(),
      /** null removes the deadline */
      deadline: z
        .object({ at: z.number().int().positive(), withTime: z.boolean() })
        .nullable()
        .optional(),
    }),
    output: z.object({ ok: z.literal(true) }),
  },
  comment_add: {
    input: z.object({ taskId: z.string().uuid(), text: z.string().trim().min(1).max(10_000) }),
    output: z.object({ ok: z.literal(true) }),
  },
  users_list: {
    input: z.null(),
    output: z.object({
      users: z.array(z.object({ id: z.string(), name: z.string() })),
      /** the user the API key belongs to, for "Assign to me" */
      meId: z.string(),
    }),
  },
  unread_get: {
    input: z.null(),
    output: z.object({ total: z.number(), byTask: z.record(z.string(), z.number()) }),
  },
});

/** Realtime channel: unread comment counts changed. */
export const UNREAD_CHANGED = "unread-changed";
// YouGile allows 50 requests/min per company, shared with MCP and the web app,
// so the background check makes at most one request per `pollGapSeconds`.
const MIN_GAP_SECONDS = 10;
const PRIORITY = /приоритет|priority/i;

type Paged<T> = { paging: { next: boolean }; content: T[] };
type Named = { id: string; title: string; deleted?: unknown };
type ApiTask = {
  id: string;
  title: string;
  idTaskProject?: string;
  completed?: boolean;
  archived?: boolean;
  deleted?: unknown;
  assigned?: string[];
  deadline?: {
    deadline?: number;
    withTime?: boolean;
    startDate?: number;
    blockedPoints?: string[];
    links?: string[];
  };
  stickers?: Record<string, string>;
  subtasks?: string[];
};
type ApiSticker = {
  id: string;
  name: string;
  deleted?: unknown;
  states?: { id: string; name: string; color: string; deleted?: unknown }[];
};

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    apiKey: {
      type: "string",
      label: "YouGile API key",
      description: "Key for YouGile REST API v2. Create one with POST /api-v2/auth/keys.",
      secret: true,
      default: "",
    },
    pollGapSeconds: {
      type: "number",
      label: "Background request interval, seconds",
      description: `The new-comments check makes at most one YouGile request per interval (minimum ${MIN_GAP_SECONDS}). YouGile allows 50 requests per minute per company.`,
      default: 60,
    },
    language: {
      type: "select",
      label: "Interface language",
      description: "Language of the board page. Column and sticker names come from YouGile as they are.",
      options: ["auto", "en", "ru"],
      experimental_optionLabels: { auto: "System language", en: "English", ru: "Русский" },
      default: "auto",
    },
    hiddenStickers: {
      type: "string",
      label: "Hidden stickers",
      description: "Comma-separated sticker names to hide on cards and in the task dialog, e.g. a sticker a bot uses for its own marks.",
      default: "",
    },
  });
  async function api<T>(path: string, method = "GET", body?: unknown, stop?: AbortSignal): Promise<T> {
    const { apiKey } = await settings.get(); // read per call so a new key works without reload
    if (!apiKey) throw new Error(NO_API_KEY);
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      // `stop` lets the background service end at once on plugin reload instead of waiting for YouGile.
      signal: stop ? AbortSignal.any([AbortSignal.timeout(15_000), stop]) : AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`YouGile returned ${res.status} for ${path.split("?")[0]}`);
    return (await res.json()) as T;
  }

  async function all<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    const sep = path.includes("?") ? "&" : "?";
    for (let offset = 0; ; offset += PAGE) {
      const page = await api<Paged<T>>(`${path}${sep}limit=${PAGE}&offset=${offset}`);
      out.push(...page.content);
      if (!page.paging.next) return out;
    }
  }

  // User names change rarely; cache for the plugin's lifetime, retry after a failure.
  let userNames: Promise<Map<string, string>> | null = null;
  function names() {
    userNames ??= all<{ id: string; realName?: string; email?: string }>("/users")
      .then((users) => new Map(users.map((u) => [u.id, u.realName || u.email || u.id])))
      .catch((err) => {
        userNames = null;
        throw err;
      });
    return userNames;
  }

  // Unread comments: per task, when it was last opened in the plugin and how many
  // comments from other people arrived since. Kept in memory, persisted in kv.
  const seen: Record<string, number> = (await bb.storage.kv.get("seen")) ?? {};
  const unread: Record<string, number> = (await bb.storage.kv.get("unread")) ?? {};
  async function saveUnread() {
    await bb.storage.kv.set("seen", seen);
    await bb.storage.kv.set("unread", unread);
    bb.realtime.publish(UNREAD_CHANGED, null);
  }
  const unreadTotal = () => Object.values(unread).reduce((sum, n) => sum + n, 0);

  // Waits the configured gap; read each time so a changed setting applies without reload.
  async function gap(signal: AbortSignal) {
    const seconds = Number((await settings.get()).pollGapSeconds) || 60;
    await sleep(Math.max(MIN_GAP_SECONDS, seconds) * 1000, signal);
  }

  let myId: string | null = null;
  async function getMyId(stop?: AbortSignal) {
    myId ??= (await api<{ id: string }>("/users/me", "GET", undefined, stop)).id;
    return myId;
  }
  async function pollUnread(signal: AbortSignal) {
    if (!(await settings.get()).apiKey) return;
    if (myId === null) await gap(signal);
    const me = await getMyId(signal);
    await gap(signal);
    if (signal.aborted) return;
    // shortcut: one page (1000 tasks) in a single request; enough for one person's tasks
    const list = await api<Paged<ApiTask>>(`/task-list?assignedTo=${me}&limit=${PAGE}`, "GET", undefined, signal);
    const mine = list.content.filter((t) => !t.completed && !t.archived && !t.deleted);
    const active = new Set(mine.map((t) => t.id));
    for (const id of Object.keys(unread)) if (!active.has(id)) delete unread[id];
    for (const id of Object.keys(seen)) if (!active.has(id)) delete seen[id];
    for (const task of mine) {
      if (seen[task.id] === undefined) seen[task.id] = Date.now(); // first sight: older comments don't count
    }
    await saveUnread();
    for (const task of mine) {
      await gap(signal);
      if (signal.aborted) return;
      const since = seen[task.id];
      if (since === undefined) continue;
      const page = await api<Paged<{ fromUserId: string; deleted?: unknown }>>(
        `/chats/${task.id}/messages?since=${since}&limit=100`,
        "GET",
        undefined,
        signal,
      );
      if (seen[task.id] !== since) continue; // opened while we were asking
      const count = page.content.filter((m) => !m.deleted && m.fromUserId !== me).length;
      if (unread[task.id] !== count) {
        unread[task.id] = count;
        await saveUnread(); // a full round can take many minutes; show each change at once
      }
    }
  }

  bb.background.service("unread-poll", {
    async start(signal) {
      while (!signal.aborted) {
        try {
          await pollUnread(signal);
        } catch (err) {
          if (signal.aborted) return;
          bb.log.warn(`unread poll failed: ${err instanceof Error ? err.message : String(err)}`);
          await gap(signal);
        }
      }
    },
  });

  bb.rpc.register(rpcContract, {
    unread_get: async () => ({ total: unreadTotal(), byTask: unread }),
    users_list: async () => {
      const [users, meId] = await Promise.all([names(), getMyId()]);
      return {
        meId,
        users: [...users]
          .map(([id, name]) => ({ id, name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    },
    boards_list: async () => {
      const [projects, boards] = await Promise.all([
        all<Named>("/projects"),
        all<Named & { projectId: string }>("/boards"),
      ]);
      const projectTitle = new Map(projects.filter((p) => !p.deleted).map((p) => [p.id, p.title]));
      return {
        boards: boards
          .filter((b) => !b.deleted && projectTitle.has(b.projectId))
          .map((b) => ({ id: b.id, title: b.title, projectTitle: projectTitle.get(b.projectId)! }))
          .sort((a, b) =>
            `${a.projectTitle} ${a.title}`.localeCompare(`${b.projectTitle} ${b.title}`),
          ),
      };
    },
    board_get: async ({ boardId }) => {
      const [columns, users, rawStickers] = await Promise.all([
        all<Named>(`/columns?boardId=${boardId}`),
        names(),
        all<ApiSticker>(`/string-stickers?boardId=${boardId}`),
      ]);
      const hidden = new Set(
        String((await settings.get()).hiddenStickers ?? "")
          .split(",")
          .map((name) => name.trim().toLowerCase())
          .filter(Boolean),
      );
      const stickers = rawStickers
        .filter((st) => !st.deleted && (st.states ?? []).length > 0)
        .filter((st) => !hidden.has(st.name.trim().toLowerCase()))
        .map((st) => ({
          id: st.id,
          name: st.name,
          states: (st.states ?? [])
            .filter((x) => !x.deleted)
            .map((x) => ({ id: x.id, name: x.name, color: x.color })),
        }))
        // priority first, the rest in YouGile's order
        .sort((a, b) => Number(PRIORITY.test(b.name)) - Number(PRIORITY.test(a.name)));
      const known = new Set(stickers.map((st) => st.id));
      const toTask = (t: ApiTask) => ({
        id: t.id,
        key: t.idTaskProject ?? null,
        title: t.title,
        completed: t.completed ?? false,
        assignees: (t.assigned ?? []).map((id) => users.get(id) ?? "?"),
        assigneeIds: t.assigned ?? [],
        deadline: t.deadline?.deadline ?? null,
        deadlineWithTime: t.deadline?.withTime ?? false,
        stickers: Object.fromEntries(Object.entries(t.stickers ?? {}).filter(([id]) => known.has(id))),
        subtaskIds: t.subtasks ?? [],
      });
      const boardColumns = await Promise.all(
          columns
            .filter((c) => !c.deleted)
            .map(async (c) => {
              const page = await api<Paged<ApiTask>>(
                `/task-list?columnId=${c.id}&limit=${TASKS_PER_COLUMN}`,
              );
              return {
                id: c.id,
                title: c.title,
                more: page.paging.next,
                tasks: page.content.filter((t) => !t.archived && !t.deleted).map(toTask),
              };
            }),
      );
      // Subtasks have no column, so they come from the company-wide list: one request per 1000
      // tasks, made only when the board has tasks with subtasks.
      const wanted = new Set(boardColumns.flatMap((c) => c.tasks.flatMap((t) => t.subtaskIds)));
      const subtasks: ReturnType<typeof toTask>[] = [];
      if (wanted.size > 0) {
        const byId = new Map((await all<ApiTask>("/task-list")).map((t) => [t.id, t]));
        const queue = [...wanted];
        const added = new Set<string>();
        while (queue.length > 0) {
          const id = queue.shift()!;
          const t = byId.get(id);
          if (!t || added.has(id) || t.deleted || t.archived) continue;
          added.add(id);
          subtasks.push(toTask(t));
          queue.push(...(t.subtasks ?? []));
        }
      }
      return { stickers, columns: boardColumns, subtasks };
    },
    task_get: async ({ taskId }) => {
      const [task, chat, users] = await Promise.all([
        api<{ description?: string }>(`/tasks/${taskId}`),
        // shortcut: first 1000 messages (oldest first); page further if a task ever has more
        api<Paged<{ id: number; fromUserId: string; text?: string; deleted?: unknown }>>(
          `/chats/${taskId}/messages?limit=${PAGE}`,
        ),
        names(),
      ]);
      if (taskId in seen || taskId in unread) {
        seen[taskId] = Date.now();
        unread[taskId] = 0;
        await saveUnread();
      }
      return {
        description: htmlToText(task.description ?? ""),
        moreComments: chat.paging.next,
        comments: chat.content
          .filter((m) => !m.deleted && m.text)
          .sort((a, b) => a.id - b.id)
          .map((m) => ({ id: m.id, author: users.get(m.fromUserId) ?? "?", text: m.text! })),
      };
    },
    task_update: async ({ taskId, columnId, completed, stickers, description, assigned, deadline }) => {
      if ([columnId, completed, stickers, description, assigned, deadline].every((v) => v === undefined)) {
        throw new Error("Nothing to update");
      }
      // The deadline sticker also holds start date, blocked points and linked tasks; keep them.
      let deadlineBody: unknown;
      if (deadline === null) deadlineBody = { deleted: true };
      else if (deadline !== undefined) {
        const current = (await api<ApiTask>(`/tasks/${taskId}`)).deadline ?? {};
        deadlineBody = {
          deadline: deadline.at,
          withTime: deadline.withTime,
          ...(current.startDate === undefined ? {} : { startDate: current.startDate }),
          blockedPoints: current.blockedPoints ?? [],
          links: current.links ?? [],
        };
      }
      await api(`/tasks/${taskId}`, "PUT", {
        columnId,
        completed,
        stickers,
        description: description === undefined ? undefined : textToHtml(description),
        assigned,
        deadline: deadlineBody,
      });
      return { ok: true as const };
    },
    comment_add: async ({ taskId, text }) => {
      await api(`/chats/${taskId}/messages`, "POST", { text, textHtml: "", label: "" });
      return { ok: true as const };
    },
  });
}

/** Sleep that wakes early on abort, so plugin reload doesn't hang. */
function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve(); // the abort event has already fired and won't come again
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
}
