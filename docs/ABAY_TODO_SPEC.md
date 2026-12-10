# Abay To Do: Developer Specification v1.0 (summary of the owner's PDF, 2026-12-10)

Source: "Abay-ToDo-Developer-Spec.pdf" from the owner. This file keeps every requirement and F-ID so
work can be tracked in the repo; if anything here and the PDF disagree, the PDF wins.

**Goal:** full feature parity with Microsoft To Do, plus an importer for Microsoft To Do users. Every
feature in Section 4 is required for v1.0; nothing in Section 4 may be skipped or deferred. Microsoft
ecosystem features (Outlook, Planner, Teams, Cortana) get the Abay equivalent listed in 4.12.

**Owner decisions (2026-12-10):** built as a **standalone flavor inside this repo** (`todo`), **not** part
of the All-in-One bundle. Desktop first (Windows, Linux, Mac); mobile later in **React Native**.

## 1. Platforms
Windows 10/11, Linux (AppImage/.deb/.rpm), macOS 12+: Tauri 2, v1.0. Web app (app.abaytools.com/todo,
same React UI): v1.0. Android, iOS/iPadOS: React Native, v1.1. Wear OS / Apple Watch: v1.2.
Backend: abaytools-web (Laravel) for accounts, sync API, sharing, push, email. Sign-in: email +
password, Google, Microsoft, Apple.

## 2. Architecture
- Local-first: full local DB (SQLite desktop/mobile, IndexedDB web); everything works offline, syncs later.
- Sync: every record has id (UUID v7), updated_at, version, deleted_at (soft delete). Clients push a
  change log and pull changes since their cursor. Conflicts: last-writer-wins per field; never lose task
  text (title/notes conflict: keep both and flag).
- Realtime: shared lists via WebSockets (Laravel Reverb); fallback poll every 30 s.
- Reminders fire locally (scheduled OS notifications) so they work offline; server push
  (FCM/APNs/Web Push) for shared-list activity and assignments.
- Attachments in S3/R2 via the backend, max 25 MB each, downloaded on demand.
- Search: local full-text index (SQLite FTS5) on every client.

### 2.1 Data model
- User(id, email, name, avatar, locale, timezone, settings_json, plan)
- ListGroup(id, owner_id, name, position, collapsed)
- List(id, owner_id, group_id?, name, emoji?, theme_color, theme_image?, position, sort_by, sort_dir,
  group_by?, show_completed, is_default, is_shared, share_token?, share_restricted_to_domain?,
  created_at, updated_at, deleted_at)
- ListMember(list_id, user_id, role[owner|member], joined_at)
- Task(id, list_id, title, notes(rich text), importance(bool), status[open|completed], completed_at?,
  completed_by?, due_date?, reminder_at?, recurrence_rule?(RRULE), my_day_date?, my_day_position?,
  position, created_by, created_at, updated_at, assigned_to?, categories[],
  source[app|email|import|planner|link], source_ref?, linked_url?, deleted_at)
- Step(id, task_id, title, is_completed, position, completed_at?)
- Attachment(id, task_id, file_name, mime, size, storage_key, uploaded_by)
- Category(id, user_id, name, color)  (Outlook-style coloured categories)
- Suggestion cache (per user per day, not stored long-term)
- ActivityLog(id, list_id, task_id?, user_id, action, payload, created_at)

