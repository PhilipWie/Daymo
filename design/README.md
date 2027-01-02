# Daymo design reference

This folder is the visual specification for Daymo. The HTML pages show the target look. They are not app code.

## Files

| File | Content |
|---|---|
| `tokens.css` | Colours for light and dark, fonts, shadows, calendar scale |
| `components.css` | Every component as a plain CSS class |
| `today.html` | Today: day ribbon, tasks due, focus timer. Replaced, see the rules for Today |
| `tasks.html` | Tasks: quick add, groups, day panel |
| `calendar.html` | Calendar: day, week and month views |
| `focus.html` | Focus: large timer, sessions, lengths. Replaced, see the rules for Focus |
| `trash.html`, `history.html`, `settings.html` | Supporting pages |
| `mobile.html` | Phone shell with all four main views |
| `screenshots/` | How each page should look |
| `demo.js` | Makes the reference pages clickable. Do not port. |

Add `?theme=dark` to any page to see dark mode.

## Priorities when sources disagree

1. `CLAUDE.md` decides architecture and workflow, and `docs/spec.md` the requirements.
2. The HTML and CSS decide structure, spacing and colour.
3. The screenshots show the intended result.

Values that miss WCAG 2.2 AA are corrected in the app, such as the focus ring and the borders of fields.

## How to port it

- Copy the tokens into the app's global CSS and map them to Tailwind theme values. Components use token names, never raw colours. Exceptions are the values that stay fixed in both themes, such as white text on the accent.
- Turn each group of classes into one React component. Suggested: `AppShell`, `QuickAdd`, `TaskRow`, `TaskGroup`, `DayTimeline`, `CalendarWeek`, `CalendarDay`, `CalendarMonth`, `EventBlock`, `UnplannedTray`, `FocusTimer`, `PhoneShell`, `TabBar`.
- Load Bricolage Grotesque and Instrument Sans with `next/font` so they are served by the app. The Google Fonts link in these pages is only for the reference.
- The app allows no `style` attributes, unlike these pages. Fixed values become classes, and computed ones, such as the position of a block, are set with `element.style.setProperty()`.
- All text goes through the message files, in German and English. The German text here is the default copy.
- Names, tasks, times and counts are invented sample data. Use the real services instead.
- Keep existing behaviour and tests. This is a change to the interface, not to the service layer or the data model.

## Rules

**Layout**
- Quick add is reachable from every screen, also from those that are drawn without it.
- From 768 px up, a narrow dark bar holds the logo, which leads to Today, then Today, Tasks, Calendar and Focus, each an icon above its name, and “More” at the bottom. “More” opens a small menu with the settings, the trash and the history. This replaces the sidebar of the reference pages.
- The inbox, the projects, the tags and search are in a sheet, which the title of a task page opens. It has all tasks, search, the inbox, projects, tags and the settings, and from 768 px up it stands beside the bar. There is no other menu inside a page. Trash and history lead back to the settings.
- Every page is white with a plain header, which has a button for quick add. A card on it has a thin border. Dark mode keeps its background.
- Below 768 px, `PhoneShell` replaces the bar with a tab bar. There is no menu button and no round add button. Every page has its own button to add. Through the settings in the sheet of the title, trash and history stay reachable. Today has a button to the settings. The reference pages do not show this yet.
- Wide content such as the week view scrolls inside its own card, never the whole page.

**Colour**
- There is one accent at a time: green by default, or another set that the user chooses in the settings. It marks primary actions, the active page, today and the running focus session.
- Orange, blue and the other project colours carry meaning only: they identify a project, on checkboxes, labels and calendar blocks.
- Each project colour has three values: solid for checkboxes, ink for text, soft for block backgrounds. New project colours need all three in both themes.
- Never rely on colour alone. The project name or the title is always visible as text.

**Type**
- Bricolage Grotesque for page titles, section titles, dates and the timer. Instrument Sans for everything else.
- Sentence case. Minimum 13 px, and 16 px for task titles. The one exception: the entries of the month below 768 px are 12 px (0.75rem) semibold, as a column is only about 50 px wide.
- Timers and times use tabular figures.

**Controls**
- Touch targets are at least 44 px. The tag chips of the sheet are 32 px high and need extra hit area.
- Keep a visible focus ring in the shape of `components.css`, in a colour with a contrast of at least 3:1.
- Icon-only buttons need an accessible name.
- Values are chosen from the list of `src/components/ui/select.tsx`, never from a native `select`.

## Behaviour by screen

