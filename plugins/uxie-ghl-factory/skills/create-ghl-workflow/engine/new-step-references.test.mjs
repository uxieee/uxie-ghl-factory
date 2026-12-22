// bl-1571: a new calculation that reads {{math_operation.1.result}} was stored with {{math_operation.3.result}}, its own number, and the
// answer was "saved" without a warning. The step is compiled alone, so it is number 1 there; the edit took that 1 for the number of a
// copied step and moved every reference to it. A number that nobody wrote on a step says nothing about what a reference means.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from './edit-driver.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const catalog = loadCatalog();
const run = (T, ops, extra = {}) => { const warnings = []; const r = applyOps(structuredClone(T), ops, { idGen: makeSeededIdGen('z'), stepIndexCounter: extra.counter ?? {},
  ctx: { loc: 'L', cid: 'C', uid: 'U', companyAge: 0, idGen: makeSeededIdGen('c'), catalog, warn: (m) => warnings.push(String(m)), ...extra.ctx } });
  const get = (name) => r.templates.find((t) => t.name === name); return { ...r, warnings, get, unclear: warnings.filter((w) => w.startsWith('STEP_NUMBER_UNCLEAR')) }; };
const FIELD = 'field-rooms', math1 = '{{math_operation.1.result}}', math = (n) => `{{math_operation.${n}.result}}`;
const sum = (from) => ({ selectField: from, selectFieldtype: 'numerical', operators: [{ operator: 'add', value: 1 }] });
const calc = (name, from, more = {}) => ({ ref: name, kind: 'action', type: 'math_operation', name, attributes: sum(from), ...more });
const code = (name, text, more = {}) => ({ ref: name, kind: 'action', type: 'custom_code', name, attributes: { language: 'javascript', code: text, output: { x: 1 } }, ...more });
const note = (name, text) => ({ ref: name, kind: 'action', type: 'add_notes', name, attributes: { html: text } });
/** Stored steps in one line, each [id, type, name, number, attributes]. */
const line = (...rows) => rows.map(([id, type, name, stepIndex, attributes], i) => ({ id, type, name, ...(stepIndex === null ? {} : { stepIndex }), order: i, attributes, next: rows[i + 1]?.[0] ?? null, ...(i ? { parentKey: rows[i - 1][0] } : {}) }));
const HEAD = ['s1', 'add_contact_tag', 'Head', null, { tags: ['a'] }];
const two = () => line(HEAD, ['m1', 'math_operation', 'First', 1, sum(FIELD)], ['m2', 'math_operation', 'Second', 2, sum(math1)]);
const reads = (t) => t.attributes.selectField;

test('bl-1571: a new calculation reads the step that it names, not itself', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', step: calc('Third', math1) }]);
  assert.equal(r.get('Third').stepIndex, 3); assert.equal(reads(r.get('Third')), math1); assert.deepEqual(r.warnings, []);
});

