// bb-plugin-yougile — board page in the BB sidebar: columns, drag-and-drop between columns,
// status toggles, subtask progress, stickers (priority etc.), task dialog with description,
// subtasks and comments, unread-comments badge.
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { definePluginApp, UrlLink, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { Board, Column, Comment, rpcContract, Sticker, Task } from "./server";
import { htmlToText, textToHtml } from "./html-to-text";
import { locale, t, useLanguage } from "./i18n";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

const BOARD_KEY = "bb-yougile:board";
const BOARDS_CACHE = "bb-yougile:boards";
const boardCacheKey = (boardId: string) => `bb-yougile:board-cache:v3:${boardId}`;
const USERS_CACHE = "bb-yougile:users";
const DRAG_TYPE = "application/x-bb-yougile-task";
const UNREAD_CHANGED = "unread-changed"; // same channel as server.ts
const NO_API_KEY = "YouGile API key is not set"; // same text as server.ts

type BoardData = { columns: Column[]; stickers: Sticker[]; subtasks: Task[] };
type Rpc = ReturnType<typeof useRpc<typeof rpcContract>>;
type TaskUpdate = {
  taskId: string;
  columnId?: string;
  completed?: boolean;
  stickers?: Record<string, string>;
  assigned?: string[];
  deadline?: { at: number; withTime: boolean } | null;
};
type People = { users: { id: string; name: string }[]; meId: string };

// Last loaded data, so a board opens instantly and refreshes in place.
function readCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}
function writeCache(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: the board still works, it just won't open instantly
  }
}

function message(cause: unknown) {
  const text = cause instanceof Error ? cause.message : String(cause);
  return text.includes(NO_API_KEY) ? t.noApiKey : text;
}

/** Every task the page knows by id: board cards and their subtasks. */
function indexTasks(data: BoardData | null): Map<string, Task> {
  const map = new Map<string, Task>();
  for (const c of data?.columns ?? []) for (const task of c.tasks) map.set(task.id, task);
  for (const task of data?.subtasks ?? []) map.set(task.id, task);
  return map;
}

function subtaskProgress(task: Task, tasks: Map<string, Task>) {
  const subs = task.subtaskIds.map((id) => tasks.get(id)).filter((x): x is Task => x !== undefined);
  return { done: subs.filter((x) => x.completed).length, total: subs.length, subs };
}