## 3. Design
Abay brand (Manrope, Abay Blue #0E4C92, Sun Gold #F2A93B, radius 10/16 px, light + dark). Layout like
Microsoft To Do: navigation pane (smart lists, then lists and groups) → task list → details pane (opens
on selection). Collapsible navigation, resizable panes, responsive down to phone width.

## 4. Features (all required for v1.0)
### 4.1 Accounts & sync
F-1.1 Create account / sign in: email + password, Google, Microsoft, Apple.
F-1.2 Several accounts signed in at once; switch from the profile menu.
F-1.3 Sync across devices; manual Sync button and "Last synced" status.
F-1.4 Full offline use; queued changes sync when online.
F-1.5 Sign out per account; delete account (data export first).
F-1.6 Profile: name, photo, email; manage-account link.

### 4.2 Lists
F-2.1 Unlimited lists ("+ New list"), default name "Untitled list".
F-2.2 Rename, duplicate, delete (confirmation if enabled).
F-2.3 Emoji at the start of a list name becomes its icon.
F-2.4 List theme: colours and background photos.
F-2.5 Drag to reorder lists; into/out of groups.
F-2.6 Default list "Tasks" (cannot be deleted) for tasks added without a list.
F-2.7 Print list (tasks, steps, due dates).
F-2.8 Email list (as text / opens the email client).
F-2.9 Pin list to Start/taskbar/home screen; open list in a new window (desktop).
F-2.10 Per-list Sort and Group remembered.
F-2.11 Hide/show completed tasks per list.
F-2.12 Right-click / long-press context menu with all list actions.

### 4.3 List groups
F-3.1 New group, rename, delete ("Ungroup lists" keeps the lists).
F-3.2 Add/remove lists by drag and drop or context menu.
F-3.3 Collapse/expand (state remembered).

### 4.4 Tasks
F-4.1 "Add a task" box (Enter adds, box keeps focus).
F-4.2 Setting: add new tasks on top or bottom.
F-4.3 Complete/uncomplete; completion sound (setting); completed go to a "Completed" section.
F-4.4 Star (importance); setting to move starred tasks to top.
F-4.5 Rename inline; edit in details pane.
F-4.6 Delete (confirmation if set); undo toast after delete/complete.
F-4.7 Move task to another list; "Create a copy".
F-4.8 Drag to reorder (manual sort), to other lists (nav pane), into My Day.
F-4.9 Multi-select (Ctrl/Shift-click) for bulk complete, move, delete, My Day, important.
F-4.10 Metadata: "Created X ago", "Completed on …", creator (shared lists).
F-4.11 Copy a link to a task; opening it selects the task.
F-4.12 #hashtags in title/notes are clickable and search for the tag.
F-4.13 Natural-language dates in the title ("Pay rent tomorrow 9am every month" sets due, reminder,
repeat), highlighted and undoable.
F-4.14 Grocery auto-grouping (Produce, Dairy, Bakery…) in shopping lists; can be turned off.

### 4.5 Steps
F-5.1 Unlimited steps ("+ Add step"). F-5.2 Complete steps; "2 of 5" on the task row.
F-5.3 Reorder, rename, delete steps. F-5.4 Promote a step to a task.

### 4.6 Due dates, reminders, repeat
F-6.1 Due: Today, Tomorrow, Next week, Pick a date; overdue red; due today highlighted.
F-6.2 Remind me: Later today, Tomorrow, Next week, Pick date & time; OS notification with Complete and
Snooze (5 min, 1 h, tomorrow, custom).
F-6.3 Repeat: Daily, Weekdays, Weekly, Monthly, Yearly, Custom (every N days/weeks/months/years, chosen
weekdays). Completing creates the next occurrence (steps reset, notes kept).
F-6.4 Remove due / reminder / repeat separately. F-6.5 Reminders on/off; reminder sound.
F-6.6 Time-zone aware (device time zone).

### 4.7 My Day
F-7.1 Add tasks from any list to My Day. F-7.2 Resets at local midnight; tasks stay in their lists.
F-7.3 Suggestions (lightbulb): Yesterday, Overdue, Upcoming, Earlier, Recently added; one-tap add.
F-7.4 Setting: show "due today" tasks in My Day. F-7.5 Header with date and greeting; custom background.
F-7.6 Remove from My Day without deleting. F-7.7 Manual order in My Day.

### 4.8 Smart lists
F-8.1 Important. F-8.2 Planned (Overdue, Today, Tomorrow, This week, Later; filter by each).
F-8.3 All (grouped by list). F-8.4 Completed. F-8.5 Assigned to me. F-8.6 Flagged email.
F-8.7 Show/hide each smart list; auto-hide empty smart lists.
F-8.8 Adding in Important/Planned/Assigned sets that property and saves to "Tasks".

### 4.9 Sort, group, view, search
F-9.1 Sort: Importance, Due date, Added to My Day, Alphabetically, Creation date; asc/desc; "Remove sort".
F-9.2 Group by: Lists, Categories, Due date, none.
F-9.3 Search titles, notes, steps, categories, hashtags; grouped by list; "show completed" toggle.
F-9.4 Filters in Planned/Assigned. F-9.5 Theme: Light, Dark, System.
F-9.6 Collapsible navigation; compact layout on small windows.

### 4.10 Notes & attachments
F-10.1 Rich-text notes (bold, italic, underline, lists, links; auto-link URLs).
F-10.2 File attachments (max 25 MB): open, download, remove; preview images/PDFs.
F-10.3 "Created from" source shown with a link back.

### 4.11 Categories
F-11.1 Coloured categories (Red, Orange, Yellow, Green, Blue, Purple + custom names).
F-11.2 Several per task; shown on the row; filter/group by category. F-11.3 Manage in Settings.

### 4.12 Integrations (Abay equivalents, required)
- Outlook Tasks sync → Microsoft To Do importer (4.14) + optional two-way sync via Microsoft Graph while it lasts.
- Flagged email → email-to-task address (tasks+<token>@abaytools.com) and Gmail/Outlook add-on; "Flagged email" list.
- Planner "Assigned to me" → assignments in Abay shared lists; optional read-only Planner import.
- Teams messages → browser extension "Save to Abay To Do".
- Cortana / voice → voice input in the add box; Siri Shortcuts, Google Assistant on mobile.
- Start/taskbar pinning, widgets → pinned lists (F-2.9), Windows widget; mobile widgets (v1.1).
- Share sheet → share target from any app (v1.1).
- Outlook calendar view → iCalendar feed of planned tasks.

### 4.13 Sharing & collaboration
F-13.1 Share by invitation link; recipient signs in and joins.
F-13.2 Limit access (stop new joins; optional own-domain only).
F-13.3 Members: see, remove, leave list, stop sharing (owner).
F-13.4 Assign tasks; "Assigned to me"; notification.
F-13.5 Live updates; "Added by …", "Completed by …". F-13.6 Shared icon in the nav pane.
F-13.7 Members add/edit/complete; only the owner renames/deletes the list or changes sharing.

### 4.14 Import & export
F-14.1 Import from Microsoft To Do: Graph OAuth (lists, groups, tasks, steps, notes, due/reminder/repeat,
importance, categories, My Day, completed); Microsoft's export file once published (pluggable parser).
F-14.2 Import from Todoist, TickTick, Google Tasks, Wunderlist backup, CSV.
F-14.3 Export everything: JSON, CSV, iCalendar.

### 4.15 Settings
Add new tasks on top · Move starred tasks to top · Completion sound · Confirm before deleting · Right-click
menus · Reminder notifications · "Due today" in My Day · Show/hide each smart list, auto-hide empty ·
Connected apps (email-to-task, Microsoft sync, calendar feed) · Theme, language, start of week, date/time
format · Notifications (sounds, shared-list activity) · Help & feedback, shortcuts, privacy, version, sign out.

### 4.16 Keyboard shortcuts
Ctrl+N new task · Ctrl+L new list · Ctrl+F search · Ctrl+D complete · Ctrl+T add to My Day · Ctrl+R sync ·
Ctrl+1 My Day · Ctrl+2 Important · Ctrl+3 Planned · Ctrl+4 All/Assigned · Delete · Ctrl+Shift+? list.

### 4.17 Accessibility & languages
Full keyboard navigation, screen-reader labels, high contrast, scalable text. English at launch,
strings in i18n/en.json.

## 5. Abay additions (v1.1+, only after Section 4 is complete)
Tags with filters, priorities P1–P4, calendar view, Kanban, Pomodoro, habit tracking, AI task breakdown.

## 6. Free vs Pro
All of Section 4 is free. Pro adds: attachments over 1 GB total, unlimited shared-list members (free: 25
per list), calendar feed, priority support, Section 5 features.

## 7. API (Laravel, /api/todo/v1)
REST + WebSocket, Sanctum tokens, all rate-limited: sync/push, sync/pull?cursor=, lists/{id}/share,
lists/join/{token}, lists/{id}/members, attachments (signed upload URLs), import/microsoft (OAuth
start/callback/status), import/file, export, calendar/{token}.ics, email-inbound, devices.

## 8. Phases
0 Repo/flavor, design tokens, CI → app opens on Windows/Linux/Mac.
1 Local DB, lists, groups, tasks, steps, notes offline → F-2/3/4/5 tests pass offline.
2 Dates, reminders, repeat, notifications → reminders fire offline on all desktops.
3 My Day, suggestions, smart lists, sort/group/search, settings, shortcuts → all tests pass.
4 Accounts, sync engine, web app → two devices stay in sync incl. offline edits.
5 Sharing, assignment, realtime, attachments, categories → shared list live across 3 users.
6 Import/export, Graph sync, email-to-task, calendar feed, NL dates, hashtags, grocery, print/email →
full Microsoft To Do account imports without loss.
7 Accessibility, polish, parity audit → every F-ID checked off.
8 Mobile apps, widgets, share sheet, watch (v1.1–1.2) → store releases.

## 9–10. Testing and rules
Unit tests for every F-ID; sync tests (two devices, conflicts, deletes, shared); import tests with real
Graph sample data; docs/PARITY.md lists every F-ID with status, release blocked until 100%.
Work phase by phase, commit per phase; never mark an F-ID done without a test; offline first (network only
for sharing, sync, import, email); layout and wording close to Microsoft To Do but never its icons,
images or trademarks; record decisions in docs/DECISIONS.md.
