import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { excerpt, findMoments, parseArgs, scoreConversation, signalsOf } from '../skills/sessiontoon/scripts/moments.mjs';
import { balancedWrap, castOf, render, units, validate, wrap } from '../skills/sessiontoon/scripts/render.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'toon-'));
const SCRIPTS = new URL('../skills/sessiontoon/scripts/', import.meta.url).pathname;
const m = (role, text, min = 0) => ({ role, text, ts: Date.UTC(2026, 10, 1, 9, min) });

test('signals in Korean and English', () => {
  assert.deepEqual(signalsOf('아니 그게 아니고 왜 안돼?', 'user').sort(), ['correction', 'frustration']);
  assert.deepEqual(signalsOf("No, that's still not working", 'user').sort(), ['correction', 'frustration']);
  assert.deepEqual(signalsOf('확실한 거 맞아?', 'user'), ['doubt']);
  assert.deepEqual(signalsOf('됐다!! 최고', 'user').sort(), ['emotion', 'win']);
  assert.deepEqual(signalsOf('맞아요, 제가 잘못 말했어요.', 'assistant'), ['apology']);
  assert.deepEqual(signalsOf('You are right, my mistake.', 'assistant'), ['apology']);
  assert.deepEqual(signalsOf('진행해줘', 'user'), []);
  assert.deepEqual(signalsOf('아니요라고 쓰면 안 돼요', 'assistant'), [], 'user words do not count for the assistant');
});

test('a conversation with trouble and a fix scores higher than one with trouble only', () => {
  const arc = scoreConversation([m('user', '이거 만들어줘'), m('assistant', '완료'), m('user', '아니 왜 안돼?'), m('assistant', '죄송해요, 제가 빠뜨렸어요. 고쳤습니다.'), m('user', '됐다!')]);
  const flat = scoreConversation([m('user', '이거 만들어줘'), m('assistant', '완료'), m('user', '아니 왜 안돼?'), m('assistant', '확인할게요')]);
  assert.equal(arc.arc, true);
  assert.equal(flat.arc, false);
  assert.ok(arc.score > flat.score);
  assert.equal(arc.peak.index, 2);
});

test('excerpt keeps the turns around the peak, shortened and masked', () => {
  const msgs = [m('user', 'a'), m('assistant', 'b'), m('user', 'mail me at x@y.com ' + '긴 글 '.repeat(100)), m('assistant', 'c')];
  const ex = excerpt(msgs, 2, { before: 1, after: 1 });
  assert.deepEqual(ex.map((t) => t.role), ['ai', 'me', 'ai']);
  assert.ok(ex[1].text.includes('[email]') && !ex[1].text.includes('x@y.com'));
  assert.ok(ex[1].text.length < 300);
});

function fixtureLogs() {
  const root = tmp();
  const proj = path.join(root, '-Users-someone-shop');
  fs.mkdirSync(proj, { recursive: true });
  const at = (min) => new Date(Date.UTC(2026, 10, 20, 9, min)).toISOString();
  const u = (id, min, text, extra = {}) => ({ type: 'user', uuid: id, timestamp: at(min), entrypoint: 'cli', cwd: '/Users/someone/shop', turnOrigin: 'human', message: { content: text }, ...extra });
  const a = (id, min, text) => ({ type: 'assistant', uuid: id, timestamp: at(min), message: { content: [{ type: 'text', text }] } });
  fs.writeFileSync(path.join(proj, 's1.jsonl'), [
    u('1', 0, '썸네일 만들어줘'), a('2', 1, '만들었습니다!'),
    u('3', 2, '아니 왜 배지가 없어?'), a('4', 3, '죄송해요, 제가 빠뜨렸어요.'),
    u('5', 4, '됐다! 고마워'),
  ].map((l) => JSON.stringify(l)).join('\n'));
  fs.writeFileSync(path.join(proj, 's2.jsonl'), [
    JSON.stringify({ type: 'user', uuid: 'x', timestamp: at(0), entrypoint: 'sdk-cli', message: { content: '아니 왜 안돼' } }),
    JSON.stringify({ type: 'user', uuid: 'y', timestamp: at(1), entrypoint: 'sdk-cli', message: { content: '또 에러' } }),
  ].join('\n'));
  return root;
}

test('findMoments picks the human conversation with an arc and labels the project', () => {
  const res = findMoments(parseArgs(['--claude-code', fixtureLogs(), '--today', '2026-11-25', '--days', '30']));
  assert.equal(res.candidates.length, 1);
  const c = res.candidates[0];
  assert.equal(c.project, 'shop');
  assert.equal(c.arc, true);
  assert.ok(c.signals.includes('correction') && c.signals.includes('apology') && c.signals.includes('win'));
});

