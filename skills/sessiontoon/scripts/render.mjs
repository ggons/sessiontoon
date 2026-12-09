#!/usr/bin/env node
// Step 3: draw a comic from a script. Pure code: the same script always gives the same SVG,
// with no image service, no network and no dependencies.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mask } from './logs.mjs';

export const MOODS = ['happy', 'flat', 'sweat', 'proud', 'tired', 'dizzy', 'angry', 'surprised', 'thinking'];
export const PROPS = ['papers', 'chart', 'bug', 'coffee', 'check', 'sparkles', 'question', 'clock', 'lock', 'key', 'envelope', 'cookie'];
export const CHARACTERS = ['me', 'ai', 'person', 'browser', 'server', 'db', 'phone', 'file', 'cloud'];
export const LAYOUTS = ['grid', 'strip', 'column'];
const SMALL_PROPS = new Set(['chart', 'bug', 'coffee', 'check', 'clock', 'lock', 'key', 'envelope', 'cookie']);

const PW = 360, PH = 300; // one panel
const INK = '#1b1b1b';
// Two looks. "clean" (default): each platform's bold UI font, easy to read at any size.
// "hand": handwritten faces where installed, falling back to the same UI fonts.
const CJK_UI = "'Apple SD Gothic Neo','Malgun Gothic','Hiragino Sans','Yu Gothic','PingFang SC','Microsoft YaHei','Noto Sans CJK KR','Noto Sans KR',system-ui,sans-serif";
export const FONTS = {
  clean: { family: `'Pretendard',${CJK_UI}`, size: 17 },
  hand: { family: `'Gaegu','Nanum Pen Script','Comic Sans MS',${CJK_UI}`, size: 18 },
};
let FS = 17;
const LH = 22, UNIT = 16.5, MAX_UNITS = 11.5, MAX_LINES = 3;
const NFS = 15, NLH = 19, NUNITS = 20.5, NMAX_LINES = 2; // narration box
const HEAD_TOP = 168; // every character's head starts at or below this line
const CY = 205; // face centre
const SPOTS = { 1: [180], 2: [92, 268], 3: [62, 180, 298] };
const MAX_PANELS = 8;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Width of text in "units": a Hangul, kana or CJK character is one unit, other characters about half.
export function units(s) {
  let u = 0;
  for (const ch of s) u += /[ᄀ-ᇿ぀-ヿ㄰-㆏㐀-鿿가-힯＀-￯]/.test(ch) ? 1 : 0.55;
  return u;
}

// Greedy word wrap by units; a word longer than a line is split.
export function wrap(text, max = MAX_UNITS) {
  const lines = [];
  let cur = '';
  for (const word of String(text).trim().split(/\s+/)) {
    let w = word;
    while (units(w) > max) {
      let cut = '';
      for (const ch of w) { if (units(cut + ch) > max) break; cut += ch; }
      if (cur) { lines.push(cur); cur = ''; }
      lines.push(cut);
      w = w.slice(cut.length);
    }
    const next = cur ? `${cur} ${w}` : w;
    if (units(next) <= max) cur = next;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Punctuation that must not start a line (Korean, Japanese, Chinese and Latin).
const NO_LINE_START = /^[!?.,:;)\]}…、。，．！？：；」』）〕】〉》ー]/u;

// Move closing punctuation that landed at the start of a line back to the line before.
function keepPunctuation(lines) {
  const out = lines.slice();
  for (let i = 1; i < out.length; i++) {
    while (out[i] && NO_LINE_START.test(out[i])) {
      const ch = [...out[i]][0];
      out[i - 1] += ch;
      out[i] = out[i].slice(ch.length).trimStart();
    }
  }
  return out.filter((l) => l !== '');
}

// Same number of lines as a greedy wrap, but evened out so no line is left with one word or one
// character. Works for text without spaces (Japanese, Chinese) too.
export function balancedWrap(text, max = MAX_UNITS) {
  const greedy = keepPunctuation(wrap(text, max));
  if (greedy.length < 2) return greedy;
  let lo = units(String(text).replace(/\s+/g, '')) / greedy.length, hi = max;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (keepPunctuation(wrap(text, mid)).length <= greedy.length) hi = mid; else lo = mid;
  }
  const even = keepPunctuation(wrap(text, hi));
  return even.length === greedy.length && even.every((l) => units(l) <= max + 1) ? even : greedy;
}

