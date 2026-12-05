# Travel Log QA pull-request list

Saved 2026-12-05 for later processing. There are 25 pull requests. All of them came from a Cursor bot reviewing the Travel Log code. They are ranked by what they protect, based on each one's own description. The original pull requests are still open.

Several of these change the same code, so merging them one at a time will likely cause conflicts. The safer route is to combine and test a group together, then do a full click-through before it goes live. Do not merge anything without an explicit OK.

Status key: `pending` | `in progress` | `applied locally` | `verified` | `skipped` | `merged`

## 1. Could lose your saved trips or files

Do these first. Status: **verified** and pushed on 2026-12-05 as commit `8905464`. The GitHub pull requests are still open.

| PR | Status | What it protects |
|----|--------|------------------|
| [#22](https://github.com/jdb-net-git/travel-log-app/pull/22) | verified | A trip load that fails can wipe out saved data. |
| [#2](https://github.com/jdb-net-git/travel-log-app/pull/2) | verified | An older open tab can overwrite newer edits. |
| [#5](https://github.com/jdb-net-git/travel-log-app/pull/5) | verified | Edits made while the app is still loading get thrown away. |
| [#6](https://github.com/jdb-net-git/travel-log-app/pull/6) | verified | Large saves with attachments can be lost when two saves overlap. |
| [#25](https://github.com/jdb-net-git/travel-log-app/pull/25) | verified | A large backup download can be dropped without any warning. |
| [#8](https://github.com/jdb-net-git/travel-log-app/pull/8) | verified | A restore you cancel can still replace the whole itinerary. |
| [#3](https://github.com/jdb-net-git/travel-log-app/pull/3) | verified | Renaming a trip onto an existing name deletes that trip's tickets and links. |
| [#15](https://github.com/jdb-net-git/travel-log-app/pull/15) | verified | Deleting a trip's last event leaves its files with no way to open them. |

## 2. Security

Status: **skipped** on 2026-12-05. Not implemented. The GitHub pull requests are still open.

| PR | Status | What it protects |
|----|--------|------------------|
| [#12](https://github.com/jdb-net-git/travel-log-app/pull/12) | skipped | An HTML or SVG attachment could read all your saved trips and notes. |
| [#23](https://github.com/jdb-net-git/travel-log-app/pull/23) | skipped | Restricts the Grok place lookup service to your own machine (localhost). |

## 3. Wrong dates or a blank screen in everyday use

Status: **verified** and pushed on 2026-12-05 as commit `86ac392`. The GitHub pull requests are still open.

| PR | Status | What it protects |
|----|--------|------------------|
| [#20](https://github.com/jdb-net-git/travel-log-app/pull/20) | verified | Events added in the evening on Pacific time are saved on the next day. |
| [#17](https://github.com/jdb-net-git/travel-log-app/pull/17) | verified | An odd time or date can crash the trip list and leave it blank. |
| [#21](https://github.com/jdb-net-git/travel-log-app/pull/21) | verified | An odd time or date can crash the trip list and leave it blank. |
| [#1](https://github.com/jdb-net-git/travel-log-app/pull/1) | verified | An odd time or date can crash the trip list and leave it blank. |
| [#13](https://github.com/jdb-net-git/travel-log-app/pull/13) | verified | Editing an event can erase its time or change its date to today. |
| [#10](https://github.com/jdb-net-git/travel-log-app/pull/10) | verified | Editing an event can erase its time or change its date to today. |

## 4. Text import mangling details

This only matters if you import itineraries from text files. Status: **verified** and pushed on 2026-12-05 as commit `ecbca1b`. The GitHub pull requests are still open.

| PR | Status | What it protects |
|----|--------|------------------|
| [#11](https://github.com/jdb-net-git/travel-log-app/pull/11) | verified | Dates like 5/3/2027 are saved with the wrong year. |
| [#14](https://github.com/jdb-net-git/travel-log-app/pull/14) | verified | Times at the start of a line, or in 24-hour format, are dropped. |
| [#16](https://github.com/jdb-net-git/travel-log-app/pull/16) | verified | Times at the start of a line, or in 24-hour format, are dropped. |
| [#19](https://github.com/jdb-net-git/travel-log-app/pull/19) | verified | Ordinary words get turned into fake stops ("Relax" becomes LAX). |
| [#18](https://github.com/jdb-net-git/travel-log-app/pull/18) | verified | Email addresses, asterisks, Windows file paths and date-like trip titles get rewritten. |
| [#9](https://github.com/jdb-net-git/travel-log-app/pull/9) | verified | Email addresses, asterisks, Windows file paths and date-like trip titles get rewritten. |
| [#7](https://github.com/jdb-net-git/travel-log-app/pull/7) | verified | Email addresses, asterisks, Windows file paths and date-like trip titles get rewritten. |
| [#24](https://github.com/jdb-net-git/travel-log-app/pull/24) | verified | Email addresses, asterisks, Windows file paths and date-like trip titles get rewritten. |
| [#4](https://github.com/jdb-net-git/travel-log-app/pull/4) | verified | Replace All on an import leaves the old trip files behind. |

## Processing notes

- Work one group at a time. Combine that group's changes in the working tree, then test them together.
- Do not merge the original pull requests until the combined change is verified and explicitly approved.
- Group 1 is on `main` as commit `8905464`. Group 2 was skipped. Group 3 is on `main` as commit `86ac392`. Group 4 is on `main` as commit `ecbca1b`.

### Group 1 work log

Combined into the working tree instead of merging the eight pull requests. They all change the same save and load path.

- A failed IndexedDB read shows the last local copy, or an empty list, and does not write. Edits stay blocked.
- Search and other redraws do not write storage. A real edit still does.
- Clicks during the initial load wait until the stored snapshot is in memory, then run against that snapshot.
- IndexedDB writes are queued. A localStorage quota failure rolls the local keys back together. If both stores reject the save, the app says so.
- Cancelling a save or restore drops that in-flight change. A restore cancelled while the write is still committing is rolled back.
- Renaming a trip onto an existing name keeps both sets of links and attachments.
- A trip that still has links or attachments stays visible after its last event is deleted.
- If a backup file is ready only after the tap has expired, the app shows Save Backup instead of dropping the file.
- Single-trip backup and PDF include events and files whose trip names differ only by case.
- The destination page uses the newer of IndexedDB and localStorage.
- An impossible date renders as "Invalid date" and a non-numeric time renders blank, including a trip named `constructor`. That part overlaps group 3 (#1, #17, #21). Group 3 covers the remaining date and time cases.

Checked with `node tests/group1-data-loss.js` and a click-through in debug Chrome: add and reload, search without changing the save time, last-event delete leaving the trip link, rename keeping both links, Backup Ready then Save Backup, Seattle destination card, and an invalid stored date still rendering the trip list. The QA trip used for that click-through was deleted afterward.

### Group 2

Skipped on request. Pull requests #12 and #23 were not implemented and were not merged.

### Group 3 work log

Combined into the working tree instead of merging the six pull requests. Pull request #1 also changes escaped-pipe import splitting. That part belongs to group 4 and was not included.

- A new event uses the local calendar date. An evening on Pacific time that is already the next day in UTC stays on the local day.
- A stored date that is not a real calendar day opens in a text field. Save keeps that date. Clearing a real date still falls back to today.
- `9:00` and `1:50 PM` are stored as `09:00` and `13:50`. A time that is not a real clock, such as `nope` or `25:99`, stays as entered and opens in a text field so Save does not blank it.
- An overflow time is shown as stored instead of wrapping onto another hour. `1:50 PM` still displays as a clock. `nope` still displays blank. An impossible date still displays as "Invalid date", and the rest of the trip list stays on screen.
- The destination calendar highlights a day only when that date is a real day in the displayed month.
- Dates and times inserted into the trip list are escaped.

Checked with `node tests/group3-dates.js` and `node tests/group1-data-loss.js`. Click-through in debug Chrome at `http://127.0.0.1:8765` with `travel-log.js?v=58`: a new event saved as the local day (2026-12-05), Arrive Madrid kept `13:50` and still showed 1:50 PM, February 31 and month 13 stayed in the edit fields and after save, `nope` stayed, `9:00` saved as `09:00` and displayed 9:00 AM, and Alaska and Spain stayed on screen. The QA trip used for that click-through was deleted afterward.

### Group 4 work log

Combined into the working tree instead of merging the nine pull requests. Pull request #1's escaped-pipe splitter was not copied. The existing field split already leaves a backslash-escaped pipe in one field, and `exportValue` / `importValue` restore it.

- A slash date keeps its year, including a two-digit year such as `4/8/27`. That year applies to the following lines. A year written in the trip heading still applies when a date omits one. A hyphen range such as `5/3-11` is not read as a year.
- A clock at the start of a line is kept, in 12-hour or 24-hour form. `1:50 PM` is stored as `13:50`. `13:50` stays `13:50`. `25:30` and `13:60` are not stored as times.
- Known places match whole words. `Relax` does not become LAX, and `Friendship` or `Shipping` does not become Ship. A longer hotel name replaces the shorter known place inside it.
- An email address stays. A clock written as `@ 3 PM` still becomes "at" and keeps the time. Asterisks stay, except leading bullet stars. A trip title that looks like a date stays the trip title when the next line is an exported event. A freeform line such as `5/8 Fly to Seattle` stays an event.
- A Windows path in exported notes round-trips. An older export that used `\n` for a line break still restores that line break.
- Replace All clears trip links and attachments and keeps only the file's events. Add keeps existing events and trip files. A file with no dated events changes nothing. App settings stay either way.

Checked with `node tests/group4-import.js`, `node tests/group3-dates.js`, and `node tests/group1-data-loss.js`. Click-through in debug Chrome at `http://127.0.0.1:8765` with `travel-log.js?v=59`: pasted `5/3/2027 13:50` saved LAX at 1:50 PM on 2027-05-03, `Relax at the Parador` stayed Parador, `hotels@radisson.com` stayed, `* 5/8 Stay at 5* hotel` imported with the star, a date-shaped title `5/3 Spain` stayed a trip, and a Windows path survived a TXT export and import. Replace All showed the links-and-attachments warning, left only the file's event, and dropped the QA trip link. The sample Alaska and Spain trips were restored afterward.
