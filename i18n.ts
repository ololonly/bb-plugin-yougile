// UI strings. bb has no plugin localization API, so the page follows the system language:
// Russian for ru-*, English otherwise. Settings and the store listing stay in English, like bb itself.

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
  none: "—",
  loadingTask: "Loading task…",
  description: "Description",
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
  none: "—",
  loadingTask: "Загрузка задачи…",
  description: "Описание",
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

export const locale = typeof navigator !== "undefined" ? navigator.language : "en";
export const t = locale.toLowerCase().startsWith("ru") ? ru : en;