// Every kind that has a number: a new step that names number 1 of its own kind.
const NEW = {
  math_operation: (tag) => sum(tag), custom_code: (tag) => ({ language: 'javascript', code: `return {a: "${tag}"}`, output: { x: 1 } }),
  custom_webhook: (tag) => ({ url: 'https://example.com/hook', method: 'POST', event: 'CUSTOM', body: tag }), chatgpt: (tag) => ({ promptText: tag, actionType: 'custom', model: 'gpt-4o', temperature: 0.2, event: 'chatgpt' }),
  ai_agent: (tag) => ({ prompt: tag }), 'task-notification': (tag) => ({ title: tag, body: tag }), ivr_gather: (tag) => ({ text: tag }), slack_message: (tag) => ({ text: tag }),
  ivr_connect_call: (tag) => ({ text: tag }), ivr_collect_voicemail: (tag) => ({ text: tag }), google_sheets: (tag) => ({ worksheet: tag }), text_formatter: (tag) => ({ field: tag }),
  datetime_formatter: (tag) => ({ format: tag }), number_formatter: (tag) => ({ action: tag }), array_functions: (tag) => ({ action: tag }), workflow_ai_generate_image: (tag) => ({ prompt: tag, model: 'm' }),
  appointment_booking: (tag) => ({ startDateTime: tag }), find_or_create_contact: (tag) => ({ emailAddress: tag }), conversationai_objective: (tag) => ({ objective: tag }), copy_contact_to_subaccount: (tag) => ({ type: tag }),
};
const NS = { google_sheets: 'sheet', 'task-notification': '[task-notification]' }, OUT = { custom_code: 'output.x', custom_webhook: 'response', chatgpt: 'response', ai_agent: 'response', google_sheets: 'A', 'task-notification': 'title' };
const tagOf = (type, n) => `{{${NS[type] ?? type}.${n}.${OUT[type] ?? 'result'}}}`;
test('every numbered kind: a new step that names number 1 keeps number 1', async (t) => {
  const { REQUIRES_STEP_INDEX, STEP_INDEX_RETAINED } = await import('./ir.mjs'); const { settleNewReferences } = await import('./step-numbers.mjs');
  assert.deepEqual([...REQUIRES_STEP_INDEX, ...STEP_INDEX_RETAINED].filter((k) => !NEW[k]), [], 'a numbered kind has no row here');
  for (const [type, attrs] of Object.entries(NEW)) await t.test(type, () => {
    const T = line(HEAD, ['a', type, 'First', 1, {}], ['b', type, 'New', 2, attrs(tagOf(type, 1))]);
    const out = settleNewReferences(T, new Map([['b', { number: 1, copy: false }]]));
    assert.deepEqual(out.templates[2].attributes, attrs(tagOf(type, 1)));
    // A copied pair: number 5 of the piece is number 2 here.
    const pair = settleNewReferences(line(HEAD, ['a', type, 'A', 2, {}], ['b', type, 'B', 3, attrs(tagOf(type, 5))]), new Map([['a', { number: 5, copy: true }], ['b', { number: 6, copy: true }]]));
    assert.deepEqual(pair.templates[2].attributes, attrs(tagOf(type, 2))); assert.deepEqual(pair.changed, ['b']);
  });
});
for (const type of ['custom_code', 'custom_webhook', 'ai_agent', 'chatgpt', 'task-notification']) test(`through the edit: a new ${type} that names number 1 keeps number 1`, () => {
  const T = line(HEAD, ['a', type, 'First', 1, NEW[type]('x')]); const r = run(T, [{ op: 'insertAfter', afterId: 'a', step: { ref: 'n', kind: 'action', type, name: 'New', attributes: NEW[type](tagOf(type, 1)) } }], { ctx: { strictMergeTags: false, skipRequiredFields: true, enforceRequired: false } });
  assert.equal(r.get('New').stepIndex, 2); assert.ok(JSON.stringify(r.get('New').attributes).includes(tagOf(type, 1)), JSON.stringify(r.get('New').attributes));
});