const sayLines = (say, max = MAX_UNITS) => (Array.isArray(say) ? say.flatMap((l) => wrap(l, max)) : balancedWrap(say, max));
const bubbleH = (lines) => lines.length * LH + 18;
const narrationH = (lines) => lines.length * NLH + 14;

// The characters of a panel, left to right. Old scripts use "me" and "ai" fields; new ones use "cast".
export function castOf(p) {
  if (Array.isArray(p.cast)) return p.cast.map((c) => ({ ...c }));
  const me = { who: 'me', ...(p.me || {}) }, ai = { who: 'ai', ...(p.ai || {}) };
  return [me, ai];
}

// Who speaks, top bubble first.
function speakers(p, cast) {
  const talking = cast.map((c, i) => ({ c, i })).filter(({ c }) => c.say != null && c.say !== '');
  if (!Array.isArray(p.cast) && p.first === 'ai') talking.reverse();
  return talking;
}

function resolveRef(ref, cast) {
  if (Number.isInteger(ref)) return ref >= 0 && ref < cast.length ? ref : -1;
  return cast.findIndex((c) => c.who === ref || c.name === ref);
}

// Check a script and explain every problem in words a writer can act on.
export function validate(script) {
  const errs = [];
  if (!script || typeof script !== 'object') return ['The script must be a JSON object with a "panels" list.'];
  const panels = script.panels;
  if (!Array.isArray(panels) || panels.length < 1 || panels.length > MAX_PANELS) errs.push(`"panels" must be a list of 1 to ${MAX_PANELS} panels (4 is the classic).`);
  const texts = [];
  if (script.title) texts.push(['title', script.title]);
  (panels || []).forEach((p, i) => {
    const n = `panel ${i + 1}`;
    if (!p || typeof p !== 'object') { errs.push(`${n} must be an object.`); return; }
    if (p.caption) {
      texts.push([`${n} caption`, p.caption]);
      if (units(p.caption) > 18) errs.push(`${n}: caption is too long (keep it under about 18 Korean characters or 32 letters).`);
    }
    const cast = castOf(p);
    if (Array.isArray(p.cast) && (cast.length < 1 || cast.length > 3)) errs.push(`${n}: "cast" must have 1 to 3 characters.`);
    cast.forEach((c, j) => {
      const who = c.name || c.who || `cast[${j}]`;
      if (!CHARACTERS.includes(c.who)) errs.push(`${n}: character "${c.who}" is not one of ${CHARACTERS.join(', ')}.`);
      if (c.mood && !MOODS.includes(c.mood)) errs.push(`${n}: ${who}.mood "${c.mood}" is not one of ${MOODS.join(', ')}.`);
      if (c.name) {
        texts.push([`${n} name`, c.name]);
        if (units(c.name) > 7) errs.push(`${n}: name "${c.name}" is too long for a name tag (about 7 Korean characters or 12 letters).`);
      }
    });
    let top = 36;
    if (p.narration) {
      const nl = sayLines(p.narration, NUNITS);
      texts.push([`${n} narration`, nl.join(' ')]);
      if (nl.length > NMAX_LINES) errs.push(`${n}: narration needs ${nl.length} lines; keep it to ${NMAX_LINES} (about ${Math.floor(NUNITS * NMAX_LINES)} Korean characters or ${Math.floor((NUNITS * NMAX_LINES) / 0.55)} letters).`);
      top = 32 + narrationH(nl.slice(0, NMAX_LINES)) + 8; // same as panelSvg
    }
    const counts = [];
    for (const { c } of speakers(p, cast)) {
      const lines = sayLines(c.say);
      const who = c.name || c.who;
      texts.push([`${n} ${who}`, lines.join(' ')]);
      if (lines.length > MAX_LINES) errs.push(`${n}: ${who}'s line needs ${lines.length} lines in the bubble; cut it to ${MAX_LINES} (about ${Math.floor(MAX_UNITS * MAX_LINES)} Korean characters or ${Math.floor((MAX_UNITS * MAX_LINES) / 0.55)} letters).`);
      counts.push(`${who} ${lines.length}`);
      top += bubbleH(lines) + 8;
    }
    // The last bubble's bottom is top - 8; it must stay above the heads.
    if (top - 8 > HEAD_TOP && counts.length) {
      errs.push(`${n}: the bubbles${p.narration ? ' and the narration' : ''} are too tall to fit above the characters (${counts.join(', ')} line(s)${p.narration ? ' plus narration' : ''}). Shorten a line${p.narration ? ' or the narration' : ''}, or split the panel in two.`);
    }
    if (p.first && !['me', 'ai'].includes(p.first)) errs.push(`${n}: "first" must be "me" or "ai".`);
    for (const pr of p.props || []) if (!PROPS.includes(pr)) errs.push(`${n}: prop "${pr}" is not one of ${PROPS.join(', ')}.`);
    if (p.arrow) {
      const a = p.arrow, f = resolveRef(a.from, cast), t = resolveRef(a.to, cast);
      if (f === -1 || t === -1 || f === t) errs.push(`${n}: arrow must go between two different characters of the panel (use their "who", "name" or position 0-2).`);
      else if (Math.abs(f - t) > 1) errs.push(`${n}: in a cast of three, an arrow can only join neighbours; it would cross the middle character. Reorder the cast or split the panel.`);
      else if (a.label) {
        texts.push([`${n} arrow`, a.label]);
        const xs = SPOTS[cast.length] || SPOTS[2];
        const room = (Math.abs(xs[t] - xs[f]) - 76) / 15;
        if (units(a.label) > room) errs.push(`${n}: arrow label "${a.label}" is too long for the gap (about ${Math.max(1, Math.floor(room))} Korean characters fit).`);
      }
    }
  });
  for (const [where, t] of texts) {
    if (mask(t) !== t) errs.push(`${where}: looks like it contains an email, phone number, key, link query or home path. Take it out before drawing.`);
  }
  return errs;
}