test('units and wrapping treat Korean as wide and never split a short word', () => {
  assert.equal(units('가나다'), 3);
  assert.equal(units('abcd'), 2.2);
  assert.deepEqual(balancedWrap('그럼 차트 20개 가져와 봐'), ['그럼 차트 20개', '가져와 봐']);
  for (const line of wrap('Why did you put the prices first? That makes no sense', 11.5)) assert.ok(units(line) <= 11.5);
  assert.deepEqual(wrap('가'.repeat(30), 10).map((l) => [...l].length), [10, 10, 10]);
});

const good = () => ({
  title: '그래서, 테스트는 해 봤어?',
  panels: [
    { caption: '배포 전', props: ['chart'], first: 'ai', ai: { mood: 'proud', say: '다 고쳤습니다!' }, me: { mood: 'thinking' } },
    { me: { mood: 'surprised', say: '테스트는 돌려 봤어?' }, ai: { mood: 'sweat', say: '솔직히… 아직이요' } },
    { me: { mood: 'flat', say: '돌려 보고 말해 줘' }, ai: { mood: 'thinking', say: '네' } },
    { props: ['check', 'sparkles'], ai: { mood: 'proud', say: '됐어요!' }, me: { mood: 'happy', say: '오' } },
  ],
});

test('validate accepts a good script and names each problem', () => {
  assert.deepEqual(validate(good()), []);
  const bad = good();
  bad.panels[0].ai.mood = 'ecstatic';
  bad.panels[1].props = ['dragon'];
  bad.panels[2].me.say = '가'.repeat(60);
  bad.panels[3].ai.say = '연락은 boss@company.com 으로';
  bad.panels[3].first = 'robot';
  const errs = validate(bad).join('\n');
  assert.match(errs, /panel 1: ai.mood "ecstatic"/);
  assert.match(errs, /panel 2: prop "dragon"/);
  assert.match(errs, /panel 3: me's line needs \d lines/);
  assert.match(errs, /panel 4 ai: looks like it contains an email/);
  assert.match(errs, /panel 4: "first" must be/);
  assert.match(validate({ panels: [] }).join(), /1 to 8 panels/);
});

test('render draws every line, escapes text, and supports three layouts', () => {
  const s = good();
  s.panels[2].me.say = '<b> & "따옴표"';
  const svg = render(s);
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  for (const t of ['다 고쳤습니다!', '테스트는 돌려 봤어?', '&lt;b&gt; &amp; &quot;따옴표&quot;', 'drawn with sessiontoon']) assert.ok(svg.includes(t), t);
  assert.ok(!svg.includes('<b>'));
  const size = (x) => x.match(/viewBox="0 0 (\d+) (\d+)"/).slice(1).map(Number);
  const [gw, gh] = size(svg), [sw, sh] = size(render(good(), 'strip')), [cw, ch] = size(render(good(), 'column'));
  assert.ok(sw > gw && sh < gh, 'strip is wide and short');
  assert.ok(cw < gw && ch > gh, 'column is narrow and tall');
  assert.equal(render(good()), render(good()), 'same script, same drawing');
  assert.throws(() => render(good(), 'spiral'), /Layout must be/);
});

test('the render CLI exits 1 and lists problems for a bad script', () => {
  const d = tmp();
  const bad = good();
  bad.panels[0].ai.mood = 'ecstatic';
  fs.writeFileSync(path.join(d, 's.json'), JSON.stringify(bad));
  assert.throws(() => execFileSync('node', [SCRIPTS + 'render.mjs', path.join(d, 's.json'), '--out', path.join(d, 'c.svg')], { stdio: 'pipe' }),
    (e) => e.status === 1 && /ecstatic/.test(e.stderr.toString()));
  fs.writeFileSync(path.join(d, 'ok.json'), JSON.stringify(good()));
  execFileSync('node', [SCRIPTS + 'render.mjs', path.join(d, 'ok.json'), '--out', path.join(d, 'c.svg')]);
  assert.ok(fs.readFileSync(path.join(d, 'c.svg'), 'utf8').includes('</svg>'));
});

const explainer = () => ({
  title: 'Login',
  panels: [
    { caption: 'request', narration: 'HTTPS keeps it private on the way',
      cast: [{ who: 'browser', name: 'Browser', mood: 'happy', say: 'Log me in!' }, { who: 'server', name: 'Server' }],
      arrow: { from: 'browser', to: 'server', label: 'email+pw' } },
    { cast: [{ who: 'server', name: 'Server', say: 'Same hash!' }], props: ['key'] },
    { cast: [{ who: 'person', say: 'hi' }, { who: 'db', name: 'DB' }, { who: 'cloud', name: 'API' }], arrow: { from: 1, to: 2 } },
  ],
});

test('explainer scripts: cast, names, narration and arrows are checked and drawn', () => {
  assert.deepEqual(validate(explainer()), []);
  const svg = render(explainer());
  for (const t of ['Browser', 'Server', 'email+pw', 'HTTPS keeps it private on the way', 'Same hash!', 'DB', 'API']) assert.ok(svg.includes(t), t);
  const bad = explainer();
  bad.panels[0].cast[1].who = 'toaster';
  bad.panels[0].arrow = { from: 'browser', to: 'browser' };
  bad.panels[1].narration = '가'.repeat(60);
  bad.panels[2].arrow = { from: 0, to: 1, label: '아주아주긴화살표이름' };
  bad.panels[2].cast[1].name = 'A very long database name';
  const errs = validate(bad).join('\n');
  assert.match(errs, /panel 1: character "toaster"/);
  assert.match(errs, /panel 1: arrow must go between two different characters/);
  assert.match(errs, /panel 2: narration needs 3 lines/);
  assert.match(errs, /panel 3: arrow label .* too long/);
  assert.match(errs, /panel 3: name "A very long database name" is too long/);
  assert.match(validate({ panels: [{ cast: [] }] }).join(), /1 to 3 characters/);
});

test('a full panel is refused with the line counts, and narration takes space', () => {
  const k = '가'.repeat(11);
  const full = { panels: [{ narration: `${'가'.repeat(20)} ${'가'.repeat(20)}`, cast: [{ who: 'browser', say: '가나' }, { who: 'server', say: '다라' }] }] };
  assert.match(validate(full).join(), /too tall to fit above the characters \(browser 1, server 1 line\(s\) plus narration\)/);
  assert.deepEqual(validate({ panels: [{ me: { say: `${k} ${k}` }, ai: { say: `${k} ${k}` } }] }), [], 'two 2-line bubbles fit');
});

test('old me/ai scripts map onto the cast, and up to 8 panels are allowed', () => {
  assert.deepEqual(castOf({ me: { mood: 'happy' }, ai: { say: 'x' } }).map((c) => c.who), ['me', 'ai']);
  const eight = { panels: Array.from({ length: 8 }, () => ({ cast: [{ who: 'server' }] })) };
  assert.deepEqual(validate(eight), []);
  assert.match(validate({ panels: Array.from({ length: 9 }, () => ({})) }).join(), /1 to 8 panels/);
  assert.match(render(eight), /viewBox="0 0 1522 /, '8 panels: 4 per row');
});

test('captions print as written, and arrows in a cast of three only join neighbours', () => {
  const svg = render({ panels: [{ caption: '① 요청', cast: [{ who: 'browser' }, { who: 'server' }] }] });
  assert.ok(svg.includes('>① 요청<') && !svg.includes('1. ① 요청'));
  const ends = { panels: [{ cast: [{ who: 'phone' }, { who: 'cloud' }, { who: 'server' }], arrow: { from: 0, to: 2, label: 'x' } }] };
  assert.match(validate(ends).join(), /only join neighbours/);
  const twin = { panels: [{ cast: [{ who: 'server', name: 'Bot' }, { who: 'server', name: 'Worker' }], arrow: { from: 'Bot', to: 'Worker', label: 'restart' } }] };
  assert.deepEqual(validate(twin), []);
});

test('text without spaces is evened out, and punctuation never starts a line', () => {
  assert.deepEqual(balancedWrap('この人をログインさせて!'), ['この人をログインさせて!'], 'the "!" joins its line instead of starting a new one');
  const ja = balancedWrap('HTTPSなので途中では誰にも読めません');
  assert.equal(ja.length, 2);
  assert.ok(Math.abs(units(ja[0]) - units(ja[1])) <= 2, JSON.stringify(ja));
  const zh = balancedWrap('服务器检查了密码哈希，然后返回了一个饼干。');
  assert.ok(zh.every((l) => !/^[，。]/.test(l)), JSON.stringify(zh));
  assert.deepEqual(balancedWrap('그럼 차트 20개 가져와 봐'), ['그럼 차트 20개', '가져와 봐']);
});

test('clean font by default, hand on request, unknown font refused', () => {
  const s = { panels: [{ cast: [{ who: 'server', say: 'hi' }] }] };
  assert.match(render(s), /font-family="'Pretendard','Apple SD Gothic Neo'/);
  assert.match(render(s, 'grid', { font: 'hand' }), /font-family="'Gaegu'/);
  assert.match(render({ ...s, font: 'hand' }), /font-family="'Gaegu'/);
  assert.match(render(s), /font-size="17" font-weight="700"/);
  assert.throws(() => render(s, 'grid', { font: 'comic-sans' }), /font must be one of clean, hand/);
});