test('a new step of another kind reads the old calculation, also when a new calculation goes in with it', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', step: calc('Third', FIELD) }, { op: 'insertAfter', afterId: 's1', step: code('Code', `return {a: ${math1}}`) }]);
  assert.match(r.get('Code').attributes.code, /math_operation\.1\.result/); assert.deepEqual(r.unclear, []);
});
test('before the step that is read: the number stays, and the calculation does not read itself', () => {
  const r = run(two(), [{ op: 'insertBefore', beforeId: 'm1', step: calc('Zero', math1) }]); assert.equal(reads(r.get('Zero')), math1); assert.equal(r.get('Zero').stepIndex, 3); assert.equal(r.get('First').stepIndex, 1);
});
test('a branch: a new calculation in it, by appendToBranch and in a new If/Else', () => {
  const gate = { ref: 'g', kind: 'if_else', name: 'G', branches: [{ ref: 'gy', name: 'yes', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'email', conditionOperator: 'has_value' }], then: [calc('Inside', math1)] }, { ref: 'gn', name: 'no', else: true, then: [] }] };
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', step: gate }, { op: 'appendToBranch', branchRef: 'gn', step: calc('Later', math(2)) }]);
  assert.equal(reads(r.get('Inside')), math1); assert.equal(reads(r.get('Later')), math(2)); assert.deepEqual(r.unclear, []);
});
test('several new steps name the numbers of the workflow, also the number that a new step gets', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', steps: [calc('A', math(2)), calc('B', math(3)), calc('C', math(3))] }]);
  assert.deepEqual(['A', 'B', 'C'].map((n) => [r.get(n).stepIndex, reads(r.get(n))]), [[3, math(2)], [4, math(3)], [5, math(3)]]); assert.deepEqual(r.warnings, []);
});
test('the same inside one new If/Else: number 3 is the first new step, not the third', () => {
  const then = [calc('A', FIELD), calc('B', FIELD), calc('C', math(3)), calc('D', math(3))];
  const gate = { ref: 'g', kind: 'if_else', name: 'G', branches: [{ ref: 'gy', name: 'yes', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'email', conditionOperator: 'has_value' }], then }, { ref: 'gn', name: 'no', else: true, then: [] }] };
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', step: gate }]);
  assert.deepEqual(['A', 'B', 'C', 'D'].map((n) => r.get(n).stepIndex), [3, 4, 5, 6]); assert.equal(reads(r.get('C')), math(3)); assert.equal(reads(r.get('D')), math(3)); assert.deepEqual(r.warnings, []);
});
test('a retype to a calculation reads the step that it names', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', step: note('Note', 'x') }, { op: 'retypeStep', stepId: 's1', step: { type: 'math_operation', name: 'Head', attributes: sum(math(2)) } }]);
  assert.equal(r.get('Head').stepIndex, 3); assert.equal(reads(r.get('Head')), math(2));
});

// ── two readings: the workflow has that number, and a new step before it could be meant too. The number stays, and the answer says it ──
test('a new step that stands behind another new one and names number 1: the old step 1, and the answer names both', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', steps: [calc('A', FIELD), calc('B', math1)] }]);
  assert.equal(reads(r.get('B')), math1); assert.equal(r.unclear.length, 1, r.warnings.join('\n')); assert.match(r.unclear[0], /'B' reads number 1 of math_operation.*'First'.*'A'.*number 3/s);
});
test('the same number twice in one step is told once; a step that has no stored number is not told as another one', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', steps: [calc('A', FIELD), code('B', `return [${math1}, ${math1}]`)] }]); assert.equal(r.unclear.length, 1);
  const T = line(HEAD, ['c', 'custom_code', 'Old', null, { language: 'javascript', code: 'return {x: 1}', output: { x: 1 } }]);
  assert.deepEqual(run(T, [{ op: 'insertAfter', afterId: 'c', steps: [code('A', 'return {x: 2}'), code('B', 'return [{{custom_code.1.output.x}}]')] }]).unclear, [], 'the new A has number 1 itself');
});
test('no step has that number, and it is not clear which new step is meant: the number stays, and the check of outputs says that nothing answers', () => {
  const T = line(HEAD, ['m2', 'math_operation', 'Second', 2, sum(FIELD)]); const lost = (r) => r.warnings.filter((w) => /no math_operation step answers to 1/.test(w)).length;
  const behind = run(T, [{ op: 'insertAfter', afterId: 'm2', steps: [calc('A', FIELD), calc('B', FIELD), calc('C', math1)] }]); assert.equal(reads(behind.get('C')), math1); assert.equal(lost(behind), 1);
  const apart = run(T, [{ op: 'insertAfter', afterId: 's1', step: calc('A', FIELD) }, { op: 'insertAfter', afterId: 'm2', step: code('B', `return ${math1}`) }]); assert.match(apart.get('B').attributes.code, /math_operation\.1\./); assert.equal(lost(apart), 1);
  const alone = run(T, [{ op: 'insertAfter', afterId: 'm2', step: calc('A', math1) }]); assert.equal(reads(alone.get('A')), math1); assert.equal(lost(alone), 1);
});
test('no step of the workflow has that number: then only the new step can be meant, and the reference follows it', () => {
  const T = line(HEAD, ['m2', 'math_operation', 'Second', 2, sum(FIELD)]);
  const r = run(T, [{ op: 'insertAfter', afterId: 'm2', steps: [calc('A', FIELD), calc('B', math1)] }]); assert.equal(r.get('A').stepIndex, 3); assert.equal(reads(r.get('B')), math(3)); assert.deepEqual(r.warnings, []);
});