// ---------- drawing ----------

function face(kind, cx, cy) {
  const ey = cy - 4;
  let s = '';
  if (kind === 'dizzy') s += `<path d="M${cx - 13} ${ey - 4} l7 7 m0 -7 l-7 7 M${cx + 6} ${ey - 4} l7 7 m0 -7 l-7 7" stroke="${INK}" stroke-width="2.4" fill="none"/>`;
  else if (kind === 'tired') s += `<path d="M${cx - 14} ${ey} h9 M${cx + 5} ${ey} h9" stroke="${INK}" stroke-width="2.6"/>`;
  else if (kind === 'angry') s += `<path d="M${cx - 15} ${ey - 8} l9 4 M${cx + 15} ${ey - 8} l-9 4" stroke="${INK}" stroke-width="2.6"/><circle cx="${cx - 9}" cy="${ey + 1}" r="3" fill="${INK}"/><circle cx="${cx + 9}" cy="${ey + 1}" r="3" fill="${INK}"/>`;
  else if (kind === 'surprised') s += `<circle cx="${cx - 9}" cy="${ey}" r="4.5" fill="none" stroke="${INK}" stroke-width="2.2"/><circle cx="${cx + 9}" cy="${ey}" r="4.5" fill="none" stroke="${INK}" stroke-width="2.2"/>`;
  else if (kind === 'thinking') s += `<circle cx="${cx - 7}" cy="${ey - 2}" r="3" fill="${INK}"/><circle cx="${cx + 11}" cy="${ey - 2}" r="3" fill="${INK}"/>`;
  else s += `<circle cx="${cx - 9}" cy="${ey}" r="3.2" fill="${INK}"/><circle cx="${cx + 9}" cy="${ey}" r="3.2" fill="${INK}"/>`;
  const my = cy + 10;
  const mouth = {
    happy: `M${cx - 9} ${my - 2} Q${cx} ${my + 7} ${cx + 9} ${my - 2}`,
    proud: `M${cx - 10} ${my - 3} Q${cx} ${my + 9} ${cx + 10} ${my - 3} Z`,
    flat: `M${cx - 7} ${my + 1} H${cx + 7}`,
    sweat: `M${cx - 7} ${my + 3} Q${cx} ${my - 3} ${cx + 7} ${my + 3}`,
    tired: `M${cx - 6} ${my + 3} Q${cx} ${my - 1} ${cx + 6} ${my + 3}`,
    dizzy: `M${cx - 7} ${my + 1} q3.5 -4 7 0 t7 0`,
    angry: `M${cx - 8} ${my + 4} Q${cx} ${my - 3} ${cx + 8} ${my + 4}`,
    surprised: `M${cx - 4} ${my + 1} a4 5 0 1 0 8 0 a4 5 0 1 0 -8 0`,
    thinking: `M${cx - 6} ${my + 2} L${cx + 6} ${my - 1}`,
  }[kind] || `M${cx - 7} ${my + 1} H${cx + 7}`;
  s += `<path d="${mouth}" stroke="${INK}" stroke-width="2.4" fill="${kind === 'proud' ? INK : 'none'}" stroke-linecap="round"/>`;
  if (kind === 'sweat') s += `<path d="M${cx + 24} ${cy - 18} q-5 9 0 12 q5 -3 0 -12 Z" fill="#6fb6ff" stroke="${INK}" stroke-width="1.4"/>`;
  if (kind === 'angry') s += `<path d="M${cx + 22} ${cy - 30} l6 -6 m-2 8 l8 -2 m-9 -2 l2 -8" stroke="#e5482f" stroke-width="2.4" fill="none"/>`;
  if (kind === 'thinking') s += `<circle cx="${cx + 42}" cy="${cy - 12}" r="3" fill="none" stroke="${INK}" stroke-width="1.6"/><circle cx="${cx + 50}" cy="${cy - 22}" r="4.5" fill="none" stroke="${INK}" stroke-width="1.6"/>`;
  return s;
}

