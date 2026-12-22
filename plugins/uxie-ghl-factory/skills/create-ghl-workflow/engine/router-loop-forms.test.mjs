// Settings of a Router or a Loop that were dropped, refused or doubted although they were written as our own guide says, and the advice
// of the refusals (the check of bl-1056). Each point is asked of a build and of an edit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { editCommitBody } from './edit.mjs';
import { validateDocument } from './write-validation.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const catalog = loadCatalog(); let seeds = 0;
const ctx = (warnings = []) => ({ loc: 'L', cid: 'C', uid: 'U', companyAge: 0, idGen: makeSeededIdGen(`c${seeds += 1}`), catalog, warn: (m) => warnings.push(String(m)) });
const tag = (name) => ({ kind: 'action', type: 'add_contact_tag', name, attributes: { tags: ['x'] } });
const has = (field) => ({ conditionType: 'contact_detail', conditionSubType: field, conditionOperator: 'has_value' });
const HEAD = [{ id: 'h', type: 'add_contact_tag', name: 'Head', order: 0, next: null, attributes: { tags: ['a'] } }];
const built = (step, w) => compile({ name: 'W', triggers: [], graph: [tag('Head'), step] }, ctx(w))._templates;
const edited = (step, w) => applyOps(structuredClone(HEAD), [{ op: 'appendStep', step: structuredClone(step) }], { ctx: ctx(w), idGen: makeSeededIdGen('e') }).templates;
const both = [['build', built], ['edit', edited]];
const router = (...branches) => ({ kind: 'router', name: 'R', branches: [...branches] });
const rowOf = (T, name) => T.find((t) => t.type === 'router' && t.attributes.branches).attributes.branches.find((b) => b.name === name);
const said = (run) => { try { run(); return null; } catch (e) { return e.message; } };