// ── a copy: the author wrote the number that the step had in its own workflow ──
test('a copied piece: a reference to a step of the piece moves with it; one to a step outside stays', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', steps: [calc('A', FIELD, { stepIndex: 1 }), calc('B', math1, { stepIndex: 2 }), calc('C', math(2), { stepIndex: 5 })] }]);
  assert.equal(reads(r.get('B')), math(3)); assert.equal(reads(r.get('C')), math(4)); assert.deepEqual(r.unclear, []);
});
test('one copied step that names number 1 and was number 1 or 2 itself: the old step 1', () => {
  for (const stepIndex of [1, 2]) { const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', step: calc('A', math1, { stepIndex }) }]); assert.equal(reads(r.get('A')), math1, `came with ${stepIndex}`); assert.equal(r.get('A').stepIndex, 3); }
});
test('a copied step does not read a later step of its piece: the old step stays, and the answer names both', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', steps: [calc('A', math(2), { stepIndex: 1 }), calc('B', FIELD, { stepIndex: 2 })] }]);
  assert.equal(reads(r.get('A')), math(2)); assert.equal(r.unclear.length, 1); assert.match(r.unclear[0], /'A' reads number 2.*'Second'.*'B'/s);
});
test('a new step before a copied one is not what the copy names', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', steps: [calc('A', FIELD), calc('B', math1, { stepIndex: 2 })] }]); assert.equal(reads(r.get('B')), math1); assert.match(r.unclear[0] ?? '', /'First'.*'A'/s);
});
test('a new step behind a copied one, and the number that it names would be its own: the copied step', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', steps: [calc('A', FIELD, { stepIndex: 4 }), calc('B', math(4))] }]); assert.equal(r.get('B').stepIndex, 4); assert.equal(reads(r.get('B')), math(3));
});
test('a copied step that named itself, as in a loop, still does; one that the workflow answers does not', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', step: calc('A', math(7), { stepIndex: 7 }) }]); assert.equal(reads(r.get('A')), math(3)); assert.ok(r.warnings.some((w) => /its own number/.test(w)));
});
test('two copies at two places, and the workflow has no such number: the reference follows the other copy', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 's1', step: calc('A', FIELD, { stepIndex: 6 }) }, { op: 'insertAfter', afterId: 'm2', step: calc('B', math(6), { stepIndex: 7 }) }]); assert.equal(reads(r.get('B')), math(3));
  const fresh = run(line(HEAD, ['m2', 'math_operation', 'Second', 2, sum(FIELD)]), [{ op: 'insertAfter', afterId: 's1', step: calc('A', FIELD) }, { op: 'insertAfter', afterId: 'm2', step: calc('B', math1, { stepIndex: 7 }) }]); assert.equal(reads(fresh.get('B')), math1, 'a new step elsewhere is not what a copy names');
});
test('a marketplace action: the references of a copied piece go by the namespace of its app', () => {
  const ctx = { marketplace: { get: (type) => (type === 'custom_code' ? { key: type, customVarPrefix: 'My_App' } : undefined) } };
  const r = run(line(HEAD, ['c', 'custom_code', 'Old', 1, { language: 'javascript', code: 'x', output: { x: 1 } }]), [{ op: 'insertAfter', afterId: 'c', steps: [code('A', 'x', { stepIndex: 1 }), code('B', 'return {{My_App.1.x}}', { stepIndex: 2 })] }], { ctx }); assert.match(r.get('B').attributes.code, /\{\{My_App\.2\.x\}\}/);
});
test('two copies at two places are two pieces: the reference stays', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 's1', step: calc('A', FIELD, { stepIndex: 1 }) }, { op: 'insertAfter', afterId: 'm2', step: calc('B', math1, { stepIndex: 2 }) }]); assert.equal(reads(r.get('B')), math1);
});
test('a copied piece with an If/Else and other steps: a number that only the piece has moves in conditions, Sheets and task tags too', () => {
  const T = line(HEAD); const cond = { conditionType: 'math_operation', conditionSubType: '4.result', conditionOperator: '>', conditionValue: '5' };
  const gate = { ref: 'g', kind: 'if_else', name: 'G', branches: [{ ref: 'gy', name: 'yes', conditions: [cond], then: [note('Tell', `${math(4)} {{[task-notification].7.title}}`)] }, { ref: 'gn', name: 'no', else: true, then: [] }] };
  const r = run(T, [{ op: 'insertAfter', afterId: 's1', steps: [calc('A', FIELD, { stepIndex: 4 }), { ref: 't', kind: 'action', type: 'task-notification', name: 'Task', stepIndex: 7, attributes: { title: 'x', body: 'y' } }, gate] }]);
  assert.equal(r.get('A').stepIndex, 1); assert.equal(r.get('G').attributes.branches[0].segments[0].conditions[0].conditionSubType, '1.result'); assert.match(r.get('Tell').attributes.html, /math_operation\.1\.result.*\[task-notification\]\.1\.title/); assert.deepEqual(r.warnings.filter((w) => /step output/.test(w)), []);
});
test('a copied step inside a branch keeps its written number without a ref too', () => {
  const inside = [calc('A', FIELD, { stepIndex: 1, ref: undefined }), calc('B', math1, { stepIndex: 2, ref: undefined })];
  const gate = { ref: 'g', kind: 'if_else', name: 'G', branches: [{ ref: 'gy', name: 'yes', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'email', conditionOperator: 'has_value' }], then: inside }, { ref: 'gn', name: 'no', else: true, then: [] }] };
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', step: gate }]); assert.equal(reads(r.get('B')), math(3)); assert.deepEqual(r.unclear, []);
});
test('duplicateStep: the copy reads what the original reads, whatever else goes in', () => {
  const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', step: calc('A', FIELD, { stepIndex: 1 }) }, { op: 'duplicateStep', stepId: 'm2', afterId: 'A' }]);
  const copy = r.templates.filter((t) => t.name === 'Second').find((t) => t.id !== 'm2'); assert.equal(reads(copy), math1); assert.ok(copy.stepIndex > 2);
});