function Status({ children, error }: { children: ReactNode; error?: boolean }) {
  return (
    <div
      role={error ? "alert" : "status"}
      className={cn(
        "rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm",
        error ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {children}
    </div>
  );
}

const URL_RE = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g;

/** Plain text with http(s) addresses turned into links that open like other bb links. */
function Linkified({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    parts.push(text.slice(last, match.index));
    parts.push(
      <UrlLink
        key={match.index}
        href={match[0]}
        target="_blank"
        className="text-primary underline underline-offset-2 hover:opacity-80"
      >
        {match[0]}
      </UrlLink>,
    );
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

/** Unread comment counts, refreshed when the server reports a change. */
function useUnread() {
  const rpc = useRpc<typeof rpcContract>();
  const [unread, setUnread] = useState<{ total: number; byTask: Record<string, number> }>({
    total: 0,
    byTask: {},
  });
  const refetch = useCallback(() => {
    rpc.call("unread_get").then(setUnread, () => undefined);
  }, [rpc]);
  useEffect(refetch, [refetch]);
  useRealtime(UNREAD_CHANGED, refetch);
  return unread;
}

function useUnreadBadge() {
  useLanguage();
  const { total } = useUnread();
  return total > 0 ? { count: total, tone: "warning" as const, label: t.unread(total) } : null;
}

function formatDeadline(ms: number, withTime: boolean) {
  return new Date(ms).toLocaleString(locale, {
    day: "numeric",
    month: "short",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

/** Round status toggle, as on YouGile cards: outlined circle, filled green with a check when done. */
function StatusToggle({
  completed,
  onChange,
  className,
}: {
  completed: boolean;
  onChange: (completed: boolean) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={completed}
      aria-label={completed ? t.markNotDone : t.markDone}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!completed);
      }}
      className={cn(
        "group/status relative z-10 flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full border-[1.5px] transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        completed
          ? "border-green-600 bg-green-600 text-white hover:border-green-700 hover:bg-green-700"
          : "border-muted-foreground/60 text-transparent hover:border-green-600 hover:text-green-600",
        className,
      )}
    >
      <svg viewBox="0 0 16 16" className="size-3" fill="none" aria-hidden>
        <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function ProgressBar({ done, total }: { done: number; total: number }) {
  const label = t.subtaskProgress(done, total);
  return (
    <div className="flex items-center gap-2" title={label}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-green-600 transition-[width] duration-300"
          style={{ width: `${total === 0 ? 0 : (done / total) * 100}%` }}
        />
      </div>
      <span className="text-xs tabular-nums text-muted-foreground">
        {done}/{total}
      </span>
    </div>
  );
}

function TaskMeta({ task }: { task: Task }) {
  const overdue = !task.completed && task.deadline !== null && task.deadline < Date.now();
  if (task.assignees.length === 0 && task.deadline === null && task.key === null) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {task.key ? <span className="font-mono">{task.key}</span> : null}
      {task.assignees.length > 0 ? (
        <span className="flex items-center gap-1">
          <Icon name="UserRound" className="size-3" />
          {task.assignees.join(", ")}
        </span>
      ) : null}
      {task.deadline !== null ? (
        <span className={cn("flex items-center gap-1", overdue && "text-destructive")}>
          <Icon name="Calendar" className="size-3" />
          {formatDeadline(task.deadline, task.deadlineWithTime)}
        </span>
      ) : null}
    </div>
  );
}

function StickerChips({ task, stickers }: { task: Task; stickers: Sticker[] }) {
  const chips = stickers.flatMap((st) => {
    const state = st.states.find((x) => x.id === task.stickers[st.id]);
    return state ? [{ st, state }] : [];
  });
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {chips.map(({ st, state }) => (
        <span
          key={st.id}
          title={`${st.name}: ${state.name}`}
          className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-border px-1.5 py-px text-xs"
        >
          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: state.color }} />
          {state.name}
        </span>
      ))}
    </div>
  );
}

function TaskCard({
  task,
  tasks,
  stickers,
  unread,
  onOpen,
  onComplete,
}: {
  task: Task;
  tasks: Map<string, Task>;
  stickers: Sticker[];
  unread: number;
  onOpen: () => void;
  onComplete: (completed: boolean) => void;
}) {
  const progress = subtaskProgress(task, tasks);
  return (
    <li
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, task.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      className="relative flex flex-col gap-2 rounded-md border border-border bg-card p-2.5 text-sm shadow-xs transition-colors hover:border-ring/50 has-[.card-open:focus-visible]:outline-2 has-[.card-open:focus-visible]:outline-ring active:cursor-grabbing"
    >
      <div className="flex items-start gap-2">
        <StatusToggle completed={task.completed} onChange={onComplete} className="mt-px" />
        {/* The title button covers the whole card (after:inset-0), so a click anywhere opens it. */}
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            "card-open min-w-0 flex-1 cursor-pointer break-words text-left outline-none after:absolute after:inset-0 after:content-['']",
            task.completed && "text-muted-foreground",
          )}
        >
          {task.title}
        </button>
        {unread > 0 ? (
          <span
            className="flex shrink-0 items-center gap-1 rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground"
            aria-label={t.unread(unread)}
          >
            <Icon name="SideChat" className="size-3" aria-hidden />
            {unread}
          </span>
        ) : null}
      </div>
      <StickerChips task={task} stickers={stickers} />
      <TaskMeta task={task} />
      {progress.total > 0 ? <ProgressBar done={progress.done} total={progress.total} /> : null}
    </li>
  );
}

