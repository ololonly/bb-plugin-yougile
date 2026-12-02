# bb-plugin-yougile

A [BB](https://getbb.app) plugin that puts your [YouGile](https://yougile.com) boards in the BB sidebar.

- Board view with columns and cards: a round status toggle, title, sticker chips (priority first), task number, assignees, deadline and a subtask progress bar.
- Drag cards between columns; tick tasks done from the card; change stickers such as priority.
- Task dialog with subtasks (progress, tick off, open any subtask with its own description and comments, then go back), the description you can edit, comments and a box to post a comment. Links are clickable.
- Badge with the number of new comments on your open tasks, on the sidebar icon and on each card.
- Boards open instantly from the last loaded version and refresh in place.
- English and Russian interface: follows the system language or the `language` setting.

## Install

```sh
bb plugin install git:https://github.com/ololonly/bb-plugin-yougile.git
```

Then add your YouGile API key in **Settings → Installed plugins → YouGile**, or:

```sh
bb plugin config yougile set apiKey <key>
```

Get a key from the YouGile REST API v2 (`POST https://ru.yougile.com/api-v2/auth/keys` with your login, password and company id). The key is stored as a secret on the BB server and is never sent to the page.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `apiKey` | — | YouGile REST API v2 key (secret). |
| `language` | `auto` | Interface language: `auto` (system language), `en` or `ru`. Column and sticker names come from YouGile as they are. |
| `hiddenStickers` | — | Comma-separated sticker names to hide on cards and in the task dialog. |
| `pollGapSeconds` | `60` | Interval between background requests of the new-comments check, minimum 10. YouGile allows 50 requests per minute per company, shared with every other client of that company. |

## How it works

- `server.ts` runs inside the BB server. It calls the YouGile API with the key and serves the page over RPC: boards, board contents, task details, task updates, comments, unread counts. A background service walks your open tasks one request at a time and counts comments from other people since you last opened each task.
- `app.tsx` is the sidebar page (`navPanel`) with the board, the task dialog and the badge (`experimental_useBadge`).
- `i18n.ts` holds the English and Russian UI strings.
- `html-to-text.ts` turns YouGile's HTML descriptions into plain text, so no foreign markup is rendered.

## Develop

```sh
npm install
npm test               # unit tests
npx tsc --noEmit -p .  # type check
bb plugin build
bb plugin install .    # first time; later: bb plugin reload yougile
```

## Releases

Versions follow [SemVer](https://semver.org) and are tagged `vX.Y.Z`; bb installs and updates the plugin from these tags.
Releases are automated with [release-please](https://github.com/googleapis/release-please) from [Conventional Commits](https://www.conventionalcommits.org):

- `fix: …` → patch release, `feat: …` → minor release, `feat!: …` or a `BREAKING CHANGE:` footer → breaking release (minor while the version is below 1.0).
- `docs:`, `chore:`, `refactor:`, `test:`, `ci:` don't trigger a release.
- After each push to `main` release-please opens or updates a release PR with the new version and `CHANGELOG.md`. Merging it creates the tag and the GitHub Release.

## Limits

- Up to 200 tasks per column.
- Cards move between columns, not within one: YouGile REST API v2 has no field for a task's position in a column.
- The unread badge counts comments that arrive after the plugin first sees a task; reading a task in YouGile itself does not clear it.
- No task creation or editing of title, assignees or deadline yet.
- The description is edited as plain text: saving keeps paragraphs, line breaks and links, and drops bold, lists and other formatting.

## License

[MIT](LICENSE)