**Tasks** (`M-TASK-*`)
- Quick add shows what it recognised while the user types. The recognised row is hidden when the field is empty.
- Groups: today including overdue, upcoming, no date. Empty groups are hidden.
- The play button of a row, in the inbox and the projects, starts a focus session for that task. The task in focus has a highlighted row.
- All widths have one list of all tasks, without cards and with one line for each task, as on Today: check box, title, and the time of today or else the date, overdue in the danger colour. Filters are above it. There is no quick add field; the button in the header and the key open the dialog. The inbox and the projects keep their rows in a card, as tasks are moved there by hand. This replaces `tasks.html`.
- From 1024 px, all tasks, the inbox and the projects have the chosen task in a panel beside the list, about 45 % of the width, on a soft panel that stays in view and scrolls by itself. Its row is highlighted and outlined. The panel has the form of the dialog, with the actions (complete, focus, tomorrow, trash) in view below the subtasks, and a save button that stays in view and is quiet while nothing changed. Without a chosen task it says what it is for. Escape and its X close it.
- Input in the panel is never dropped unasked: another task or closing asks first. If the page is left or the window narrows, what is not saved goes on in the dialog. Narrower windows, new tasks, subtasks and other pages use the dialog.
- The day panel shows the tasks of the day. A task can be dragged into a free slot.

**Today** (`M-TODAY-*`)
- All widths have one list of one line each: overdue tasks, then what has no time, then by time. Above it are a quick add field and one line for a running session. Done tasks are folded below, and the focus time is the last line. The date is below the title. There are no cards. This replaces the reference page.
- From 768 px up, the day is also shown as a vertical schedule, the time grid of the calendar for one day, in place of the ribbon. It is on a soft panel without a card, has a button for a new entry and a marker for now, and opens, creates, moves and zooms as in the calendar. Due tasks with a time stand on its axis, those without are not above it. From 1024 px it stands beside the list with about 45 % of the width and stays in view on a high window; below that it follows the list, 28 rem high.
- Below 768 px there is no schedule. Beside the date is a button to the settings.
- With a key and a model for the assistant, the page is a chat, with quick add as a button in the header instead of its field. Without them it is as above, and says nothing about the assistant.
  - The input "Frag Daymo" stays at the bottom. It grows with its text, Enter sends and Shift+Enter starts a new line. One button sends or stops; beside it a small one clears the chat. An empty chat has a few example questions, which fill the input.
  - The user's messages are on a soft accent surface at the right, the answers are plain text, never HTML, links or pictures. New text is followed only while the user is at the end.
  - Cards come from what the tools returned, in their order, on a soft surface: entries with check boxes that open their form; a change with what was done, its time from start to end, and "Rückgängig", which takes back all of it, the last step first; the focus timer, which can be paused but not undone. Earlier cards follow later changes, also for one date of a series.
  - From 1024 px the schedule stays beside the chat. Below that there is none: today's entries are above the empty chat.
  - One calm line says what the schedule does not show: how many tasks are overdue, which opens them, the running session with a button to end it, and the focus time. It is above the schedule, and below 1024 px at the top of a chat. Without anything to say there is none.
  - The chat is only in the memory of the page. It is kept while going through the app and gone after a reload, at the login, with its button and with another key. Leaving Today stops an answer.
  - A failure is said under the answer, with "Erneut versuchen" where sending again can work. If a tool that writes had started, it does not send the question again but "Weiter", which asks to check what is done first.
- "Auf morgen" moves the due date by one day and can be undone. It is in the dialog of a task that is opened from Today, as is the start of a focus session.

