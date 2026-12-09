# sessiontoon

[한국어](README.ko.md)

**Ask your AI agent "how did you do that?" and get the answer as a comic.**

![A six-panel comic explaining login: the browser sends email and password to the server over HTTPS, the server asks the database, the database only keeps a hash, the server compares hashes, hands back an HttpOnly cookie, and the browser sends the cookie with every request after.](assets/login-explained.en.svg)

sessiontoon is an agent skill for Claude Code and Codex. It draws short, easy comics with code, in three modes:

- **Explain the work.** Your agent just built something in a part of the stack you don't know well. Ask *"draw how you did it"* and it reads its own diff, finds the flow, and casts the parts as characters: the browser, the server, the database, an outside API. Every arrow matches the code, explained at your level ("this is the other end of your `fetch`").
- **Explain a topic.** *"Explain OAuth as a comic."* Same characters, same rules: only what is certain.
- **Recap a moment.** *"Make a comic out of my recent sessions."* It searches your local Claude Code and Codex logs for the moments worth retelling (corrections, "why doesn't it work", confident claims that fell apart, wins) and turns one into four panels.

```
/plugin marketplace add ggons/sessiontoon
/plugin install sessiontoon@sessiontoon
```

![A four-panel comic: the user asks for dark mode, the AI says it is tested, the text turns out black on black, the AI admits it tested light mode only, and they finish at 2 a.m.](assets/demo.svg)

## How it draws

`render.mjs` turns a small JSON script into one SVG. Nine characters (you, the AI, another person, browser, server, database, phone, file, cloud API) with name tags, nine moods, twelve props, arrows between characters, a narration box for the one thing to remember, and speech bubbles that wrap themselves in English, Korean, Japanese and Chinese. One to eight panels; `grid`, `strip` (one row, for X) or `column` (for phones). A clear bold system font by default, or `--font hand` for a handwritten look. The same script always gives the same drawing. No image service, no network, no dependencies.

The comic comes out in the language you asked in.

The agent shows you the script before it draws, so you can fix a step or take out anything private.

## Write your own

```json
{
  "title": "What happens when you log in",
  "panels": [
    { "caption": "1. Request",
      "narration": "Sent over HTTPS: nobody on the way can read it",
      "cast": [
        { "who": "browser", "name": "Browser", "mood": "happy", "say": "Logging this person in!" },
        { "who": "server", "name": "Server" }
      ],
      "arrow": { "from": "browser", "to": "server", "label": "email+pw" } }
  ]
}
```

```bash
node skills/sessiontoon/scripts/render.mjs examples/login-explained.en.json --out comic.svg
```

The full format is in [references/script-format.md](skills/sessiontoon/references/script-format.md). If a line is too long or a panel too full, the renderer names the panel and what to cut.

## Privacy

Everything runs on your machine. For recaps, sessions started by scripts are skipped, excerpts are masked (emails, phone numbers, keys, link queries, home paths), and the renderer refuses a script that still contains them. Names of people and companies are not detected automatically: that is what the approval step is for.

Node 18 or later.

## License

MIT