function ColumnView({
  column,
  tasks,
  stickers,
  unread,
  onOpen,
  onComplete,
  onDropTask,
}: {
  column: Column;
  tasks: Map<string, Task>;
  stickers: Sticker[];
  unread: Record<string, number>;
  onOpen: (taskId: string) => void;
  onComplete: (taskId: string, completed: boolean) => void;
  onDropTask: (taskId: string) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <section
      aria-label={column.title}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        const taskId = event.dataTransfer.getData(DRAG_TYPE);
        if (taskId) onDropTask(taskId);
      }}
      className={cn(
        "flex w-72 shrink-0 flex-col rounded-lg bg-muted/40 p-2 outline-2 outline-transparent transition-colors",
        over && "bg-muted outline-ring/60",
      )}
    >
      <header className="mb-2 flex items-center justify-between px-1 text-sm font-medium">
        <span className="truncate">{column.title}</span>
        <span className="text-xs text-muted-foreground">
          {column.tasks.length}
          {column.more ? "+" : ""}
        </span>
      </header>
      <ul className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto">
        {column.tasks.map((task) => (
          <TaskCard
            key={task.id}
            task={task}
            tasks={tasks}
            stickers={stickers}
            unread={unread[task.id] ?? 0}
            onOpen={() => onOpen(task.id)}
            onComplete={(completed) => onComplete(task.id, completed)}
          />
        ))}
      </ul>
    </section>
  );
}

/** Grey placeholder bars shaped like the description and comments while the task loads. */
function TaskSkeleton() {
  const bar = "h-3 animate-pulse rounded bg-muted";
  return (
    <div role="status" aria-label={t.loadingTask} className="space-y-5">
      <div className="space-y-2">
        <div className={cn(bar, "h-2.5 w-24")} />
        <div className={cn(bar, "w-full")} />
        <div className={cn(bar, "w-11/12")} />
        <div className={cn(bar, "w-4/5")} />
        <div className={cn(bar, "w-2/3")} />
      </div>
      <div className="space-y-3">
        <div className={cn(bar, "h-2.5 w-28")} />
        {[0, 1].map((i) => (
          <div key={i} className="space-y-2 rounded-md bg-muted/50 p-2.5">
            <div className={cn(bar, "w-32")} />
            <div className={cn(bar, "w-full")} />
            <div className={cn(bar, "w-3/4")} />
          </div>
        ))}
      </div>
    </div>
  );
}