**Calendar** (`M-CAL-*`)
- From 768 px up the header is one line: the name of the month (with the year if it is another one) opens the same menu as on phones, with links for before and after beside it, and at the end the button "n nicht eingeplant" and a plus for a new entry. The menu has day, week and month, today, larger, smaller and original size (not in the month) and quick add. There is no second plus for quick add. This replaces `calendar.html`.
- From 768 px up the grid has no card, border or shadow, is white like the page and fills the window down to its lower edge, as does the month, whose weeks share the height. The days are one line above the grid, short weekday and number side by side, today on a soft accent surface. A very low window keeps a small height for the grid and scrolls.
- Below 768 px the header has the name of the month, which opens a menu, and a button for a new entry. The menu has 1 day, 3 days and month, a step back and forth, today, the tasks that are not planned (in a sheet) and quick add.
- Below it a strip of the week, with the days on screen as one band and a line below today. Day and three days have no card, no zoom buttons and no check box in the narrow columns, and a swipe to the side goes on. The reference pages do not show this yet.
- From 768 px up, a swipe to the side with two fingers on a touch pad over the grid or the month goes one step on or back, one for each swipe. Where the grid scrolls sideways, it does that first.
- A step in the calendar changes the days at once. Days that are still being read show their frame without entries or a text that says there are none, with "Loading …" below the header. If reading fails, a box in the danger colour says so, with a button to try again.
- Below 768 px the month has no strip and no card. It fills the screen above the tab bar with weeks of equal height, each below a thin line, and scrolls on a very low screen. A day is one link to that day; its name says how many entries it has. Today’s number is filled with the accent, the days of other months are quieter. The entries are small blocks in the colour of their project, without icons, completed ones struck through. As many lines as fit are shared out among them, and the last line says how many are left out. Words are hyphenated or end with “…”, never cut within a letter. A swipe goes to the next or previous month. Nothing is dragged here. The reference pages do not show this yet.
- Every form of an entry, new or existing, in the dialog, in the panel and in the calendar, has one order: title, project, new or present subtasks, then "Mehr", closed at first. It has day, whole day (then also the last day), time and length first, then notes, repetition, priority and tags, and in the dialog also complete, focus and tomorrow. For a date of a series it asks whether only this date or all dates are meant, and deleting asks the same; "only this" has no repetition and cannot lose its day, and the subtasks, which are the same for all dates, can only be ticked, and only for the date that the lists show. Saving another day, last day or repetition for all dates makes the series count from the day of the form, and says so. While closed, a muted line of up to two rows beside the button names what is set there, and an error inside opens it. A subtask has no project and no subtasks.
- Dragging over free time marks it with the dashed outline and its times, which stays behind the form.
- All entries are tasks and look the same: a check box, a title and the time, in the colour of the project, those without one in the accent. Done ones are crossed out and muted. Missed dates of a series are muted, with a dashed outline in place of the colour, and can still be ticked. The box is its own control beside the button that opens the entry, at least 24 px with a mouse and 44 px for a finger where there is room. It is left out in the month on phones, in the narrow columns of three days on phones and on entries of a quarter of an hour or less; their form completes them.
- A task with a time stands on the axis as a block, as 30 minutes if it has no length, one without a time and one over whole days in the row above. A click opens its dialog where the user is. Dragging a date of a series moves only that date.
- Block position is `(start hour - first hour) * var(--hour)`, height is `duration in hours * var(--hour)`.
- A pinch or Ctrl with the wheel moves the hours freely and then settles on a step; a button or key slides to the next one, not with reduced motion. With a mouse, the wheel over the grid never scrolls the page.
- The hours can be zoomed, so a block follows the height that it is drawn with, not its length: up to 52 px it shows the title on one line, and under 46 px it hides the time and keeps it in the accessible name.
- The reference shows 8:00 to 21:00. The app must also make earlier and later times reachable. Scroll to the current time on load.
- Overlapping blocks are not drawn here. Place them side by side in equal widths.
- "Noch nicht eingeplant" lists open tasks without a time. Drag them into the calendar, with a keyboard and touch alternative. From 768 px up the button in the header shows and hides the list as a column beside the grid, closed at first, with its own scrolling and a button to close it. Phones have it in a sheet.
- From 768 px up, month cells show up to three entries, fewer in a lower window. If there are more than fit, the last line is a "weitere" link to the day.

**Focus** (`M-FOCUS-*`)
- The page is an analysis of the focus time with the timer as one line at its top, without cards or an accent panel. This replaces `focus.html`.
- The line has the kind above the length in large digits, a button that opens a dialog with kind, length, task, the rounds and a link to the lengths in the settings, the chosen or proposed task in small text, and “Start”. A running or paused session stands in the same place: time left, task, pause or resume, finish, cancel and full window.
- The remaining time comes from the server timestamps, never from the counter in `demo.js`.
- The running timer has a full screen view: the accent colour over the whole window, with the task, a very large time, the rounds and the same actions.
- Below is a title with a menu for this week, last week, this month and last month, kept in the address, then the focus time and how it differs from the period before, up to the same point if the period is not over.
- “Pro Tag” is a bar for each day with its time. A month labels only some days and the value of the highest one. “Nach Projekt” is a bar in the colour of each project, with the number of sessions, their average and how many ended early. From 768 px up the two stand side by side.
- “Uhrzeiten” is a grid of weekdays and hours, at least from 8 to 20, in an empty shade and three of the accent, with a legend and the two hours with the most.
- “Alle Sitzungen” is folded. It lists the sessions and breaks of the period by day, the newest first, 30 at a time, and removes one. What was cancelled or is a break is marked and counts nowhere.
- Charts are plain SVG and tables, and say every value to a screen reader. Without focus time, one sentence takes the place of the charts.

**History, trash, settings** (`M-SAFE-*`, `M-MCP-02`, `M-PLAT-06`)
- Each history row names who made the change: the user, the MCP token by name, the assistant, marked like an agent, or Daymo itself for changes by the system.
- The settings have a section for the assistant: what is sent to whom and that it costs money, the OpenRouter key in a password field that is never filled again (afterwards "•••• " and its last four characters, with replace and remove, which asks first), and the model in a dialog with a search and the prices per million tokens.
- Revoking a token asks for confirmation first.

## Still to design

Task details and editing, search results, login, the new-token dialog, and empty, loading and error states. Build them from the existing components. Agents take no screenshots; the owner compares the app with `screenshots/` in the browser.