const S = `stroke="${INK}" stroke-width="2.5"`;

function character(who, x, mood) {
  const f = face(mood, x, CY);
  switch (who) {
    case 'ai':
      return `<rect x="${x - 30}" y="248" width="60" height="${PH - 244}" rx="10" fill="#cfe0ff" ${S}/>
<line x1="${x}" y1="${CY - 32}" x2="${x}" y2="${CY - 46}" ${S}/><circle cx="${x}" cy="${CY - 49}" r="5" fill="#ff7a59" stroke="${INK}" stroke-width="2"/>
<rect x="${x - 36}" y="${CY - 32}" width="72" height="62" rx="14" fill="#e9f0ff" ${S}/>
<rect x="${x - 27}" y="${CY - 22}" width="54" height="42" rx="9" fill="#ffffff" stroke="${INK}" stroke-width="1.6"/>${f}`;
    case 'browser':
      return `<rect x="${x - 6}" y="240" width="12" height="${PH - 236}" fill="#dfe3ea" ${S}/>
<rect x="${x - 40}" y="${CY - 36}" width="80" height="72" rx="8" fill="#ffffff" ${S}/>
<path d="M${x - 40} ${CY - 20} H${x + 40}" ${S}/><circle cx="${x - 30}" cy="${CY - 28}" r="3" fill="#ff5f57"/><circle cx="${x - 21}" cy="${CY - 28}" r="3" fill="#febc2e"/><circle cx="${x - 12}" cy="${CY - 28}" r="3" fill="#28c840"/>
<g transform="translate(0 8)">${f}</g>`;
    case 'server':
      return `<rect x="${x - 34}" y="${CY - 34}" width="68" height="${PH - CY + 38}" rx="6" fill="#e4e8ef" ${S}/>
<path d="M${x - 34} 250 H${x + 34} M${x - 34} 274 H${x + 34}" ${S}/><circle cx="${x + 22}" cy="262" r="3.5" fill="#28c840"/><circle cx="${x + 22}" cy="286" r="3.5" fill="#28c840"/>
<rect x="${x - 26}" y="${CY - 26}" width="52" height="50" rx="6" fill="#ffffff" stroke="${INK}" stroke-width="1.6"/>${f}`;
    case 'db':
      return `<path d="M${x - 36} ${CY - 26} V${PH + 4} H${x + 36} V${CY - 26}" fill="#ffe7a8" ${S}/>
<ellipse cx="${x}" cy="${CY - 26}" rx="36" ry="12" fill="#fff3cf" ${S}/>
<path d="M${x - 36} 256 Q${x} 270 ${x + 36} 256" fill="none" ${S}/>
<g transform="translate(0 6)">${f}</g>`;
    case 'phone':
      return `<rect x="${x - 26}" y="${CY - 38}" width="52" height="${PH - CY + 42}" rx="10" fill="#2d3340" ${S}/>
<rect x="${x - 20}" y="${CY - 30}" width="40" height="76" rx="5" fill="#ffffff" stroke="${INK}" stroke-width="1.6"/>
<g transform="translate(${x} ${CY + 4}) scale(0.78) translate(${-x} ${-CY})">${f}</g>`;
    case 'file':
      return `<path d="M${x - 32} ${CY - 34} H${x + 14} L${x + 32} ${CY - 16} V${PH + 4} H${x - 32} Z" fill="#ffffff" ${S}/>
<path d="M${x + 14} ${CY - 34} V${CY - 16} H${x + 32}" fill="#eef1f6" ${S}/>
<path d="M${x - 20} 258 H${x + 20} M${x - 20} 272 H${x + 20} M${x - 20} 286 H${x + 8}" stroke="#9aa3af" stroke-width="2"/>
${f}`;
    case 'cloud':
      return `<line x1="${x}" y1="244" x2="${x}" y2="${PH}" stroke="${INK}" stroke-width="2.5" stroke-dasharray="5 5"/>
<path d="M${x - 34} ${CY + 30} a18 18 0 0 1 -2 -36 a22 22 0 0 1 36 -16 a20 20 0 0 1 34 10 a16 16 0 0 1 2 42 Z" fill="#f2f6ff" ${S}/>
<g transform="translate(0 2)">${f}</g>`;
    case 'person':
    case 'me':
    default: {
      const shirt = who === 'person' ? '#c9ecd6' : '#ffd9a8';
      return `<path d="M${x - 30} ${PH} Q${x - 30} 248 ${x} 246 Q${x + 30} 248 ${x + 30} ${PH}" fill="${shirt}" ${S}/>
<circle cx="${x}" cy="${CY}" r="32" fill="#ffe7c7" ${S}/>
<path d="M${x - 31} ${CY - 6} Q${x - 26} ${CY - 40} ${x + 4} ${CY - 34} Q${x + 30} ${CY - 30} ${x + 31} ${CY - 6} Q${x + 14} ${CY - 22} ${x - 31} ${CY - 6} Z" fill="${who === 'person' ? '#6b4a2b' : INK}"/>
${f}`;
    }
  }
}