test('a calculation that names its own number gets a warning, in an edit and in a build', async () => {
  const own = (w) => w.filter((m) => /its own number/.test(m)); const r = run(two(), [{ op: 'insertAfter', afterId: 'm2', step: calc('Third', math(3)) }]); assert.equal(own(r.warnings).length, 1, r.warnings.join('\n')); assert.match(own(r.warnings)[0], /'Third'/);
  const { compile } = await import('./compiler.mjs'); const warnings = [];
  compile({ name: 'x', triggers: [], graph: [calc('A', FIELD), calc('B', math(2))] }, { loc: 'L', cid: 'C', uid: 'U', companyAge: 0, idGen: makeSeededIdGen('c'), catalog, warn: (m) => warnings.push(String(m)) }); assert.equal(own(warnings).length, 1, warnings.join('\n'));
  const old = line(HEAD, ['a', 'math_operation', 'One', null, sum(FIELD)], ['b', 'math_operation', 'Two', null, sum('{{math_operation.0.result}}')]);
  assert.deepEqual(own(run(old, [{ op: 'modifyStep', stepId: 'b', attrPatch: { selectField: '{{math_operation.0.result}}' } }]).warnings), [], 'steps without a number share 0');
  const code1 = (name, text) => ['custom_code', name, null, { language: 'javascript', code: text, output: { x: 1 } }], tag = 'return {{custom_code.1.output.x}}';
  const same = (row) => own(run(line(HEAD, ...row), [{ op: 'modifyStep', stepId: 'b', attrPatch: { code: tag } }]).warnings);
  assert.deepEqual(same([['b', ...code1('Two', 'x')]]), [], 'nobody knows the number of a stored step that has none');
  assert.deepEqual(same([['b', 'custom_code', 'Two', 1, code1('', 'x')[3]], ['a', 'custom_code', 'One', 1, code1('', 'x')[3]]]), [], 'another step has the same number');
});

