# Travel Log QA pull-request list

Saved 2026-12-05 for later processing. There are 25 pull requests. All of them came from a Cursor bot reviewing the Travel Log code. They are ranked by what they protect, based on each one's own description. None of them have been tested or merged yet.

Several of these change the same code, so merging them one at a time will likely cause conflicts. The safer route is to combine and test a group together, then do a full click-through before it goes live. Do not merge anything without an explicit OK.

Status key: `pending` | `in progress` | `applied locally` | `verified` | `skipped` | `merged`

## 1. Could lose your saved trips or files

Do these first. Status: **applied locally** on 2026-12-05. Not committed, not pushed, and the GitHub pull requests are still open.

| PR | Status | What it protects |
|----|--------|------------------|
| [#22](https://github.com/jdb-net-git/travel-log-app/pull/22) | applied locally | A trip load that fails can wipe out saved data. |
| [#2](https://github.com/jdb-net-git/travel-log-app/pull/2) | applied locally | An older open tab can overwrite newer edits. |
| [#5](https://github.com/jdb-net-git/travel-log-app/pull/5) | applied locally | Edits made while the app is still loading get thrown away. |
| [#6](https://github.com/jdb-net-git/travel-log-app/pull/6) | applied locally | Large saves with attachments can be lost when two saves overlap. |
| [#25](https://github.com/jdb-net-git/travel-log-app/pull/25) | applied locally | A large backup download can be dropped without any warning. |
| [#8](https://github.com/jdb-net-git/travel-log-app/pull/8) | applied locally | A restore you cancel can still replace the whole itinerary. |
| [#3](https://github.com/jdb-net-git/travel-log-app/pull/3) | applied locally | Renaming a trip onto an existing name deletes that trip's tickets and links. |
| [#15](https://github.com/jdb-net-git/travel-log-app/pull/15) | applied locally | Deleting a trip's last event leaves its files with no way to open them. |

## 2. Security

Status: **pending**

| PR | Status | What it protects |
|----|--------|------------------|
| [#12](https://github.com/jdb-net-git/travel-log-app/pull/12) | pending | An HTML or SVG attachment could read all your saved trips and notes. |
| [#23](https://github.com/jdb-net-git/travel-log-app/pull/23) | pending | Restricts the Grok place lookup service to your own machine (localhost). |

## 3. Wrong dates or a blank screen in everyday use

Status: **pending**

| PR | Status | What it protects |
|----|--------|------------------|
| [#20](https://github.com/jdb-net-git/travel-log-app/pull/20) | pending | Events added in the evening on Pacific time are saved on the next day. |
| [#17](https://github.com/jdb-net-git/travel-log-app/pull/17) | pending | An odd time or date can crash the trip list and leave it blank. |
| [#21](https://github.com/jdb-net-git/travel-log-app/pull/21) | pending | An odd time or date can crash the trip list and leave it blank. |
| [#1](https://github.com/jdb-net-git/travel-log-app/pull/1) | pending | An odd time or date can crash the trip list and leave it blank. |
| [#13](https://github.com/jdb-net-git/travel-log-app/pull/13) | pending | Editing an event can erase its time or change its date to today. |
| [#10](https://github.com/jdb-net-git/travel-log-app/pull/10) | pending | Editing an event can erase its time or change its date to today. |

## 4. Text import mangling details

This only matters if you import itineraries from text files. Status: **pending**

| PR | Status | What it protects |
|----|--------|------------------|
| [#11](https://github.com/jdb-net-git/travel-log-app/pull/11) | pending | Dates like 5/3/2027 are saved with the wrong year. |
| [#14](https://github.com/jdb-net-git/travel-log-app/pull/14) | pending | Times at the start of a line, or in 24-hour format, are dropped. |
| [#16](https://github.com/jdb-net-git/travel-log-app/pull/16) | pending | Times at the start of a line, or in 24-hour format, are dropped. |
| [#19](https://github.com/jdb-net-git/travel-log-app/pull/19) | pending | Ordinary words get turned into fake stops ("Relax" becomes LAX). |
| [#18](https://github.com/jdb-net-git/travel-log-app/pull/18) | pending | Email addresses, asterisks, Windows file paths and date-like trip titles get rewritten. |
| [#9](https://github.com/jdb-net-git/travel-log-app/pull/9) | pending | Email addresses, asterisks, Windows file paths and date-like trip titles get rewritten. |
| [#7](https://github.com/jdb-net-git/travel-log-app/pull/7) | pending | Email addresses, asterisks, Windows file paths and date-like trip titles get rewritten. |
| [#24](https://github.com/jdb-net-git/travel-log-app/pull/24) | pending | Email addresses, asterisks, Windows file paths and date-like trip titles get rewritten. |
| [#4](https://github.com/jdb-net-git/travel-log-app/pull/4) | pending | Replace All on an import leaves the old trip files behind. |

## Processing notes

- Work one group at a time. Combine that group's changes in the working tree, then test them together.
- Do not merge the original pull requests until the combined change is verified and explicitly approved.
- Group 1 is applied locally. Groups 2, 3, and 4 are still pending.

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
- An impossible date renders as "Invalid date" and a non-numeric time renders blank, including a trip named `constructor`. That part overlaps group 3 (#1, #17, #21). Those pull requests may still cover other date and time cases.

Checked with `node tests/group1-data-loss.js` and a click-through in debug Chrome: add and reload, search without changing the save time, last-event delete leaving the trip link, rename keeping both links, Backup Ready then Save Backup, Seattle destination card, and an invalid stored date still rendering the trip list. The QA trip used for that click-through was deleted afterward.