function nameTag(name, x) {
  const w = units(name) * 14 + 18;
  return `<rect x="${x - w / 2}" y="270" width="${w}" height="22" rx="11" fill="#ffffff" stroke="${INK}" stroke-width="1.6"/><text x="${x}" y="286" text-anchor="middle" font-size="14" font-weight="700" fill="${INK}">${esc(name)}</text>`;
}

function prop(kind) {
  switch (kind) {
    case 'papers':
      return [[30, 120, -14], [330, 112, 12], [180, 238, -6], [212, 150, 18], [52, 168, 8], [326, 176, -10]].map(([x, y, r]) =>
        `<g transform="rotate(${r} ${x} ${y})"><rect x="${x - 15}" y="${y - 19}" width="30" height="38" fill="#fff" stroke="${INK}" stroke-width="1.6"/><path d="M${x - 9} ${y - 9} h18 M${x - 9} ${y - 2} h18 M${x - 9} ${y + 5} h12" stroke="#999" stroke-width="1.4"/></g>`).join('');
    case 'chart':
      return `<g><rect x="146" y="208" width="68" height="52" rx="4" fill="#fff" stroke="${INK}" stroke-width="2"/><path d="M152 250 L166 238 L178 244 L192 226 L208 218" stroke="#1f9d61" stroke-width="2.6" fill="none"/><path d="M152 254 H210" stroke="#aaa" stroke-width="1.2"/><line x1="180" y1="260" x2="180" y2="${PH}" stroke="${INK}" stroke-width="2"/></g>`;
    case 'bug':
      return `<g transform="translate(180 262)"><ellipse rx="13" ry="16" fill="#3a3a3a" stroke="${INK}" stroke-width="1.6"/><circle cy="-17" r="7" fill="#3a3a3a"/><path d="M-13 -6 l-10 -6 M-13 4 l-11 0 M-12 12 l-9 8 M13 -6 l10 -6 M13 4 l11 0 M12 12 l9 8 M-3 -23 l-6 -8 M3 -23 l6 -8" stroke="${INK}" stroke-width="2"/><line y1="-14" y2="15" stroke="#888" stroke-width="1.4"/></g>`;
    case 'coffee':
      return `<g transform="translate(180 268)"><path d="M-14 -16 h28 l-3 30 h-22 Z" fill="#fff" stroke="${INK}" stroke-width="2"/><path d="M14 -10 q12 2 2 14" fill="none" stroke="${INK}" stroke-width="2"/><path d="M-5 -24 q-4 -6 0 -12 M4 -24 q-4 -6 0 -12" stroke="#999" stroke-width="1.6" fill="none"/></g>`;
    case 'check':
      return `<g transform="translate(180 236)"><circle r="20" fill="#e6f7ee" stroke="#1f9d61" stroke-width="2.4"/><path d="M-9 0 l6 7 l12 -13" stroke="#1f9d61" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>`;
    case 'sparkles':
      return [[150, 228, 9], [214, 214, 7], [182, 262, 11], [138, 274, 6], [226, 270, 6]].map(([x, y, r]) =>
        `<path d="M${x} ${y - r} L${x + r * 0.28} ${y - r * 0.28} L${x + r} ${y} L${x + r * 0.28} ${y + r * 0.28} L${x} ${y + r} L${x - r * 0.28} ${y + r * 0.28} L${x - r} ${y} L${x - r * 0.28} ${y - r * 0.28} Z" fill="#ffd34d" stroke="${INK}" stroke-width="1.2"/>`).join('');
    case 'question':
      return [[150, 160, 26, -12], [210, 140, 20, 10], [184, 196, 18, 4]].map(([x, y, s, r]) =>
        `<text x="${x}" y="${y}" font-size="${s}" font-weight="700" fill="#7a5af8" transform="rotate(${r} ${x} ${y})">?</text>`).join('');
    case 'clock':
      return `<g transform="translate(180 242)"><circle r="20" fill="#fff" stroke="${INK}" stroke-width="2.4"/><path d="M0 0 V-12 M0 0 L9 5" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/><circle r="2" fill="${INK}"/></g>`;
    case 'lock':
      return `<g transform="translate(180 238)"><path d="M-10 -4 V-12 a10 10 0 0 1 20 0 V-4" fill="none" stroke="${INK}" stroke-width="3"/><rect x="-16" y="-5" width="32" height="26" rx="5" fill="#ffd34d" stroke="${INK}" stroke-width="2.2"/><circle cy="6" r="3.5" fill="${INK}"/></g>`;
    case 'key':
      return `<g transform="translate(180 240) rotate(-20)"><circle cx="-12" r="10" fill="#ffd34d" stroke="${INK}" stroke-width="2.2"/><circle cx="-12" r="3.5" fill="#fff" stroke="${INK}" stroke-width="1.4"/><path d="M-2 0 H22 M14 0 V7 M20 0 V6" stroke="${INK}" stroke-width="3" stroke-linecap="round"/></g>`;
    case 'envelope':
      return `<g transform="translate(180 240)"><rect x="-20" y="-13" width="40" height="27" rx="3" fill="#fff" stroke="${INK}" stroke-width="2.2"/><path d="M-20 -13 L0 3 L20 -13" fill="none" stroke="${INK}" stroke-width="2.2"/></g>`;
    case 'cookie':
      return `<g transform="translate(180 240)"><circle r="17" fill="#e7b46a" stroke="${INK}" stroke-width="2.2"/><circle cx="-6" cy="-5" r="2.6" fill="#5a3a1a"/><circle cx="6" cy="-2" r="2.6" fill="#5a3a1a"/><circle cx="-2" cy="7" r="2.6" fill="#5a3a1a"/><circle cx="8" cy="9" r="2" fill="#5a3a1a"/></g>`;
    default:
      return '';
  }
}

