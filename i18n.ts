// UI strings. bb has no plugin localization API: the page uses the plugin's "language" setting,
// and with "auto" follows the system language (Russian for ru-*, English otherwise).
// Settings and the store listing stay in English, like bb itself.
import { useSettings } from "@get-bb/plugin-sdk/app";

const en = {
  board: "Board",
  refresh: "Refresh",
  loadingBoards: "Loading boards…",
  loadingBoard: "Loading board…",
  noColumns: "This board has no columns.",
  refreshFailed: (error: string) => `Couldn't refresh the board: ${error}. Showing the last loaded version.`,
  saveFailed: (error: string) => `Couldn't save to YouGile: ${error}`,
  noApiKey: "Add your YouGile API key: Settings → Installed plugins → YouGile.",
  column: "Column",
  assignees: "Assignees",
  deadline: "Deadline",
  deadlineTime: "Deadline time",
  clearDeadline: "Remove deadline",
  assignToMe: "Assign to me",
  addAssignee: "+ Add",
  removeAssignee: (name: string) => `Remove ${name}`,
  none: "—",
  loadingTask: "Loading task…",
  description: "Description",
  edit: "Edit",
  editDescription: "Edit description",
  save: "Save",
  cancel: "Cancel",
  formattingNote: "Saved as plain text: paragraphs, line breaks and links. Bold, lists and other formatting are dropped.",
  comments: "Comments",
  subtasks: "Subtasks",
  subtaskProgress: (done: number, total: number) => `Subtasks done: ${done} of ${total}`,
  markDone: "Mark as done",
  markNotDone: "Mark as not done",
  back: (to: string) => `Back to ${to}`,
  openTask: (title: string) => `Open task: ${title}`,
  noComments: "No comments yet.",
  commentPlaceholder: "Comment… (Ctrl+Enter to send)",
  newComment: "New comment",
  send: "Send",
  unread: (n: number) => `New comments: ${n}`,
};

const ru: typeof en = {
  board: "Доска",
  refresh: "Обновить",
  loadingBoards: "Загрузка досок…",
  loadingBoard: "Загрузка доски…",
  noColumns: "На доске нет колонок.",
  refreshFailed: (error) => `Не удалось обновить доску: ${error}. Показана последняя загруженная версия.`,
  saveFailed: (error) => `Не удалось сохранить в YouGile: ${error}`,
  noApiKey: "Укажите ключ API YouGile: Settings → Installed plugins → YouGile.",
  column: "Колонка",
  assignees: "Исполнители",
  deadline: "Срок",
  deadlineTime: "Время срока",
  clearDeadline: "Убрать срок",
  assignToMe: "Взять себе",
  addAssignee: "+ Добавить",
  removeAssignee: (name) => `Убрать ${name}`,
  none: "—",
  loadingTask: "Загрузка задачи…",
  description: "Описание",
  edit: "Изменить",
  editDescription: "Изменить описание",
  save: "Сохранить",
  cancel: "Отмена",
  formattingNote: "Сохраняется как простой текст: абзацы, переносы строк и ссылки. Жирный, списки и другое форматирование не сохранятся.",
  comments: "Комментарии",
  subtasks: "Подзадачи",
  subtaskProgress: (done, total) => `Выполнено подзадач: ${done} из ${total}`,
  markDone: "Отметить выполненной",
  markNotDone: "Снять отметку о выполнении",
  back: (to) => `Назад к ${to}`,
  openTask: (title) => `Открыть задачу: ${title}`,
  noComments: "Пока нет.",
  commentPlaceholder: "Комментарий… (Ctrl+Enter — отправить)",
  newComment: "Новый комментарий",
  send: "Отправить",
  unread: (n) => `Новых комментариев: ${n}`,
};

const systemLocale = typeof navigator !== "undefined" ? navigator.language : "en";

// Live bindings: components read `t` and `locale` on every render, and useLanguage() at the top of
// the page re-assigns them before its children render, so a changed setting applies at once.
export let locale = systemLocale;
export let t = systemLocale.toLowerCase().startsWith("ru") ? ru : en;

export function useLanguage() {
  const choice = useSettings().values?.language ?? "auto";
  if (choice === "ru" || choice === "en") {
    t = choice === "ru" ? ru : en;
    locale = choice === "ru" ? "ru-RU" : "en-US";
  } else {
    locale = systemLocale;
    t = systemLocale.toLowerCase().startsWith("ru") ? ru : en;
  }
}
