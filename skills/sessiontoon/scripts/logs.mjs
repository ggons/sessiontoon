// Reading conversations from Claude Code and Codex session logs and Claude.ai data exports.
// Only the user's own typed messages count as the user's; tool results, slash commands,
// automated prompts and summaries are dropped. Nothing here touches the network.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

export const GAP_MINUTES = 60; // a pause this long in a Claude Code session starts a new conversation
// Measured on real conversations: nearly every quote that shows a behavior sits in the first 400
// characters of a user message, while assistant replies are about 80% of the text. So user messages
// are kept longer, assistant replies just long enough to show what the user is reacting to, and the
// number of user messages is kept high because behaviors show up late in long conversations.
export const LIMITS = { userChars: 700, pastedChars: 300, assistantChars: 150, turns: 24 };

// ---------- masking ----------

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, // JWT
  /\b(?:sk|pk|rk)-(?:ant-|proj-|live_|test_)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/g,
  /\bnpm_[A-Za-z0-9]{20,}/g,
  /\bxox[abpors]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\b[a-f0-9]{32,}\b/gi, // long hex: tokens, hashes
  /\b(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[A-Z])(?=[A-Za-z0-9+/_-]*[a-z])[A-Za-z0-9+/_-]{40,}={0,2}/g, // long mixed base64
];

export function mask(text) {
  let t = String(text);
  for (const re of SECRET_PATTERNS) t = t.replace(re, '[secret]');
  t = t.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]');
  t = t.replace(/(?<![\d.])(?:\+?\d{1,3}[ -]?)?(?:\(?0\d{1,2}\)?[ -]?)\d{3,4}[ -]\d{4}(?![\d.])/g, '[phone]');
  t = t.replace(/(https?:\/\/[^\s?#"'<>)]+)\?[^\s"'<>)]*/g, '$1?[query]');
  t = t.replace(/(?:\/Users|\/home)\/[^/\s"'<>]+/g, '~').replace(/C:\\Users\\[^\\\s"'<>]+/gi, '~');
  return t;
}

// ---------- text helpers ----------

export const squash = (s) => String(s).replace(/\s+/g, ' ').trim();

export function clip(s, n) {
  s = String(s).trim();
  if (s.length <= n) return s;
  const head = Math.round(n * 0.7);
  return `${s.slice(0, head)} […${s.length - n} chars cut…] ${s.slice(s.length - (n - head))}`;
}

// Pasted blocks are kept short: enough to see what was pasted, not the whole thing.
export function collapsePasted(s) {
  return s.replace(/<pasted_content[^>]*>([\s\S]*?)<\/pasted_content>/g, (_, body) =>
    `[pasted] ${clip(body, LIMITS.pastedChars)} [/pasted]`,
  );
}

const DROP_PREFIXES = [
  '<command-name>', '<command-message>', '<command-args>', '<local-command-', '<task-notification',
  '<bash-input>', '<bash-stdout>', '<bash-stderr>', '<artifact-', '<user-memory-input>',
  'Caveat: The messages below were generated', '[Request interrupted', 'This session is being continued',
];

// The text the user actually typed, or '' when the message is not the user's own words.
export function userTextOf(content) {
  let t = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
      : '';
  t = t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  if (!t) return '';
  if (DROP_PREFIXES.some((p) => t.startsWith(p))) return '';
  if (/^\/[a-z][\w:-]*(\s|$)/i.test(t)) return ''; // a slash command typed as text
  return t;
}

export function assistantTextOf(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n').trim();
}

// ---------- Claude Code ----------

export const claudeCodeRoot = () => path.join(os.homedir(), '.claude', 'projects');

// Top-level session logs only: subagent logs are Claude talking to Claude.
export function listClaudeCodeSessions(root = claudeCodeRoot()) {
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const full = path.join(root, dir.name);
    for (const f of fs.readdirSync(full, { withFileTypes: true })) {
      if (f.isFile() && f.name.endsWith('.jsonl')) out.push({ file: path.join(full, f.name), project: dir.name });
    }
  }
  return out;
}

const AUTOMATED_ORIGINS = new Set(['sdk', 'task_notification', 'scheduled', 'cron', 'hook']);

// Read a file line by line without loading it whole: some session logs are larger than
// the biggest string Node can hold. Stop early when onLine returns false.
export function forEachLine(file, onLine) {
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(4 << 20);
  let rest = Buffer.alloc(0);
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      let chunk = Buffer.concat([rest, buf.subarray(0, n)]);
      let start = 0;
      for (let i = chunk.indexOf(10); i !== -1; i = chunk.indexOf(10, start)) {
        if (onLine(chunk.toString('utf8', start, i)) === false) return;
        start = i + 1;
      }
      rest = Buffer.from(chunk.subarray(start));
    }
    if (rest.length) onLine(rest.toString('utf8'));
  } finally {
    fs.closeSync(fd);
  }
}

// The entrypoint recorded near the top of a session log ('cli', 'sdk-cli', ...), or null.
export function sessionEntrypoint(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(256 << 10);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return /"entrypoint":"([^"]+)"/.exec(buf.toString('utf8', 0, n))?.[1] ?? null;
  } finally {
    fs.closeSync(fd);
  }
}

