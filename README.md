# Annotator Shifts

A shift board for a distributed annotation team, built as two separate experiences:

- **Annotators** open the link, tap their name once, and see only what to do next: start shift → open the task → take a break / I'm back → done → end shift. Nothing about managing the team is ever shown to them.
- **Leads** open the lead link (PIN-protected) to see who is working right now, add and reassign tasks, set shift times, and read the weekly timesheet (CSV export).

## Links

- Annotators: https://arhqzs.github.io/annotator-shifts/
- Lead console: https://arhqzs.github.io/annotator-shifts/?lead  (starting PIN `0000` — change it in ⚙ Settings)
- A person's own link (skips "who are you?"): Team tab → 🔗 Link

## How it is built

Vanilla HTML/CSS/JS, no framework. Source lives in `src/` and `node build.js` writes the two deployable files:

| File | What it is |
| --- | --- |
| `index.html` | Standalone site (GitHub Pages) backed by Firebase Firestore + anonymous auth |
| `claude-artifact.html` | The same app as a Claude Artifact, using Claude's built-in database |

Data: collections `people`, `shifts`, `sessions`, `tasks` and the document `settings/config`.

## Testing without touching real data

Add `?sandbox=anything` to the link (for example `/?sandbox=demo` or `/?sandbox=demo&lead`). Everything in a sandbox — data and the device's remembered state — is kept completely separate from the real board, and a brown "TEST SANDBOX" strip is shown.

## Security note

Every visitor is signed in anonymously and the database rules allow any signed-in visitor to read and write, so **anyone with the link can use the board**; the lead PIN only gates the lead console in the app. That is fine for an internal tool shared privately. For stronger control, add real accounts.

`mockups.html` holds the five design directions the annotator screen was chosen from.