function arrowSvg(x1, x2, label) {
  const y = 262, dir = Math.sign(x2 - x1), tip = x2 - dir * 2, base = tip - dir * 12;
  let s = `<line x1="${x1}" y1="${y}" x2="${base}" y2="${y}" stroke="#2f5fd0" stroke-width="3.2" stroke-linecap="round"/>`;
  s += `<path d="M${tip} ${y} L${base} ${y - 8} L${base} ${y + 8} Z" fill="#2f5fd0"/>`;
  if (label) s += `<text x="${(x1 + x2) / 2}" y="${y - 10}" text-anchor="middle" font-size="15" font-weight="700" fill="#2f5fd0">${esc(label)}</text>`;
  return s;
}

function bubble(lines, top, left, right, tailX, tailY) {
  const w = Math.min(right - left, Math.max(...lines.map(units)) * UNIT + 30);
  const h = bubbleH(lines);
  const x = Math.max(left, Math.min(right - w, tailX - w / 2));
  const bx = Math.max(x + 18, Math.min(x + w - 18, tailX));
  let s = `<path d="M${bx - 9} ${top + h - 1} L${tailX} ${tailY} L${bx + 9} ${top + h - 1}" fill="#fff" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>`;
  s += `<rect x="${x}" y="${top}" width="${w}" height="${h}" rx="16" fill="#fff" stroke="${INK}" stroke-width="2.2"/>`;
  s += `<rect x="${bx - 8}" y="${top + h - 4}" width="16" height="5" fill="#fff"/>`;
  lines.forEach((l, i) => {
    s += `<text x="${x + w / 2}" y="${top + 9 + (i + 1) * LH - 5}" text-anchor="middle" font-size="${FS}" font-weight="700" fill="${INK}">${esc(l)}</text>`;
  });
  return { svg: s, h };
}