for (const [how, run] of both) {
  test(`${how}: conditions on the branch for everybody are refused, not dropped: the branch would run for everybody`, () => {
    for (const type of ['fallback', 'always_run']) for (const cond of [{ conditions: [has('email')] }, { segments: [{ operator: 'and', conditions: [has('email')] }] }]) {
      const text = said(() => run(router({ name: 'A', branchType: type, ...cond, then: [tag('t')] }, { name: 'B', conditions: [has('phone')], then: [] })));
      assert.match(text ?? 'accepted', /^ROUTER_CONDITIONS_UNUSED|branchType '\w+' takes no conditions/, `${type} ${JSON.stringify(cond)}`); assert.match(text, /leave branchType out/); assert.match(text, /leave the conditions out/);
    }
    for (const type of ['fallback', 'always_run']) assert.deepEqual(rowOf(run(router({ name: 'A', branchType: type, conditions: [], then: [tag('t')] }, { name: 'B', conditions: [has('phone')], then: [] })), 'A').segments, []);
  });

  test(`${how}: 'or' is never stored as 'and'`, () => {
    const two = [has('email'), has('phone')]; const op = (T) => rowOf(T, 'A').segments[0].operator;
    assert.equal(op(run(router({ name: 'A', op: 'or', conditions: two, then: [tag('t')] }))), 'or');
    assert.equal(op(run(router({ name: 'A', segments: [{ operator: 'or', conditions: two }], then: [tag('t')] }))), 'or');
    assert.equal(op(run(router({ name: 'A', operator: 'or', segments: [{ operator: 'and', conditions: two }], then: [tag('t')] }))), 'and', 'the word of the one group');
    assert.equal(op(run(router({ name: 'A', operator: 'or', segments: [{ conditions: [has('email')] }], then: [tag('t')] }))), 'and', 'one condition: nothing to join');
    const text = said(() => run(router({ name: 'A', operator: 'or', segments: [{ conditions: two }], then: [tag('t')] }))); assert.match(text ?? 'accepted', /op: 'or'/);
    assert.equal(op(run(router({ name: 'A', op: 'and', operator: 'or', segments: [{ conditions: two }], then: [tag('t')] }))), 'and', 'op is the word for the conditions');
    assert.match(said(() => run(router({ name: 'A', operator: '||', segments: [{ operator: 'and', conditions: two }, { operator: 'and', conditions: two }], then: [tag('t')] }))) ?? 'accepted', /op must be 'and' or 'or'/);
    assert.match(said(() => run(router({ name: 'A', op: 'OR', conditions: two, then: [tag('t')] }))) ?? 'accepted', /op must be 'and' or 'or'/);
    assert.match(said(() => run(router({ name: 'A', segments: [{ operator: '||', conditions: two }], then: [tag('t')] }))) ?? 'accepted', /op must be 'and' or 'or'/);
  });

  test(`${how}: the short form of a condition works in a Router as in an If/Else`, () => {
    const short = [{ conditionType: 'contact_detail', tag: 'Hot' }, { conditionType: 'contact_detail', tag: 'cold', not: true }, { conditionType: 'opportunities', stage: 'stage-1' }, { conditionType: 'trigger', conditionValue: 'trg-1' }, { conditionType: 'contact_detail', conditionSubType: 'field1', conditionValue: 'X' }];
    for (const c of short) {
      const bare = (T, type) => { const { __conditionId, ...x } = T.find((t) => t.type === type && t.attributes.branches).attributes.branches[0].segments[0].conditions[0]; return x; };
      const inRouter = run(router({ name: 'A', conditions: [structuredClone(c)], then: [tag('t')] })), inIf = run({ kind: 'if_else', name: 'I', branches: [{ name: 'A', conditions: [structuredClone(c)], then: [tag('t')] }, { name: 'no', else: true, then: [] }] });
      assert.deepEqual(bare(inRouter, 'router'), bare(inIf, 'if_else'), JSON.stringify(c));
    }
    assert.match(said(() => run(router({ name: 'A', conditions: [{ conditionType: 'contact_detail' }], then: [tag('t')] }))) ?? 'accepted', /complete condition/);
  });

  test(`${how}: two groups of conditions are refused with an advice that gives the same meaning, and the advice works`, () => {
    const g = (op, ...f) => ({ operator: op, conditions: f.map(has) }); const [A, B, C, D] = ['email', 'phone', 'city', 'website'];
    const ask = (operator, ...segments) => said(() => run(router({ name: 'X', operator, segments, then: [tag('t')] }, { name: 'rest', branchType: 'fallback', then: [] })));
    // the same word everywhere: one group
    assert.match(ask('or', g('or', A, B), g('or', C)), /one group.*op: 'or'/s); assert.match(ask('or', g('and', A), g('and', B)), /one group.*op: 'or'/s);
    assert.match(ask('and', g('and', A), g('and', C, D)), /one group.*op: 'and'/s);
    // Everything else: the text gives a form. Who gets which step? Every mix of the fields, against what was asked, with none, one and two
    // other branches, and with and without a branch for everybody else. Never twice: a Router runs every branch that fits.
    const fits = (row, c) => (row.conditions ?? [])[row.op === 'or' ? 'some' : 'every']((x) => c.has(x.conditionSubType));
    const runs = (list, c) => list.flatMap((n) => {
      if (!n.branches) return [n.name];
      const open = n.kind === 'router' ? n.branches.filter((r) => r.conditions && fits(r, c)) : [n.branches.find((r) => r.else || fits(r, c))];
      return (open.length ? open : n.branches.filter((r) => r.branchType === 'fallback')).flatMap((r) => runs(r.then, c));
    });
    const other = [{ name: 'B', conditions: [has('address1')], then: [tag('b')] }, { name: 'E', conditions: [has(A)], then: [tag('e')] }], rest = { name: 'rest', branchType: 'fallback', then: [tag('r')] };
    for (const [join, ...groups] of [['and', g('or', A, B), g('or', C, D)], ['or', g('and', A, B), g('and', C, D)], ['or', g('or', A, B), g('and', C, D)], ['or', g('and', A, B), g('and', C, D), g('and', A, D)], ['and', g('or', A, B), g('or', C, D), g('or', B, D)]]) {
      for (const others of [[], other.slice(0, 1), other]) for (const last of [[], [rest]]) {
        const X = { name: 'X', operator: join, segments: groups, then: [tag('t')] }; const text = said(() => run(router(X, ...others, ...last))); const json = /: (\{"(?:name|kind)".*\})\. /s.exec(text)?.[1]; assert.ok(json, text);
        const fill = { '…the steps of this branch…': tag('t'), '…the steps of the fallback branch…': tag('r'), '…this Router without this branch…': router(...others, ...last), '…this Router without this branch and without the fallback branch…': router(...others) };
        const form = JSON.parse(json, (k, v) => (typeof v === 'string' && v.startsWith('…') ? structuredClone(fill[v]) ?? assert.fail(v) : v)); const step = form.kind ? form : router(form, ...others);
        assert.doesNotThrow(() => run(structuredClone(step)), json); assert.equal(Boolean(form.kind), last.length > 0, 'with a fallback the question stands in front of the Router');
        for (let n = 0; n < 32; n += 1) {
          const c = new Set([A, B, C, D, 'address1'].filter((_, i) => n & (1 << i))); const asks = groups.map((x) => fits({ op: x.operator, conditions: x.conditions }, c)); const x = join === 'or' ? asks.some(Boolean) : asks.every(Boolean);
          const want = [...(x ? ['t'] : []), ...others.filter((o) => fits(o, c)).map((o) => o.then[0].name)]; if (!want.length && last.length) want.push('r');
          assert.deepEqual(runs([step], c).sort(), want.sort(), `${[...c]} in ${json}`);
        }
      }
    }
  });

  test(`${how}: a correct loop gets no warning`, () => {
    const sms = (text) => ({ kind: 'action', type: 'sms', name: 'Text', attributes: { body: text } });
    for (const loop of [{ kind: 'loop', name: 'L', items: '{{inboundWebhookRequest.orders}}', body: [sms('{{loopItem.name}} and {{loopItem.lines.0.title}}')] }, { kind: 'loop', name: 'L', loopOver: 'range', startNumber: '1', endNumber: '3', body: [sms('number {{loopCounter}}')] }]) {
      const w = []; const T = run(loop, w); assert.deepEqual(w, []);
      const doc = validateDocument({ intent: 'edit', templates: T, triggers: [], status: 'draft', catalog });
      const found = JSON.stringify(doc); assert.ok(!/ATTRIBUTE_KEY/.test(found), found.slice(0, 600));
    }
    const w = []; const inner = run({ kind: 'loop', name: 'L', items: '{{inboundWebhookRequest.orders}}', body: [{ kind: 'if_else', name: 'G', branches: [{ name: 'y', conditions: [has('email')], then: [sms('{{loopItem.name}}')] }, { name: 'n', else: true, then: [] }] }] }, w); assert.deepEqual(w, []); assert.ok(inner.length > 3);
  });
  test(`${how}: {{loopItem.…}} outside a loop is told: it is empty there`, () => {
    const w = []; run({ kind: 'action', type: 'sms', name: 'Text', attributes: { body: 'Hi {{loopItem.name}}' } }, w); assert.equal(w.filter((m) => /LOOP_FIELD_OUTSIDE.*'Text'.*\{\{loopItem\.name\}\}/s.test(m)).length, 1, w.join('\n'));
    const c = []; run({ kind: 'action', type: 'sms', name: 'Text', attributes: { body: 'Round {{loopCounter}}' } }, c); assert.match(c.join('\n'), /LOOP_FIELD_OUTSIDE.*\{\{loopCounter\}\}, and it stands in no loop/);
  });
}

