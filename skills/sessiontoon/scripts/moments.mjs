#!/usr/bin/env node
// Step 1: find the conversations most worth a comic. Reads local Claude Code and Codex logs only,
// scores each conversation for drama (corrections, frustration, doubt, apologies, wins) and writes
// short, masked excerpts of the best few. No AI is used here, so it is fast and free.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  claudeCodeRoot, clip, codexRoot, collapsePasted, forEachLine, listClaudeCodeSessions, listCodexSessions,
  mask, readClaudeCodeSession, readCodexSession, sessionEntrypoint, splitAtGaps,
} from './logs.mjs';

// Each signal: the words that show it, where to look, and its weight. Korean and English.
export const SIGNALS = [
  { key: 'correction', who: 'user', weight: 3, re: /^(아니|아뇨|그게 ?아니|그 ?말이 ?아니|no\b|nope\b|not what|that'?s not|wrong\b)/i },
  { key: 'frustration', who: 'user', weight: 3, re: /(왜 ?안 ?[돼되]|왜 ?못|아직도|또 ?(안|에러|오류|이러)|똑같이|still (not|broken|fail)|why (is|does|did|isn'?t|won'?t|can'?t)\b|doesn'?t work|not working)/i },
  { key: 'doubt', who: 'user', weight: 2, re: /(맞아\?|맞는 ?거야|확실해|확실한 ?거|진짜\?|정말\?|are you sure|is that (right|true|correct)|really\?)/i },
  { key: 'win', who: 'user', weight: 2, re: /(됐다|된다!|성공|완벽|최고|대박|오 좋|좋다!|works!?|finally|perfect|awesome|nice!)/i },
  { key: 'emotion', who: 'user', weight: 1, re: /(!{2,}|\?{2,}|ㅠ|ㅜ|ㅋ{2,}|lol\b|haha|omg|wtf)/i },
  { key: 'apology', who: 'assistant', weight: 2, re: /(죄송|제가 (틀렸|잘못|빠뜨|놓쳤)|제 (실수|판단이 틀렸)|you'?re right|sorry|i apologi[sz]e|my mistake|i was wrong)/i },
];

export function signalsOf(text, who) {
  return SIGNALS.filter((s) => s.who === who && s.re.test(text)).map((s) => s.key);
}

const WEIGHT = Object.fromEntries(SIGNALS.map((s) => [s.key, s.weight]));

// Score one conversation: its three strongest moments, plus a bonus when it has an arc
// (something went wrong, then it was fixed or the assistant owned up).
export function scoreConversation(msgs) {
  const moments = [];
  msgs.forEach((m, i) => {
    if (m.role !== 'user') return;
    const own = signalsOf(m.text, 'user');
    const next = msgs.slice(i + 1).find((x) => x.role === 'assistant');
    const reply = next ? signalsOf(next.text, 'assistant') : [];
    const keys = [...own, ...reply];
    const score = keys.reduce((s, k) => s + WEIGHT[k], 0);
    if (score) moments.push({ index: i, keys, score });
  });
  const top = [...moments].sort((a, b) => b.score - a.score).slice(0, 3);
  const all = new Set(moments.flatMap((m) => m.keys));
  const trouble = all.has('correction') || all.has('frustration') || all.has('doubt');
  const resolution = all.has('win') || all.has('apology');
  const arc = trouble && resolution ? 3 : 0;
  return { score: top.reduce((s, m) => s + m.score, 0) + arc, arc: arc > 0, moments, peak: top[0] || null, signals: [...all] };
}

// The turns around the strongest moment, shortened and masked.
export function excerpt(msgs, peakIndex, { before = 4, after = 4 } = {}) {
  const from = Math.max(0, peakIndex - before);
  const to = Math.min(msgs.length, peakIndex + after + 1);
  return msgs.slice(from, to).map((m) => ({
    role: m.role === 'user' ? 'me' : 'ai',
    text: mask(clip(collapsePasted(m.text).replace(/\s+/g, ' '), m.role === 'user' ? 220 : 160)),
  }));
}

// The working folder a session ran in, for a short project label.
export function sessionCwd(file) {
  let cwd = null;
  let n = 0;
  forEachLine(file, (ln) => {
    const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(ln);
    if (m) { cwd = JSON.parse(`"${m[1]}"`); return false; }
    if (++n > 400) return false;
  });
  return cwd;
}

const HELP = `sessiontoon moments: find the conversations most worth a comic

Usage:
  node moments.mjs [--claude-code [dir]] [--codex [dir]] [--days 30] [--top 6] [--out candidates.json]

Default sources: every local one found (Claude Code, Codex). Sessions started by scripts are skipped.
Writes masked excerpts of the top conversations to --out and prints a one-line summary of each.`;

export function parseArgs(argv) {
  const o = { claudeCode: null, codex: null, days: 30, top: 6, out: 'candidates.json', today: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const dir = () => (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : null);
    const val = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--claude-code') o.claudeCode = dir() ?? claudeCodeRoot();
    else if (a === '--codex') o.codex = dir() ?? codexRoot();
    else if (a === '--days' || a === '--top') {
      const v = Number(val());
      if (!Number.isInteger(v) || v < 1) throw new Error(`${a} must be a whole number above 0`);
      o[a.slice(2)] = v;
    } else if (a === '--out') o.out = val();
    else if (a === '--today') o.today = val();
    else if (a === '-h' || a === '--help') o.help = true;
    else throw new Error(`Unknown option ${a}`);
  }
  if (!o.claudeCode && !o.codex) {
    if (fs.existsSync(claudeCodeRoot())) o.claudeCode = claudeCodeRoot();
    if (fs.existsSync(path.join(codexRoot(), 'sessions'))) o.codex = codexRoot();
  }
  if (!o.claudeCode && !o.codex) throw new Error('No Claude Code or Codex logs found. Pass --claude-code <dir> or --codex <dir>.');
  return o;
}

export function findMoments(o) {
  const today = o.today ? Date.parse(`${o.today}T23:59:59Z`) : Date.now();
  const since = today - o.days * 86_400_000;
  const convs = [];
  const consider = (source, file, msgs) => {
    const project = path.basename(sessionCwd(file) || '') || 'project';
    for (const part of splitAtGaps(msgs)) {
      const users = part.filter((m) => m.role === 'user');
      if (users.length < 2) continue;
      const first = users.find((m) => m.ts)?.ts;
      if (first && (first < since || first > today)) continue;
      const s = scoreConversation(part);
      if (!s.peak || s.score < 4) continue;
      convs.push({ source, project, date: first ? new Date(first).toISOString().slice(0, 10) : null, msgs: part, ...s });
    }
  };
  if (o.claudeCode) {
    for (const { file } of listClaudeCodeSessions(o.claudeCode)) {
      if (sessionEntrypoint(file)?.startsWith('sdk')) continue;
      const { entrypoint, msgs } = readClaudeCodeSession(file);
      if (entrypoint?.startsWith('sdk')) continue;
      consider('claude-code', file, msgs);
    }
  }
  if (o.codex) {
    for (const file of listCodexSessions(o.codex)) {
      const { scripted, msgs } = readCodexSession(file);
      if (!scripted) consider('codex', file, msgs);
    }
  }
  convs.sort((a, b) => b.score - a.score);
  const candidates = convs.slice(0, o.top).map((c, i) => ({
    id: `c${i + 1}`, source: c.source, project: mask(c.project), date: c.date, score: c.score, arc: c.arc,
    signals: c.signals, turns: excerpt(c.msgs, c.peak.index),
  }));
  return { createdOn: new Date(today).toISOString().slice(0, 10), days: o.days, considered: convs.length, candidates };
}

function main() {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  if (o.help) return console.log(HELP);
  const res = findMoments(o);
  fs.writeFileSync(o.out, JSON.stringify(res, null, 1));
  if (!res.candidates.length) {
    console.log(`No dramatic conversations in the last ${o.days} days. Try --days 90.`);
    process.exit(1);
  }
  console.log(`${res.considered} conversations had something going on in the last ${o.days} days. Top ${res.candidates.length}:`);
  for (const c of res.candidates) {
    const peak = c.turns.find((t) => t.role === 'me')?.text.slice(0, 60) ?? '';
    console.log(`${c.id}  ${c.date}  ${c.project.padEnd(18).slice(0, 18)}  score ${String(c.score).padStart(2)}${c.arc ? ' arc' : '    '}  ${c.signals.join(',')}  "${peak}"`);
  }
  console.log(`Wrote ${o.out}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) main();