// One session log -> its messages in order. Counts skipped user lines in stats.
export function readClaudeCodeSession(file, stats = newStats()) {
  const seen = new Set();
  const msgs = [];
  let entrypoint = null;
  forEachLine(file, (ln) => {
    if (!ln || (!ln.includes('"type":"user"') && !ln.includes('"type":"assistant"') && entrypoint)) return;
    let d;
    try { d = JSON.parse(ln); } catch { return; }
    if (!entrypoint && d.entrypoint) entrypoint = d.entrypoint;
    if (d.type !== 'user' && d.type !== 'assistant') return;
    if (d.uuid) {
      if (seen.has(d.uuid)) return;
      seen.add(d.uuid);
    }
    if (d.isSidechain) return;
    const ts = Date.parse(d.timestamp || '') || null;
    if (d.type === 'assistant') {
      const t = assistantTextOf(d.message?.content);
      if (t) msgs.push({ role: 'assistant', text: t, ts });
      return;
    }
    if (d.isMeta || d.isCompactSummary || d.isVisibleInTranscriptOnly) { stats.skipped.summaryOrMeta++; return; }
    const origin = d.turnOrigin || d.promptSource || d.origin?.kind;
    if (origin && AUTOMATED_ORIGINS.has(origin)) { stats.skipped.automated++; return; }
    const content = d.message?.content;
    if (Array.isArray(content) && content.length && content.every((b) => b?.type === 'tool_result')) return;
    const t = userTextOf(content);
    if (!t) { stats.skipped.commandOrSystem++; return; }
    msgs.push({ role: 'user', text: t, ts });
  });
  return { entrypoint, msgs };
}

// Split a long-lived session into conversations at long pauses between user messages.
export function splitAtGaps(msgs, gapMinutes = GAP_MINUTES) {
  const parts = [];
  let cur = [];
  let lastUserTs = null;
  for (const m of msgs) {
    if (m.role === 'user' && m.ts && lastUserTs && m.ts - lastUserTs > gapMinutes * 60_000 && cur.length) {
      parts.push(cur);
      cur = [];
    }
    if (m.role === 'user' && m.ts) lastUserTs = m.ts;
    cur.push(m);
  }
  if (cur.length) parts.push(cur);
  return parts;
}

// ---------- Codex ----------

export const codexRoot = () => path.join(os.homedir(), '.codex');

export function listCodexSessions(root = codexRoot()) {
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(full);
    }
  };
  walk(path.join(root, 'sessions'));
  walk(path.join(root, 'archived_sessions'));
  return out;
}

// Messages sent from an editor carry the editor's context first; the user's words follow this line.
const CODEX_REQUEST_MARKER = '## My request for Codex:';

export function codexUserText(message) {
  let t = String(message || '');
  const i = t.indexOf(CODEX_REQUEST_MARKER);
  if (i !== -1) t = t.slice(i + CODEX_REQUEST_MARKER.length);
  t = t.trim();
  if (!t || /^<(environment_context|turn_aborted|user_instructions)/.test(t)) return '';
  return t;
}

