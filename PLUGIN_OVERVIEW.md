Work your YouGile boards from the BB sidebar, next to the agent threads that do the work.

## What you get

- A **YouGile** page in the sidebar with every board you can access. Cards follow YouGile: a round status toggle you can tick right on the card, title, sticker chips such as priority, task number, assignees, deadline (red when overdue) and a subtask progress bar. Stickers you don't need can be hidden in the settings.
- **Move tasks** by dragging a card to another column, or pick the column in the task dialog. The card moves at once and goes back if YouGile rejects the change.
- **Task dialog**: subtasks with a progress bar — tick them off or open one to see its own description and comments, then go back to the parent. Also the full description with an editor, all comments with author and time, a box to post a comment (Ctrl+Enter) and a selector for each sticker on the board, priority first. Links in descriptions and comments open like other BB links.
- **New-comments badge** on the sidebar icon and on each card: comments from other people on your open tasks since you last opened the task in the plugin.
- **Instant boards**: the last loaded version of each board shows right away and refreshes in place.
- English or Russian interface: follows the system language, or pick one in the plugin settings.

## Requirements

- A YouGile account and a REST API v2 key. Create the key with `POST https://ru.yougile.com/api-v2/auth/keys`, then paste it in Settings → Installed plugins → YouGile. The key stays on the BB server.
- YouGile allows 50 API requests per minute per company. The background comment check makes at most one request per interval, 60 seconds by default, adjustable in the plugin settings. Opening a board costs about one request per column.

## Limits

- Up to 200 tasks per column are shown; the column count shows `+` when there are more.
- Cards move between columns, not within one: YouGile REST API v2 has no field for a task's position in a column.
- The badge counts comments that arrive after the plugin first sees a task. A comment you read in YouGile itself stays counted until you open the task in the plugin.
- Tasks cannot be created, renamed or reassigned from the plugin yet.
- The description is edited as plain text: saving keeps paragraphs, line breaks and links, and drops bold, lists and other formatting.