function narrationBox(text, top) {
  const lines = sayLines(text, NUNITS).slice(0, NMAX_LINES);
  const h = narrationH(lines);
  let s = `<rect x="10" y="${top}" width="${PW - 20}" height="${h}" rx="3" fill="#fff6d6" stroke="${INK}" stroke-width="1.8"/>`;
  lines.forEach((l, i) => { s += `<text x="20" y="${top + 6 + (i + 1) * NLH - 4}" font-size="${NFS}" fill="${INK}">${esc(l)}</text>`; });
  return { svg: s, h };
}

export function panelSvg(p, n) {
  const cast = castOf(p);
  const xs = SPOTS[cast.length] || SPOTS[2];
  let s = `<rect width="${PW}" height="${PH}" fill="#fffdf8"/>`;
  // Captions are printed as written; number them in the script if you want numbers.
  if (p.caption) s += `<text x="12" y="24" font-size="16" fill="#555" font-weight="700">${esc(p.caption)}</text>`;
  // Small props share the gap between the characters; scattered ones (papers, sparkles, question) stay put.
  const small = (p.props || []).filter((x) => SMALL_PROPS.has(x));
  for (const pr of p.props || []) {
    const i = small.indexOf(pr);
    // With one character in the middle, small props move to its right.
    const dx = i === -1 ? 0 : (i - (small.length - 1) / 2) * 50 + (cast.length === 1 ? 105 : 0);
    // An arrow runs along the bottom, so small props move up out of its way.
    const dy = i !== -1 && p.arrow ? -44 : 0;
    s += dx || dy ? `<g transform="translate(${dx} ${dy})">${prop(pr)}</g>` : prop(pr);
  }
  cast.forEach((c, i) => { s += character(c.who, xs[i], c.mood || 'flat'); });
  if (p.arrow) {
    const f = resolveRef(p.arrow.from, cast), t = resolveRef(p.arrow.to, cast);
    if (f !== -1 && t !== -1 && f !== t) {
      const dir = Math.sign(xs[t] - xs[f]);
      s += arrowSvg(xs[f] + dir * 38, xs[t] - dir * 38, p.arrow.label);
    }
  }
  cast.forEach((c, i) => { if (c.name) s += nameTag(c.name, xs[i]); });
  let top = 36;
  if (p.narration) {
    const nb = narrationBox(p.narration, 32);
    s += nb.svg;
    top = 32 + nb.h + 8;
  }
  for (const { c, i } of speakers(p, cast)) {
    const lines = sayLines(c.say);
    const x = xs[i];
    const left = cast.length === 2 && i === 0 ? 8 : cast.length === 3 && i === 0 ? 8 : 8;
    const right = cast.length === 2 && i === 0 ? 236 : PW - 8;
    const minLeft = cast.length === 2 && i === 1 ? 124 : left;
    const b = bubble(lines, top, minLeft, right, x + (x < PW / 2 ? 12 : x > PW / 2 ? -10 : 0), HEAD_TOP - (c.who === 'ai' ? 8 : 0));
    s += b.svg;
    top += b.h + 8;
  }
  return s;
}