// One Codex session -> { scripted, msgs }. `codex exec` runs and subagent threads are scripted.
export function readCodexSession(file, stats = newStats()) {
  const msgs = [];
  let meta = null;
  forEachLine(file, (ln) => {
    if (!ln) return;
    if (!meta && !ln.includes('"session_meta"') && !ln.includes('"event_msg"')) return;
    let d;
    try { d = JSON.parse(ln); } catch { return; }
    if (d.type === 'session_meta' && !meta) { meta = d.payload || {}; return; }
    if (d.type !== 'event_msg') return;
    const p = d.payload || {};
    const ts = Date.parse(d.timestamp || '') || null;
    if (p.type === 'user_message') {
      const t = codexUserText(p.message);
      if (t) msgs.push({ role: 'user', text: t, ts });
      else stats.skipped.commandOrSystem++;
    } else if (p.type === 'agent_message' && typeof p.message === 'string' && p.message.trim()) {
      msgs.push({ role: 'assistant', text: p.message.trim(), ts });
    }
  });
  const source = meta?.source;
  const scripted = !meta || source === 'exec' || (source && typeof source === 'object') || meta.thread_source === 'subagent';
  return { scripted, msgs };
}

// ---------- Claude.ai export ----------

export function readClaudeAiExport(p) {
  let raw;
  if (/\.zip$/i.test(p)) {
    try {
      raw = execFileSync('unzip', ['-p', p, 'conversations.json'], { maxBuffer: 1 << 30 }).toString('utf8');
    } catch {
      throw new Error(`Could not read conversations.json from ${p}. Unzip it and pass the conversations.json file instead.`);
    }
  } else if (fs.statSync(p).isDirectory()) {
    raw = fs.readFileSync(path.join(p, 'conversations.json'), 'utf8');
  } else {
    raw = fs.readFileSync(p, 'utf8');
  }
  const convs = JSON.parse(raw);
  if (!Array.isArray(convs)) throw new Error('This does not look like a Claude.ai export: conversations.json should be a list.');
  return convs.map((c) => {
    const msgs = [];
    for (const m of c.chat_messages || []) {
      const ts = Date.parse(m.created_at || m.updated_at || '') || null;
      const text = typeof m.text === 'string' && m.text.trim()
        ? m.text.trim()
        : assistantTextOf(m.content);
      if (!text) continue;
      if (m.sender === 'human' || m.sender === 'user') msgs.push({ role: 'user', text, ts });
      else if (m.sender === 'assistant') msgs.push({ role: 'assistant', text, ts });
    }
    msgs.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    return { id: c.uuid || c.id || null, msgs };
  });
}

// ---------- shaping a conversation for the classifier ----------

export function newStats() {
  return { skipped: { summaryOrMeta: 0, automated: 0, commandOrSystem: 0 } };
}

export function toEpisode(id, source, msgs) {
  const turns = [];
  let users = 0;
  for (const m of msgs) {
    if (m.role === 'user') {
      if (users >= LIMITS.turns) break;
      users++;
      turns.push({ role: 'user', text: mask(clip(collapsePasted(m.text), LIMITS.userChars)) });
    } else if (turns.length) {
      // Keep one short assistant reply between user messages: enough to see what the user reacts to.
      const prev = turns[turns.length - 1];
      if (prev.role === 'assistant') prev.text = mask(clip(`${prev.text}\n${m.text}`, LIMITS.assistantChars));
      else turns.push({ role: 'assistant', text: mask(clip(m.text, LIMITS.assistantChars)) });
    }
  }
  const first = msgs.find((m) => m.role === 'user' && m.ts)?.ts ?? null;
  return { id, source, date: first ? new Date(first).toISOString().slice(0, 10) : null, userTurns: users, turns };
}

// Deterministic shuffle so the same seed always picks the same sample.
// A rough token count for planning: Hangul, kana and CJK characters cost about one token each,
// other text about one token per four characters. Good to within a factor of about 1.5.
export function estimateTokens(text) {
  const s = String(text);
  const wide = (s.match(/[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  return Math.round(wide + (s.length - wide) / 4);
}

export function seededShuffle(arr, seed) {
  let s = (seed >>> 0) || 1;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