for (const [how, run] of both) test(`${how}: the item of a loop that counts, and the counter of a loop over a list, are told: they are empty`, () => {
  const sms = (text) => ({ kind: 'action', type: 'sms', name: 'Text', attributes: { body: text } }); const range = { kind: 'loop', name: 'L', loopOver: 'range', startNumber: '1', endNumber: '3' };
  const w = []; run({ ...range, body: [sms('{{loopItem.name}}')] }, w); assert.equal(w.length, 1, w.join('\n')); assert.match(w[0], /LOOP_FIELD_OUTSIDE.*'Text'.*\{\{loopItem\.name\}\}.*'L'.*\{\{loopCounter\}\}/s);
});
test('an edit into a loop over a list: its counter is empty', () => {
  const T = built({ kind: 'loop', name: 'L', items: '{{inboundWebhookRequest.orders}}', body: [tag('in')] }); const w = []; applyOps(structuredClone(T), [{ op: 'insertAfter', afterId: T.find((t) => t.name === 'in').id, step: { type: 'sms', name: 'Text', attributes: { body: '{{loopCounter}}' } } }], { ctx: ctx(w), idGen: makeSeededIdGen('e') });
  assert.equal(w.length, 1, w.join('\n')); assert.match(w[0], /'Text'.*\{\{loopCounter\}\}.*'L'.*\{\{loopItem\.<field>\}\}/s);
});
test('an edit into a loop that stands there: its item is known; behind the loop it is not', () => {
  const T = built({ kind: 'loop', name: 'L', items: '{{inboundWebhookRequest.orders}}', body: [tag('in')] }); const L = T.find((t) => t.type === 'loop'), step = { type: 'sms', name: 'Text', attributes: { body: '{{loopItem.name}}' } };
  const at = (op) => { const w = []; applyOps(structuredClone(T), [op], { ctx: ctx(w), idGen: makeSeededIdGen('e') }); return w.filter((m) => /LOOP_FIELD_OUTSIDE/.test(m)).length; };
  assert.equal(at({ op: 'insertAfter', afterId: T.find((t) => t.name === 'in').id, step }), 0); assert.equal(at({ op: 'appendToBranch', branchEntryId: L.id, step }), 0); assert.equal(at({ op: 'insertAfter', afterId: L.id, step }), 1);
});