function DescriptionSection({
  text,
  onSave,
}: {
  text: string;
  /** resolves when YouGile accepted the new text, rejects with the error */
  onSave: (text: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null); // null = not editing
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (draft !== null) editorRef.current?.focus();
  }, [draft !== null]);

  const save = async () => {
    if (draft === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      setDraft(null);
    } catch (cause) {
      setError(t.saveFailed(message(cause)));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium uppercase text-muted-foreground">{t.description}</h3>
        {draft === null ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            aria-label={t.editDescription}
            onClick={() => setDraft(text)}
          >
            <Icon name="EditFile" className="size-3.5" />
            {t.edit}
          </Button>
        ) : null}
      </div>
      {draft === null ? (
        <p className="whitespace-pre-wrap break-words text-sm">{text ? <Linkified text={text} /> : t.none}</p>
      ) : (
        <div className="space-y-2">
          <textarea
            ref={editorRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) void save();
              if (event.key === "Escape") setDraft(null); // the dialog ignores Esc here, see onEscapeKeyDown
            }}
            aria-label={t.editDescription}
            data-description-editor=""
            rows={10}
            className={cn(TEXTAREA, "block min-h-40 w-full resize-y")}
          />
          <p className="text-xs text-muted-foreground">{t.formattingNote}</p>
          {error !== null ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => setDraft(null)}>
              {t.cancel}
            </Button>
            <Button size="sm" disabled={saving || draft === text} onClick={() => void save()}>
              {saving ? <Icon name="ArrowReloadHorizontal" className="size-3.5 animate-spin" /> : null}
              {t.save}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** One look for every text-like control: height, border, hover and focus match bb's Select. */
const FIELD =
  "h-8 rounded-md border border-input bg-transparent px-2.5 text-sm transition-colors hover:border-ring/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const TEXTAREA =
  "rounded-md border border-input bg-transparent px-3 py-2 text-sm transition-colors hover:border-ring/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

type PickerOption = { value: string; label: string; color?: string };

/** bb's Select with a colored dot for sticker states; `placeholder` shows while `value` is "". */
function Picker({
  value,
  options,
  onChange,
  label,
  placeholder,
  className,
}: {
  value: string;
  options: PickerOption[];
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className={cn("h-8 w-56 gap-2 px-2.5", className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            <span className="flex items-center gap-2">
              {o.color ? (
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: o.color }} />
              ) : null}
              {o.label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A label/value line of the task's properties grid. */
function PropertyRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-2">{children}</dd>
    </>
  );
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const toDateInput = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
const toTimeInput = (ms: number) => {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/** Date, optional time and a remove button; saves as soon as a complete value is picked. */
function DeadlineRow({
  task,
  onDeadline,
}: {
  task: Task;
  onDeadline: (taskId: string, deadline: { at: number; withTime: boolean } | null) => void;
}) {
  const date = task.deadline === null ? "" : toDateInput(task.deadline);
  const time = task.deadline !== null && task.deadlineWithTime ? toTimeInput(task.deadline) : "";
  const save = (nextDate: string, nextTime: string) => {
    // Local midnight for a date-only deadline; a half-typed year (e.g. 0002) is ignored.
    const at = new Date(`${nextDate}T${nextTime || "00:00"}`).getTime();
    if (!nextDate || Number.isNaN(at) || new Date(at).getFullYear() < 2000) return;
    onDeadline(task.id, { at, withTime: nextTime !== "" });
  };
  return (
    <>
      <input
        type="date"
        aria-label={t.deadline}
        className={cn(FIELD, "w-40")}
        value={date}
        onChange={(event) => save(event.target.value, time)}
      />
      {date !== "" ? (
        <>
          <input
            type="time"
            aria-label={t.deadlineTime}
            className={cn(FIELD, "w-28")}
            value={time}
            onChange={(event) => save(date, event.target.value)}
          />
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground"
            aria-label={t.clearDeadline}
            onClick={() => onDeadline(task.id, null)}
          >
            <Icon name="X" className="size-4" />
          </Button>
        </>
      ) : null}
    </>
  );
}

/**
 * One assignee per task: the picker shows only while nobody is assigned, and the current
 * assignee's chip takes its place. "Assign to me" replaces whoever is assigned.
 */
function AssigneesRow({
  task,
  people,
  onAssign,
}: {
  task: Task;
  people: People | null;
  onAssign: (taskId: string, ids: string[]) => void;
}) {
  const ids = task.assigneeIds;
  const nameOf = (id: string) =>
    people?.users.find((u) => u.id === id)?.name ?? task.assignees[ids.indexOf(id)] ?? "?";
  const others = people?.users.filter((u) => !ids.includes(u.id)) ?? [];
  return (
    <>
      {ids.map((id) => (
        <span
          key={id}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-muted/40 pl-2.5 pr-1 text-sm"
        >
          <Icon name="UserRound" className="size-3.5 text-muted-foreground" />
          {nameOf(id)}
          <button
            type="button"
            aria-label={t.removeAssignee(nameOf(id))}
            onClick={() => onAssign(task.id, ids.filter((x) => x !== id))}
            className="flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Icon name="X" className="size-3.5" />
          </button>
        </span>
      ))}
      {people !== null && !ids.includes(people.meId) ? (
        <Button variant="outline" size="sm" onClick={() => onAssign(task.id, [people.meId])}>
          {t.assignToMe}
        </Button>
      ) : null}
      {ids.length === 0 && others.length > 0 ? (
        <Picker
          value=""
          label={t.addAssignee}
          placeholder={t.addAssignee}
          className="w-44 border-dashed"
          options={others.map((u) => ({ value: u.id, label: u.name }))}
          onChange={(id) => onAssign(task.id, [id])}
        />
      ) : null}
    </>
  );
}

function TaskDialog({
  rpc,
  task,
  parent,
  tasks,
  columns,
  stickers,
  onClose,
  onBack,
  onOpen,
  onMove,
  onComplete,
  onSticker,
  people,
  onAssign,
  onDeadline,
}: {
  rpc: Rpc;
  task: Task;
  /** the task we came from, when this one was opened as a subtask */
  parent: Task | null;
  tasks: Map<string, Task>;
  columns: Column[];
  stickers: Sticker[];
  onClose: () => void;
  onBack: () => void;
  onOpen: (taskId: string) => void;
  onMove: (taskId: string, columnId: string) => void;
  onComplete: (taskId: string, completed: boolean) => void;
  onSticker: (taskId: string, stickerId: string, stateId: string) => void;
  people: People | null;
  onAssign: (taskId: string, ids: string[]) => void;
  onDeadline: (taskId: string, deadline: { at: number; withTime: boolean } | null) => void;
}) {
  const [details, setDetails] = useState<{
    description: string;
    comments: Comment[];
    moreComments: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const columnId = columns.find((c) => c.tasks.some((x) => x.id === task.id))?.id;
  const progress = subtaskProgress(task, tasks);

  useEffect(() => setDraft(""), [task.id]); // a draft belongs to the task it was typed in

  // Focus the dialog itself, not its first control (the status toggle): a stray Space must not
  // change the task. Also on moving to a subtask, whose button is gone from the page.
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => contentRef.current?.focus(), [task.id]);

  const load = useCallback(() => {
    setDetails(null);
    setError(null);
    rpc.call("task_get", { taskId: task.id }).then(setDetails, (cause) => setError(message(cause)));
  }, [rpc, task.id]);
  useEffect(load, [load]);

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim();
    if (text === "" || sending) return;
    setSending(true);
    try {
      await rpc.call("comment_add", { taskId: task.id, text });
      setDraft("");
      load();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setSending(false);
    }
  };


  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent
        ref={contentRef}
        tabIndex={-1}
        onEscapeKeyDown={(event) => {
          // Esc in the description editor cancels the edit instead of closing the task.
          if (document.activeElement?.hasAttribute("data-description-editor")) event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current?.focus();
        }}
        // Fixed height, so the dialog doesn't jump when the description and comments arrive.
        className="flex h-[85vh] max-h-[85vh] max-w-2xl flex-col gap-4 outline-none"
      >
        <DialogHeader className="space-y-2">
          {parent !== null ? (
            <button
              type="button"
              onClick={onBack}
              className="flex w-fit max-w-full cursor-pointer items-center gap-1 truncate text-xs text-muted-foreground hover:text-foreground"
            >
              <Icon name="ArrowLeft" className="size-3 shrink-0" />
              <span className="truncate">{t.back(parent.key ?? parent.title)}</span>
            </button>
          ) : null}
          <div className="flex items-start gap-2 pr-6">
            <StatusToggle
              completed={task.completed}
              onChange={(completed) => onComplete(task.id, completed)}
              className="mt-1"
            />
            <DialogTitle className={cn("break-words", task.completed && "text-muted-foreground")}>
              {task.title}
            </DialogTitle>
          </div>
          <DialogDescription asChild>
            <div>
              <TaskMeta task={task} />
            </div>
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] items-center gap-x-4 gap-y-2">
          {columnId !== undefined ? (
            <PropertyRow label={t.column}>
              <Picker
                value={columnId}
                label={t.column}
                options={columns.map((c) => ({ value: c.id, label: c.title }))}
                onChange={(id) => onMove(task.id, id)}
              />
            </PropertyRow>
          ) : null}
          {stickers.map((st) => (
            <PropertyRow key={st.id} label={st.name}>
              <Picker
                value={task.stickers[st.id] ?? "-"}
                label={st.name}
                options={[
                  { value: "-", label: t.none },
                  ...st.states.map((x) => ({ value: x.id, label: x.name, color: x.color })),
                ]}
                onChange={(stateId) => onSticker(task.id, st.id, stateId)}
              />
            </PropertyRow>
          ))}
          <PropertyRow label={t.deadline}>
            <DeadlineRow task={task} onDeadline={onDeadline} />
          </PropertyRow>
          <PropertyRow label={t.assignees}>
            <AssigneesRow task={task} people={people} onAssign={onAssign} />
          </PropertyRow>
        </dl>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          {progress.total > 0 ? (
            <section>
              <h3 className="mb-2 text-xs font-medium uppercase text-muted-foreground">{t.subtasks}</h3>
              <div className="mb-2">
                <ProgressBar done={progress.done} total={progress.total} />
              </div>
              <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
                {progress.subs.map((sub) => (
                  <li key={sub.id} className="relative flex items-center gap-2 px-2.5 py-2 text-sm hover:bg-muted/50">
                    <StatusToggle completed={sub.completed} onChange={(completed) => onComplete(sub.id, completed)} />
                    <button
                      type="button"
                      onClick={() => onOpen(sub.id)}
                      aria-label={t.openTask(sub.title)}
                      className={cn(
                        "min-w-0 flex-1 cursor-pointer break-words text-left after:absolute after:inset-0 after:content-['']",
                        sub.completed && "text-muted-foreground",
                      )}
                    >
                      {sub.title}
                    </button>
                    {sub.subtaskIds.length > 0 ? (
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {subtaskProgress(sub, tasks).done}/{subtaskProgress(sub, tasks).total}
                      </span>
                    ) : null}
                    {sub.key ? <span className="shrink-0 font-mono text-xs text-muted-foreground">{sub.key}</span> : null}
                    <Icon name="ArrowRight" className="size-3 shrink-0 text-muted-foreground" />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {error !== null ? <Status error>{error}</Status> : null}
          {details === null && error === null ? <TaskSkeleton /> : null}
          {details !== null ? (
            <>
              <DescriptionSection
                key={task.id}
                text={details.description}
                onSave={async (text) => {
                  await rpc.call("task_update", { taskId: task.id, description: text });
                  // what the page will read back after a reload
                  setDetails((d) => (d === null ? d : { ...d, description: htmlToText(textToHtml(text)) }));
                }}
              />
              <section>
                <h3 className="mb-2 text-xs font-medium uppercase text-muted-foreground">
                  {t.comments} ({details.comments.length}
                  {details.moreComments ? "+" : ""})
                </h3>
                {details.comments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t.noComments}</p>
                ) : (
                  <ul className="space-y-3">
                    {details.comments.map((c) => (
                      <li key={c.id} className="rounded-md bg-muted/50 p-2.5 text-sm">
                        <div className="mb-1 flex justify-between gap-2 text-xs text-muted-foreground">
                          <span>{c.author}</span>
                          <span>{new Date(c.id).toLocaleString(locale)}</span>
                        </div>
                        <p className="whitespace-pre-wrap break-words">
                          <Linkified text={c.text} />
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </div>

        <form onSubmit={send} className="flex items-stretch gap-2">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.currentTarget.form?.requestSubmit();
              }
            }}
            rows={2}
            placeholder={t.commentPlaceholder}
            aria-label={t.newComment}
            className={cn(TEXTAREA, "min-h-16 flex-1 resize-y")}
          />
          <Button type="submit" className="h-auto" disabled={sending || draft.trim() === ""}>
            <Icon name="Sent" className="size-4" />
            {t.send}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function BoardPage() {
  useLanguage();
  const rpc = useRpc<typeof rpcContract>();
  const { byTask: unread } = useUnread();
  const [people, setPeople] = useState<People | null>(() => readCache<People>(USERS_CACHE));
  useEffect(() => {
    rpc.call("users_list").then((fresh) => {
      setPeople(fresh);
      writeCache(USERS_CACHE, fresh);
    }, () => undefined); // the row then offers only removal; the board itself still works
  }, [rpc]);
  const [boards, setBoards] = useState<Board[] | null>(() => readCache<Board[]>(BOARDS_CACHE));
  const [boardId, setBoardId] = useState<string | null>(() => localStorage.getItem(BOARD_KEY));
  const [data, setData] = useState<BoardData | null>(() => {
    const id = localStorage.getItem(BOARD_KEY);
    return id === null ? null : readCache<BoardData>(boardCacheKey(id));
  });
  // Open task dialogs: the last id is shown; earlier ones are the way back from subtasks.
  const [openStack, setOpenStack] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const columns = data?.columns ?? null;
  const stickers = data?.stickers ?? [];
  const tasks = indexTasks(data);

  const selectBoard = (id: string | null) => {
    setBoardId(id);
    setOpenStack([]);
    setData(id === null ? null : readCache<BoardData>(boardCacheKey(id)));
    if (id !== null) localStorage.setItem(BOARD_KEY, id);
  };

  useEffect(() => {
    rpc.call("boards_list").then(
      ({ boards }) => {
        setBoards(boards);
        writeCache(BOARDS_CACHE, boards);
        const saved = localStorage.getItem(BOARD_KEY);
        const next = boards.some((b) => b.id === saved) ? saved : (boards[0]?.id ?? null);
        if (next !== saved) selectBoard(next);
      },
      (cause) => setLoadError(message(cause)),
    );
  }, [rpc]);

  const load = useCallback(() => {
    if (boardId === null) return;
    setLoading(true);
    rpc
      .call("board_get", { boardId })
      .then(
        (fresh) => {
          setData(fresh);
          writeCache(boardCacheKey(boardId), fresh);
          setLoadError(null);
        },
        (cause) => setLoadError(message(cause)),
      )
      .finally(() => setLoading(false));
  }, [rpc, boardId]);
  useEffect(load, [load]);

  // Optimistic: change the board at once, roll back to the previous state if YouGile refuses.
  const mutate = (change: (d: BoardData) => BoardData, request: TaskUpdate) => {
    if (data === null || boardId === null) return;
    const before = data;
    const after = change(data);
    setData(after);
    writeCache(boardCacheKey(boardId), after);
    setSaveError(null);
    rpc.call("task_update", request).catch((cause) => {
      setData(before);
      writeCache(boardCacheKey(boardId), before);
      setSaveError(t.saveFailed(message(cause)));
    });
  };

  /** Applies `patch` to the task wherever it lives: on the board or among subtasks. */
  const patchTask = (taskId: string, patch: Partial<Task>) => (d: BoardData): BoardData => ({
    ...d,
    columns: d.columns.map((c) => ({
      ...c,
      tasks: c.tasks.map((x) => (x.id === taskId ? { ...x, ...patch } : x)),
    })),
    subtasks: d.subtasks.map((x) => (x.id === taskId ? { ...x, ...patch } : x)),
  });

  const moveTask = (taskId: string, columnId: string) =>
    mutate((d) => {
      const task = d.columns.flatMap((c) => c.tasks).find((x) => x.id === taskId);
      if (!task || d.columns.find((c) => c.id === columnId)?.tasks.some((x) => x.id === taskId)) return d;
      return {
        ...d,
        columns: d.columns.map((c) => ({
          ...c,
          tasks: c.id === columnId ? [task, ...c.tasks] : c.tasks.filter((x) => x.id !== taskId),
        })),
      };
    }, { taskId, columnId });

  const completeTask = (taskId: string, completed: boolean) =>
    mutate(patchTask(taskId, { completed }), { taskId, completed });

  const assignTask = (taskId: string, ids: string[]) => {
    const name = (id: string) => people?.users.find((u) => u.id === id)?.name ?? "?";
    mutate(patchTask(taskId, { assigneeIds: ids, assignees: ids.map(name) }), { taskId, assigned: ids });
  };

  const setDeadline = (taskId: string, deadline: { at: number; withTime: boolean } | null) =>
    mutate(
      patchTask(taskId, { deadline: deadline?.at ?? null, deadlineWithTime: deadline?.withTime ?? false }),
      { taskId, deadline },
    );

  const setSticker = (taskId: string, stickerId: string, stateId: string) => {
    const task = tasks.get(taskId);
    if (!task) return;
    const next = { ...task.stickers };
    if (stateId === "-") delete next[stickerId];
    else next[stickerId] = stateId;
    mutate(patchTask(taskId, { stickers: next }), { taskId, stickers: { ...next, [stickerId]: stateId } });
  };

  const openTask = tasks.get(openStack.at(-1) ?? "") ?? null;
  const parentTask = openStack.length > 1 ? (tasks.get(openStack.at(-2)!) ?? null) : null;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 pb-3 pt-3 md:px-5 md:pt-4">
        <Select value={boardId ?? ""} onValueChange={selectBoard} disabled={boards === null}>
          <SelectTrigger aria-label={t.board} className="h-8 min-w-0 max-w-md flex-1 gap-2 px-2.5">
            <SelectValue placeholder={t.loadingBoards}>
              {(() => {
                const b = boards?.find((x) => x.id === boardId);
                return b ? `${b.projectTitle} / ${b.title}` : t.loadingBoards;
              })()}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {[...new Set(boards?.map((b) => b.projectTitle))].map((project) => (
              <SelectGroup key={project}>
                <SelectLabel>{project}</SelectLabel>
                {boards!
                  .filter((b) => b.projectTitle === project)
                  .map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.title}
                    </SelectItem>
                  ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={t.refresh}
          disabled={boardId === null || loading}
          onClick={load}
        >
          <Icon name="ArrowReloadHorizontal" className={cn("size-4", loading && "animate-spin")} />
        </Button>
      </div>
      <div className="min-h-0 flex-1 px-4 pb-4 md:px-5">
        {columns !== null && (saveError !== null || loadError !== null) ? (
          <p role="alert" className="mb-2 text-sm text-destructive">
            {saveError ?? t.refreshFailed(loadError!)}
          </p>
        ) : null}
        {loadError !== null && columns === null ? (
          <Status error>{loadError}</Status>
        ) : columns === null ? (
          <Status>{t.loadingBoard}</Status>
        ) : columns.length === 0 ? (
          <Status>{t.noColumns}</Status>
        ) : (
          <div className={cn("flex h-full gap-3 overflow-x-auto pb-2 transition-opacity", loading && "opacity-60")}>
            {columns.map((column) => (
              <ColumnView
                key={column.id}
                column={column}
                tasks={tasks}
                stickers={stickers}
                unread={unread}
                onOpen={(taskId) => setOpenStack([taskId])}
                onComplete={completeTask}
                onDropTask={(taskId) => moveTask(taskId, column.id)}
              />
            ))}
          </div>
        )}
      </div>
      {openTask !== null && columns !== null ? (
        <TaskDialog
          rpc={rpc}
          task={openTask}
          parent={parentTask}
          tasks={tasks}
          columns={columns}
          stickers={stickers}
          onClose={() => setOpenStack([])}
          onBack={() => setOpenStack((s) => s.slice(0, -1))}
          onOpen={(taskId) => setOpenStack((s) => [...s, taskId])}
          onMove={moveTask}
          onComplete={completeTask}
          onSticker={setSticker}
          people={people}
          onAssign={assignTask}
          onDeadline={setDeadline}
        />
      ) : null}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "board",
    title: "YouGile",
    icon: "yougile/yougile",
    path: "board",
    component: BoardPage,
    experimental_useBadge: useUnreadBadge,
  });
});