export function render(script, layout = 'grid', opts = {}) {
  const errs = validate(script);
  const fontName = opts.font || script.font || 'clean';
  if (!FONTS[fontName]) errs.push(`font must be one of ${Object.keys(FONTS).join(', ')}.`);
  if (errs.length) throw Object.assign(new Error(`The script has problems:\n- ${errs.join('\n- ')}`), { problems: errs });
  if (!LAYOUTS.includes(layout)) throw new Error(`Layout must be one of ${LAYOUTS.join(', ')}.`);
  const font = FONTS[fontName];
  FS = font.size;
  const n = script.panels.length;
  const gridCols = n <= 3 ? n : n === 4 ? 2 : n <= 6 ? 3 : 4;
  const cols = layout === 'strip' ? n : layout === 'column' ? 1 : gridCols;
  const rows = Math.ceil(n / cols);
  const gap = 14, pad = 20, titleH = script.title ? 46 : 0, footH = 26;
  const W = pad * 2 + cols * PW + (cols - 1) * gap;
  const H = pad * 2 + titleH + rows * PH + (rows - 1) * gap + footH;
  let body = '';
  script.panels.forEach((p, i) => {
    const x = pad + (i % cols) * (PW + gap);
    const y = pad + titleH + Math.floor(i / cols) * (PH + gap);
    body += `<g transform="translate(${x} ${y})"><clipPath id="p${i}"><rect width="${PW}" height="${PH}" rx="4"/></clipPath><g clip-path="url(#p${i})">${panelSvg(p, i + 1)}</g><rect width="${PW}" height="${PH}" rx="4" fill="none" stroke="${INK}" stroke-width="3"/></g>`;
  });
  const title = script.title ? `<text x="${W / 2}" y="${pad + 30}" text-anchor="middle" font-size="28" font-weight="700" fill="${INK}">${esc(script.title)}</text>` : '';
  const foot = `<text x="${W - pad}" y="${H - 12}" text-anchor="end" font-size="13" fill="#8a8a8a">${esc(script.credit || 'drawn with sessiontoon')}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${font.family}">
<rect width="${W}" height="${H}" fill="#ffffff"/>
${title}${body}${foot}
</svg>
`;
}

const HELP = `sessiontoon render: draw a comic from a script

Usage:
  node render.mjs <script.json> [--out comic.svg] [--layout grid|strip|column] [--font clean|hand]

grid: rows of 2 to 4 (default), strip: one row (for X/Twitter), column: one column (for phones).
clean: bold system font, easiest to read (default). hand: handwritten look where the font is installed.
The script format is in references/script-format.md. Problems are listed panel by panel.`;

function main() {
  const args = process.argv.slice(2);
  if (!args.length || args.includes('-h') || args.includes('--help')) return console.log(HELP);
  const file = args.find((a, i) => !a.startsWith('--') && !['--out', '--layout', '--font'].includes(args[i - 1]));
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  let script;
  try { script = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`Cannot read ${file}: ${e.message}`); process.exit(2); }
  let svg;
  try { svg = render(script, opt('--layout', 'grid'), { font: opt('--font', undefined) }); } catch (e) { console.error(e.message); process.exit(1); }
  const out = opt('--out', 'comic.svg');
  fs.writeFileSync(out, svg);
  console.log(`Drew ${script.panels.length} panels to ${out}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) main();