test('the refusals name the step as the author wrote it, never our own word for it', () => {
  const nested = said(() => edited({ kind: 'if_else', name: 'Gate', branches: [{ name: 'y', conditions: [has('email')], then: [{ type: 'sms', name: 'Inner', stepIndex: 4, attributes: { bodyy: 'x' } }] }, { name: 'n', else: true, then: [] }] })); assert.match(nested, /'Inner'/); assert.doesNotMatch(nested, /_edit_step/);
  const wrong = [router({ name: 'A', branchType: 'nobody', then: [] }), router(), router({ name: '', conditions: [has('email')], then: [] }), { kind: 'action', type: 'sms', name: 'Text', attributes: { bodyy: 'x' } }, { kind: 'loop', name: 'L', body: [] }, { kind: 'action', type: 'sms', attributes: { bodyy: 'x' } }];
  for (const step of wrong) { const w = []; const text = said(() => edited(step, w)); assert.ok(text, JSON.stringify(step)); assert.ok(!/_edit_step/.test(text + w.join('')), text); if (step.name) assert.ok(text.includes(`'${step.name}'`), text); }
});

test('the warnings name it too', () => {
  const w = []; edited({ kind: 'split', name: 'Halves', paths: [{ name: 'a', weight: 70, then: [] }, { name: 'b', weight: 30, then: [] }] }, w); assert.equal(w.filter((m) => /split 'Halves'/.test(m)).length, 1, w.join('\n'));
});
test('a stored Router whose fallback holds conditions stays exportable: the round trip replays it', () => {
  assert.doesNotThrow(() => compile({ name: 'W', triggers: [], graph: [router({ name: 'A', branchType: 'fallback', conditions: [has('email')], then: [] })] }, { ...ctx(), pinIds: true }));
});
test('an empty new loop is refused at the save with a form that can be sent: it has no id yet', () => {
  const T = [HEAD[0]]; const r = applyOps(structuredClone(T), [{ op: 'appendStep', step: { kind: 'loop', name: 'New loop', loopOver: 'range', startNumber: '1', endNumber: '2', body: [] } }], { ctx: { ...ctx(), allowEmptyLoop: true }, idGen: makeSeededIdGen('e') });
  const L = r.templates.find((t) => t.type === 'loop'); const text = said(() => editCommitBody({ workflowData: { templates: T }, version: 1 }, r.templates, r.diff, 'U', { catalog }));
  assert.match(text, /New loop/); assert.ok(!text.includes(L.id), text); assert.match(text, /"body": ?\[/);
});
