# Script format

A script is a JSON file. `render.mjs` draws it, checks it first, and names every problem by panel.

```json
{
  "title": "What happens when you log in",
  "panels": [
    {
      "caption": "1. The request",
      "narration": "HTTPS: nobody on the way can read it",
      "cast": [
        { "who": "browser", "name": "Browser", "mood": "happy", "say": "Logging this person in!" },
        { "who": "server", "name": "Server" }
      ],
      "arrow": { "from": "browser", "to": "server", "label": "email+pw" }
    }
  ]
}
```

## Fields

| Field | Required | What it is |
|---|---|---|
| `title` | no | One line above the comic. You may coin it, as long as it adds nothing untrue. |
| `panels` | yes | 1 to 8 panels. Four for a joke; five to seven for an explanation. Layout: 1–3 panels in one row, 4 as 2×2, 3 per row for 5–6, 4 per row for 7–8. |
| `panels[].caption` | no | A few words in the top-left corner ("Step 2", "Monday"), printed exactly as written: add your own numbers if you want them. Under about 18 Korean characters or 32 letters. |
| `panels[].narration` | no | A yellow note box at the top of the panel: the one thing to remember. At most 2 lines, about 41 Korean characters or 74 letters. |
| `panels[].cast` | no | 1 to 3 characters, left to right. Each: `who`, and optionally `name`, `mood`, `say`. |
| `.who` | yes | `me` (the user), `ai` (the assistant, or another AI tool with a name tag such as "Codex"), `person` (someone else), `browser`, `server`, `db`, `phone`, `file`, `cloud` (an outside service or API). The same `who` may appear twice in a panel (two servers); give each a `name` and point arrows at the names. |
| `.name` | no | A name tag under the character ("Server", "Stripe API"). About 7 Korean characters or 12 letters. |
| `.mood` | no | `happy`, `flat`, `sweat`, `proud`, `tired`, `dizzy`, `angry`, `surprised`, `thinking`. Default `flat`. |
| `.say` | no | A speech bubble, wrapped automatically, about 11 Korean characters or 20 letters per line, at most 3 lines. Bubbles stack top to bottom in cast order. |
| `panels[].arrow` | no | `{ "from", "to", "label" }`: data moving between two characters. `from`/`to` is a character's `who`, `name`, or position (0–2). In a cast of three, an arrow can only join neighbours. The label must fit the gap: about 6 Korean characters (11 letters) between two characters, 2 (4 letters) between neighbours in a cast of three. |
| `panels[].props` | no | Things in the scene: `papers`, `chart`, `bug`, `coffee`, `check`, `sparkles`, `question`, `clock`, `lock`, `key`, `envelope`, `cookie`. One or two. |
| `panels[].me` / `panels[].ai` / `panels[].first` | no | The older two-character form, still supported: `me` and `ai` objects with `mood` and `say`, and `first: "ai"` to put the assistant's bubble on top. Use `cast` instead when you need other characters. |
| `font` | no | `clean` (default): each platform's bold UI font, easiest to read. `hand`: a handwritten look where such a font is installed (it can look scribbly on small screens). `--font` on the command line overrides it. |
| `credit` | no | Small text at the bottom right. Default "drawn with sessiontoon". |

**Space in a panel.** Everything above the characters shares about 130 pixels: two 2-line bubbles fit, or a 3-line and a 1-line bubble; a 2-line narration leaves room for one 2-line bubble; a 1-line narration leaves room for one 2-line bubble or two 1-line bubbles. When a panel is too full the renderer says so; split it into two panels rather than cramming.

## Writing a good one

- **Build from what is true.** For work you did, every arrow and line must match the code and the diff. For a recap, every line must be something that was said or done in the excerpt, shortened. Where an excerpt says `[…N chars cut…]`, do not guess what was there. Paraphrase freely; never change the meaning.
- **One step per panel.** In an explanation, each panel moves the story one step: who sends what to whom, and why. In a joke, four beats: setup, problem, turn, payoff.
- **Put the lesson in the narration, the voice in the bubbles.** The narration says the fact ("The password itself is never stored"); the characters say it like people ("Same hash! It's you").
- **Short lines.** Most bubbles should be one or two lines.
- **Moods carry half the meaning.** A `proud` server, a `sweat`ing assistant, a `thinking` user read without words.
- **Write in the user's language.**
- **Nothing private.** No names of people, companies, brands, stores or platforms; no file paths, keys, emails, order or product numbers, prices or sales figures. Generic things are fine ("the orders table", "a payment service"). The checker refuses emails, phone numbers, keys and home paths; the rest is up to you.
