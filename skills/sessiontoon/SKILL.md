---
name: sessiontoon
description: Draws easy explainer comics with code. Explains work the agent just did (how a backend change, API, migration or bug fix works) as a short comic with characters like the browser, server and database, at the user's level; explains any technical topic the same way; or turns a funny moment from the user's own Claude Code or Codex sessions into a four-panel comic. Use when the user asks for a comic, cartoon, webtoon or picture explanation ("만화로 설명해 줘", "draw how you did it"), wants to understand work in an area they don't know well, or wants a fun recap of their AI sessions.
license: MIT
metadata:
  author: ggons
  version: 0.2.0
---

# sessiontoon

Explain things as short, easy comics, drawn with code. Three modes:

| The user says | Mode | Source of truth |
|---|---|---|
| "How did you do that? Draw it." / "이거 어떻게 한 건지 만화로" | **Explain the work** | What was actually changed: the diff, the files, the commands you ran in this session |
| "Explain OAuth as a comic" / "○○를 만화로 쉽게" | **Explain a topic** | What you know for certain, or the docs and code you read |
| "Make a comic out of my recent sessions" | **Recap a moment** | The user's own session logs |

## Explain the work (the main use)

The user asked for work in an area they may not know well (a frontend developer asking for backend work, say) and wants to see how it works.

1. **Gather the facts.** Look at what really changed: `git diff` or `git show` for the work, the files you created or edited, the commands you ran, the request flow through the code. Read the code you are explaining; do not explain from memory of what you meant to do. If the change also holds unrelated work, explain only the part the user asked about.
2. **Find the flow.** Most work is a path: a request comes in, something is checked, something is stored or fetched, something comes back. Pick the 3 to 7 steps that matter. One step per panel.
3. **Cast it.** Parts of the system become characters with name tags: `browser`, `server`, `db`, `phone`, `file`, `cloud` (an outside service or API), `person` (another person). The user is `me`, you are `ai`. Use an `arrow` for data moving between two characters, labeled with what moves ("email+password", "cookie", "job").
4. **Meet the user where they are.** Tie each step to something they already know. For a frontend developer: "this is the other end of your `fetch`", "like `useEffect` running on a timer, but on the server". Use their words and their language. Put the one thing worth remembering in a short `narration`.
5. **Be exact.** Every arrow and every claim must match the code. If a step is simplified, the simplification must still be true. A step done by an outside platform (Telegram delivering a message, the browser storing a cookie) may be drawn when that is how the platform really works; say so in the narration. Name real things only when they help (the endpoint, the table) and leave out secrets.
6. **Show, then draw.** Print the title and one line per panel, like `2. caption | browser → server "email+pw" | browser: "..." | note: ...`. Draw after the user says it is fine, or right away if they asked you to just draw it. Keep your evidence (panel → file and function) in case the user asks how you know.

## Explain a topic

Same as above, but the source is what you know for certain or what you read. Prefer the version of the topic the user is likely to meet (TLS 1.3, not TLS 1.0). If you are not sure a detail is right, leave it out rather than draw it.

## Recap a moment

1. **Find moments.** Run the finder. It reads local Claude Code and Codex logs, skips sessions started by scripts, scores each conversation for drama and writes masked excerpts of the best few. It uses no AI and takes seconds.

   ```bash
   node <path-to-this-skill>/scripts/moments.mjs --days 30 --out <scratch>/candidates.json
   ```

   Put the output in a scratch or temp folder, not in a git repository: it holds pieces of the user's conversations. If the user named a specific conversation, skip the finder and use that one.

2. **Pick one.** Scores often tie, so judge the story, not just the number: choose the clearest arc, something confident, then something going wrong, then a turn. Tell the user in one line which moment you picked and why. If two are equally good, offer both and let them choose.
3. **Write the script** from what is in the excerpt, without inventing events, in the user's language, and without names of people, companies, brands, stores or platforms, paths, keys or business figures.
4. **Show the script before drawing**, as above, and ask if it is fine to draw.

## Draw

Write the script as described in [references/script-format.md](references/script-format.md), then:

```bash
node <path-to-this-skill>/scripts/render.mjs <scratch>/script.json --out comic.svg
```

Save it where the user asked; if they did not say, save `comic.svg` in the current folder and tell them the path. `--layout strip` puts the panels in one row, `--layout column` in one column (good for phones). The default font is a clear bold system font; use `--font hand` only if the user asks for a handwritten look. If it lists problems, they name the panel and what to cut; fix the script and run it again.

If you can view images and a Chromium browser is available, take one screenshot of the SVG at its own width and height and look at it once: fix anything that overlaps or reads badly, then hand it over. The same screenshot serves as a PNG if the user wants one.

## Notes

- The drawing is the same every time for the same script. No image service or network is used.
- Excerpts from logs are masked (emails, phone numbers, keys, link queries, home paths), and the renderer refuses a script that still contains them. Names and business details are not detected automatically, which is why the script is shown first.