// Random workflows and edits. What a reference means is settled first, by step; then the stored number must name that step.
test('random edits: every reference names the step that it was written for', () => {
  let x = 7; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }, pick = (list) => list[Math.floor(rnd() * list.length)], some = (n) => Math.floor(rnd() * n);
  const KIND = { math_operation: (n) => `{{math_operation.${n}.result}}`, custom_code: (n) => `{{custom_code.${n}.output.x}}` }, kinds = Object.keys(KIND);
  const step = (name, type, tags, more) => (type === 'math_operation' ? calc(name, tags[0] ?? FIELD, more) : type === 'custom_code' ? code(name, `return [${tags.join(' ')}]`, more) : note(name, tags.join(' ') || 'x'));
  const count = { read: 0, piece: 0 };
  for (let round = 0; round < 400; round += 1) {
    const high = { math_operation: 0, custom_code: 0 };
    const T = line(HEAD, ...Array.from({ length: 2 + some(5) }, (_, i) => { const type = pick(kinds); high[type] += 1 + (rnd() < 0.2 ? 1 : 0); return [`t${i}`, type, `t${i}`, high[type], type === 'math_operation' ? sum(FIELD) : { language: 'javascript', code: 'return {x: 1}', output: { x: 1 } }]; }));
    const numbered = T.filter((t) => t.stepIndex), copied = rnd() < 0.5, from = { math_operation: some(4), custom_code: some(4) }, next = { ...high }, piece = [], meant = [];
    for (let i = 0, n = 1 + some(4); i < n; i += 1) {
      const type = rnd() < 0.8 ? pick(kinds) : 'note', name = `n${i}`; const refs = [];
      if (rnd() < 0.8) {
        const inner = piece.filter((p) => KIND[p.type]); const taken = (t) => copied && piece.some((p) => p.type === t.type && p.number === t.stepIndex);   // in a copy, such a number names the piece
        const own = (t) => copied && t.type === type && t.stepIndex === from[type] + 1;
        if (inner.length && rnd() < 0.5 && (copied ? type !== 'note' : true)) { const p = pick(inner); refs.push(KIND[p.type](copied ? p.number : p.final)); meant.push([name, p.name]); count.piece += 1; } else { const t = pick(numbered); if (!taken(t) && !own(t)) { refs.push(KIND[t.type](t.stepIndex)); meant.push([name, t.name]); } }
      }
      const p = { name, type }; if (KIND[type]) { p.number = from[type] += 1; p.final = next[type] += 1; }
      piece.push({ ...p, step: step(name, type, refs, copied && p.number ? { stepIndex: p.number } : {}) });
    }
    const list = piece.map((p) => p.step), at = pick(T).id;
    const gate = { ref: 'g', kind: 'if_else', name: 'G', branches: [{ ref: 'gy', name: 'yes', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'email', conditionOperator: 'has_value' }], then: list }, { ref: 'gn', name: 'no', else: true, then: [] }] };
    const ops = [rnd() < 0.4 ? { op: 'insertAfter', afterId: at, step: gate, attachTailTo: 'no' } : { op: 'insertAfter', afterId: at, steps: list }];
    if (rnd() < 0.4) { const t = pick(numbered); ops.push({ op: 'insertAfter', afterId: 's1', step: note('Extra', KIND[t.type](t.stepIndex)) }); meant.push(['Extra', t.name]); }
    if (rnd() < 0.3 && (copied || at !== T.at(-1).id)) ops.push({ op: 'duplicateStep', stepId: pick(numbered).id, afterId: T.at(-1).id });
    const r = run(T, ops);
    for (const [reader, target] of meant) {
      const [, type, n] = /\{\{(\w+)\.(\d+)\./.exec(JSON.stringify(r.get(reader).attributes)); count.read += 1;
      const is = r.templates.filter((t) => t.type === type && t.stepIndex === Number(n)).map((t) => t.name); assert.deepEqual(is, [target], `round ${round}: '${reader}' was written for '${target}'\n${JSON.stringify(ops)}\n${JSON.stringify(T.map((t) => [t.name, t.type, t.stepIndex]))}`);
    }
    for (const t of T) assert.deepEqual(r.templates.find((k) => k.id === t.id).attributes, t.attributes);
  }
  assert.ok(count.read > 400 && count.piece > 100, JSON.stringify(count));
});
