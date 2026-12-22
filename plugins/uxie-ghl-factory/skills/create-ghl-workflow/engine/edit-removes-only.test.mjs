// An edit removes the steps it names, and no other (bl-1570). deleteContainer on an If/Else inside a loop also removed every step
// after the loop: the walk that collects "everything under the container" followed `next` across the end of the loop. One edit that
// should remove a condition removed the rest of a client's workflow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { keepsTheRest, insideOf, loopEnd, loopsAround } from './graph-scope.mjs';

const catalog = loadCatalog();
const ctx = (s, warn = () => {}) => ({ loc: 'L', cid: 'C', uid: 'U', companyAge: 0, idGen: makeSeededIdGen(s), catalog, warn });
const refusal = (run) => { try { run(); } catch (e) { return e; } return null; };
const tag = (ref) => ({ ref, kind: 'action', type: 'add_contact_tag', name: ref, attributes: { tags: [ref] } });
const email = (ref) => [{ conditionType: 'contact_detail', conditionSubType: 'email', conditionOperator: '==', conditionValue: `${ref}@example.com` }];
const gate = (ref, branches) => ({ ref, kind: 'if_else', name: ref, branches: Object.entries(branches).map(([name, then], i, all) => ({ ref: `${ref}/${name}`, name: `${ref}/${name}`, then, ...(i === all.length - 1 ? { else: true } : { conditions: email(`${ref}${i}`) }) })) });
const loop = (ref, ...body) => ({ ref, kind: 'loop', name: ref, items: '{{inboundWebhookRequest.items}}', body });
const build = (...graph) => compile({ name: 'W', triggers: [], graph }, ctx('c'))._templates;
const id = (T, name) => T.find((t) => t.name === name).id;
let seed = 0;   // new ids in every edit, as in real life
const run = (T, ...ops) => applyOps(structuredClone(T), ops, { ctx: ctx(`e${seed += 1}`), idGen: makeSeededIdGen(`f${seed}`), stepIndexCounter: {} });
const names = (T) => T.map((t) => t.name);

test('bl-1570: an If/Else inside a loop is deleted, and the two steps after the loop stay', () => {
  // As built, and as an edit makes it: there the steps after the loop hang under a branch of the If/Else.
  const built = build(loop('L', tag('p'), gate('T', { Yes: [tag('t1')], No: [] })), tag('a1'), tag('a2'));
  const plain = build(loop('L', tag('p')), tag('a1'), tag('a2'));
  const edited = run(plain, { op: 'insertAfter', afterId: id(plain, 'p'), step: gate('T', { Yes: [tag('t1')], No: [] }), attachTailTo: 'T/Yes' }).templates;
  for (const [what, T] of [['built', built], ['edited', edited]]) {
    const r = run(T, { op: 'deleteContainer', containerId: id(T, 'T') });
    assert.deepEqual(names(r.templates).sort(), ['L', 'a1', 'a2', 'p'], what);
    assert.deepEqual(r.diff.deletedSteps.map((x) => T.find((t) => t.id === x).name).sort(), ['T', 'T/No', 'T/Yes', 't1'], what);
  }
});

// ── the table: every op, in every place ──────────────────────────────────────────────────
//
// T is an If/Else with the branches Yes (t1, t2), Vip (t3) and No (nothing). It stands in each place below, after a step p, with
// neighbours that no op on T may touch. What is inside a node is read from the authored tree, not from the engine.
const T = () => gate('T', { Yes: [tag('t1'), tag('t2')], Vip: [tag('t3')], No: [] });
const router = (ref, lanes) => ({ ref, kind: 'router', name: ref, branches: Object.entries(lanes).map(([name, then], i) => ({ ref: `${ref}/${name}`, name: `${ref}/${name}`, conditions: email(`${ref}${i}`), then })) });
const PLACES = {
  'the end of the workflow': () => [tag('p'), T()],
  'a loop, last in the body': () => [tag('top'), loop('L', tag('p'), T()), tag('a1'), tag('a2')],
  'a loop, alone after p, loop is last': () => [tag('top'), loop('L', tag('p'), T())],
  'a router branch': () => [tag('top'), router('R', { One: [tag('p'), T()], Two: [tag('q1'), tag('q2')] })],
  'an if/else branch': () => [tag('top'), gate('G', { Yes: [tag('p'), T()], No: [tag('q1')] })],
  'a container in a container in a loop': () => [loop('L', tag('b1'), gate('G', { Yes: [tag('p'), T()], No: [tag('q1')] })), tag('a1'), tag('a2')],
  'a loop in a branch': () => [tag('top'), gate('G', { Yes: [loop('L', tag('p'), T()), tag('a1'), tag('a2')], No: [tag('q1')] })],
  'a loop in a router branch': () => [router('R', { One: [loop('L', tag('p'), T()), tag('a1')], Two: [loop('M', tag('m1')), tag('q1')] })],
  'the first of two loops': () => [loop('L', tag('p'), T()), loop('M', tag('m1')), tag('a1')],
};
/** The same, as edits make it: T is put after p, and what followed p hangs under T/Yes (behind t2). Also in the form that 1.48.0
 *  stored: no loop tag on T, its branches and their steps, and the steps behind the loop in the scope of T/Yes. */
const byEdit = (place, old) => {
  const plain = build(...PLACES[place]().map(function strip(n) { return { ...n, ...(n.body ? { body: n.body.filter((x) => x.ref !== 'T').map(strip) } : {}), ...(n.branches ? { branches: n.branches.map((b) => ({ ...b, then: b.then.filter((x) => x.ref !== 'T').map(strip) })) } : {}) }; }).filter((n) => n.ref !== 'T'));
  const next = plain.find((t) => t.name === 'p').next;
  const made = run(plain, { op: 'insertAfter', afterId: id(plain, 'p'), step: T(), attachTailTo: 'T/Yes' }).templates;
  if (!old) return made;
  const inT = new Set(['T', 'T/Yes', 'T/Vip', 'T/No', 't1', 't2', 't3']);
  let behind = next; const scope = new Set(); while (behind && !scope.has(behind)) { scope.add(behind); behind = made.find((t) => t.id === behind)?.next; if (Array.isArray(behind)) behind = null; }
  return made.map((t) => { const { parentContainerId, ...rest } = t; return inT.has(t.name) ? rest : scope.has(t.id) ? { ...t, parent: id(made, 'T/Yes') } : t; });
};
/** A loop that was saved before the builder wrote its end: only the tags say where the body stops. */
const noEnd = (X) => X.map((t) => { if (t.type !== 'loop' || !X.some((x) => x.next === t.attributes.exitNext)) return t; const { exitNext, ...attributes } = t.attributes; return { ...t, attributes }; });
const FORMS = Object.keys(PLACES).flatMap((place) => [[place, 'built', build(...PLACES[place]())], [place, 'edited', byEdit(place)], [place, 'edited by 1.48.0', byEdit(place, true)], [place, 'no stored end', noEnd(byEdit(place))]]);
const CLEAN = new Set(['built', 'edited']);   // the other two hold what an older version wrote: a wrong scope there is not touched

/** The names inside a node of the authored tree, itself included; a leg is named `node/branch`. */
function authored(place, name) {
  const all = (n) => [n.name, ...(n.body ?? []).flatMap(all), ...(n.branches ?? []).flatMap((b) => [b.name, ...b.then.flatMap(all)])];
  let hit = null;
  const look = (n) => { if (n.name === name) hit = all(n); (n.body ?? []).forEach(look); for (const b of n.branches ?? []) { if (b.name === name) hit = [b.name, ...b.then.flatMap(all)]; b.then.forEach(look); } };
  PLACES[place]().forEach(look);
  return hit;
}
/** A step without its links. The branch list of a container and the exit of a loop are links too. */
const bare = (t, keepBranches = true) => { const { next, parent, parentKey, order, sibling, parentContainerId, attributes, ...rest } = t; const { exitNext, ...a } = attributes ?? {}; if (!keepBranches) delete a.branches; return JSON.stringify({ ...rest, attributes: a }); };
/** Every link is right: both ways, in a scope that exists, inside its loop, and every step can be reached. */
function linked(X, what, scopes = true) {
  const by = new Map(X.map((t) => [t.id, t]));
  const nameOf = (x) => by.get(x)?.name ?? x;
  assert.equal(by.size, X.length, `${what}: no step twice`);
  const ends = new Map(X.filter((t) => t.type === 'loop' && t.attributes.exitNext).map((t) => [t.attributes.exitNext, t]));
  const seen = new Set();
  const go = (x) => { if (!x || seen.has(x)) return; assert.ok(by.has(x), `${what}: a link to a step that is gone`); seen.add(x); const t = by.get(x); [].concat(t.next ?? []).forEach(go); if (t.type === 'loop') go(t.attributes.exitNext); };
  go(X[0].id);
  assert.deepEqual(X.filter((t) => !seen.has(t.id)).map((t) => t.name), [], `${what}: cut off`);
  for (const t of X) {
    for (const n of [].concat(t.next ?? [])) assert.equal(nameOf(by.get(n).parentKey), t.name, `${what}: ${t.name} → ${nameOf(n)}`);
    if (t.parent != null) assert.ok(by.has(t.parent), `${what}: the scope of ${t.name} is gone`);
    if (Array.isArray(t.next) && t.nodeType === 'condition-node') assert.deepEqual(t.attributes.branches.map((b) => b.id), t.next.slice(0, t.attributes.branches.length), `${what}: the branches of ${t.name}`);
  }
  // What follows a loop hangs under the step whose next names it, or off the loop.
  for (const [end, l] of ends) assert.equal(nameOf(by.get(end).parentKey), nameOf((X.find((t) => [].concat(t.next ?? []).includes(end)) ?? l).id), `${what}: behind ${l.name}`);
  // Scope: the step above that is not in the same scope is the leg or the loop that opens it.
  const isLeg = (t) => /^branch-/.test(t.nodeType ?? '') || t.type === 'transition';
  const scopeOf = (t) => { if (ends.has(t.id)) return scopeOf(ends.get(t.id)); const above = by.get(t.parentKey); if (!above) return null; if (isLeg(t)) return above.id; if (isLeg(above) || above.type === 'loop') return above.id; return scopeOf(above); };
  if (scopes) assert.deepEqual(X.filter((t) => (t.parent ?? null) !== (scopeOf(t) ?? null)).map((t) => `${t.name} in ${nameOf(t.parent)}, not in ${nameOf(scopeOf(t))}`), [], `${what}: scopes`);
}

/** A loop goes on where it went on before. When its end hung in the scope of something that went, it now stands beside the loop. */
const behindLoops = (before, after, what) => {
  for (const l of after.filter((t) => t.type === 'loop')) {
    const end = loopEnd(before, before.find((t) => t.id === l.id));
    const was = before.find((t) => t.id === end), is = after.find((t) => t.id === end);
    if (!is) continue;
    assert.equal(loopEnd(after, l), end, `${what}: ${l.name} goes on to ${was.name}`);
    if (was.parent != null && !after.some((t) => t.id === was.parent)) { assert.equal(l.attributes.exitNext, end, `${what}: the end of ${l.name} is stored`); assert.equal(is.parent ?? null, l.parent ?? null, `${what}: ${is.name} is beside ${l.name}`); }
  }
};

/** One cell of a table: every bad cell is listed, not only the first. */
const table = () => { const bad = []; let cells = 0; return { cell: (label, check) => { cells += 1; try { check(); } catch (e) { bad.push(`${label}: ${String(e.message).split('\n').slice(0, 6).join(' ').slice(0, 260)}`); } }, done: (least) => { assert.deepEqual(bad, []); assert.ok(cells >= least, `${cells} cells`); } }; };

const DELETES = {
  'deleteContainer T': (X) => [{ op: 'deleteContainer', containerId: id(X, 'T') }, 'T'],
  'deleteBranch T/Yes': (X) => [{ op: 'deleteBranch', containerId: id(X, 'T'), branch: 'T/Yes' }, 'T/Yes', ['T']],
  'deleteBranch T/Vip': (X) => [{ op: 'deleteBranch', containerId: id(X, 'T'), branch: 'T/Vip' }, 'T/Vip', ['T']],
  'deleteStep p': (X) => [{ op: 'deleteStep', stepId: id(X, 'p') }, 'p'], 'deleteStep t1 (first in a branch)': (X) => [{ op: 'deleteStep', stepId: id(X, 't1') }, 't1'],
  'deleteStep t2 (last in a branch)': (X) => [{ op: 'deleteStep', stepId: id(X, 't2') }, 't2'], 'deleteStep t3 (only one in a branch)': (X) => [{ op: 'deleteStep', stepId: id(X, 't3') }, 't3'],
  'delete the loop L': (X) => [{ op: 'deleteStep', stepId: id(X, 'L') }, 'L'], 'deleteContainer, the loop L': (X) => [{ op: 'deleteContainer', containerId: id(X, 'L') }, 'L'],
  'deleteContainer G': (X) => [{ op: 'deleteContainer', containerId: id(X, 'G') }, 'G'], 'deleteContainer R': (X) => [{ op: 'deleteContainer', containerId: id(X, 'R') }, 'R'],
  'deleteBranch R/Two': (X) => [{ op: 'deleteBranch', containerId: id(X, 'R'), branch: 'R/Two' }, 'R/Two', ['R']], 'deleteBranch R/One': (X) => [{ op: 'deleteBranch', containerId: id(X, 'R'), branch: 'R/One' }, 'R/One', ['R']],
};
test('every delete, in every place, removes what it names with what is inside, and leaves every other step as it was', () => {
  const { cell, done } = table();
  for (const [place, form, X] of FORMS) for (const [what, make] of Object.entries(DELETES)) {
    let made; try { made = make(X); } catch { continue; }   // no such node in this place
    const [op, target, changed = []] = made;
    const label = `${what}, ${place}, ${form}`;
    cell(label, () => {
    const r = run(X, op);
    // One form is open to two readings: 1.48.0 put T last into a loop that ends the workflow, and wrote neither a tag nor an end.
    // The builder reads T as the step AFTER the loop. So T stays when the loop goes: a step too many can be deleted, a lost one not.
    const unclear = form === 'edited by 1.48.0' && target === 'L' && !X.find((t) => t.name === 'L').attributes.exitNext;
    const expected = authored(place, target).filter((n) => !unclear || !authored(place, 'T').includes(n)).sort();
    const gone = names(X).filter((n) => !names(r.templates).includes(n)).sort();
    assert.deepEqual(gone, expected, label);
    assert.deepEqual(r.opResults[0].removes.steps.map((s) => s.name).sort(), expected, `${label}: the preview names them`);
    assert.equal(r.opResults[0].removes.count, expected.length);
    for (const t of r.templates) assert.equal(bare(t, !changed.includes(t.name)), bare(X.find((x) => x.id === t.id), !changed.includes(t.name)), `${label}: ${t.name} changed`);
    if (r.templates.length) linked(r.templates, label, CLEAN.has(form));
    behindLoops(X, r.templates, label);
    });
  }
  done(260);
});

test('dissolveContainer keeps the steps of one branch, in every place, and only the others go', () => {
  const { cell, done } = table();
  for (const [place, form, X] of FORMS) for (const [keep, kept] of [['T/Yes', ['t1', 't2']], ['T/Vip', ['t3']], ['T/No', []]]) {
    const label = `keep ${keep}, ${place}, ${form}`;
    cell(label, () => {
    const r = run(X, { op: 'dissolveContainer', containerId: id(X, 'T'), keep });
    assert.deepEqual(names(X).filter((n) => !names(r.templates).includes(n)).sort(), authored(place, 'T').filter((n) => !kept.includes(n)).sort(), label);
    for (const t of r.templates) assert.equal(bare(t), bare(X.find((x) => x.id === t.id)), `${label}: ${t.name} changed`);
    linked(r.templates, label, CLEAN.has(form));
    behindLoops(X, r.templates, label);
    });
  }
  done(100);
});

const KEEPS = {
  'renameStep': (X) => [{ op: 'renameStep', stepId: id(X, 't1'), name: 'renamed' }, ['t1']], 'modifyStep': (X) => [{ op: 'modifyStep', stepId: id(X, 't2'), attrPatch: { tags: ['z'] } }, ['t2']],
  'retypeStep, last': (X) => [{ op: 'retypeStep', stepId: id(X, 't2'), step: { type: 'remove_contact_tag', name: 't2', attributes: { tags: ['z'] } } }, ['t2']], 'setStepDisabled': (X) => [{ op: 'setStepDisabled', stepId: id(X, 't3'), disabled: true }, ['t3']],
  'addStepNote': (X) => [{ op: 'addStepNote', stepId: id(X, 'p'), text: 'n' }, ['p']], 'repairParentKeys': () => [{ op: 'repairParentKeys' }, []],
  'moveStep down': (X) => [{ op: 'moveStep', stepId: id(X, 't1'), afterId: id(X, 't2') }, []], 'moveStep up, to the leg': (X) => [{ op: 'moveStep', stepId: id(X, 't2'), afterId: id(X, 'T/Yes') }, []], 'moveStep to the other branch': (X) => [{ op: 'moveStep', stepId: id(X, 't3'), afterId: id(X, 't1') }, []],
  'moveStep out of T': (X) => [{ op: 'moveStep', stepId: id(X, 't2'), afterId: id(X, 'p') }, []], 'moveStep into the empty branch': (X) => [{ op: 'moveStep', stepId: id(X, 't1'), afterId: id(X, 'T/No') }, []],
  'moveStep behind the loop': (X) => [{ op: 'moveStep', stepId: id(X, 't2'), afterId: id(X, 'L') }, []], 'moveStep from behind the loop into T': (X) => [{ op: 'moveStep', stepId: id(X, 'a1'), afterId: id(X, 't1') }, []],
  'duplicateStep': (X) => [{ op: 'duplicateStep', stepId: id(X, 't2') }, []], 'insertAfter, last': (X) => [{ op: 'insertAfter', afterId: id(X, 't2'), step: tag('N') }, []], 'insertAfter, the leg': (X) => [{ op: 'insertAfter', afterId: id(X, 'T/Yes'), step: tag('N') }, []],
  'insertAfter, an If/Else': (X) => [{ op: 'insertAfter', afterId: id(X, 't1'), step: gate('N', { A: [tag('n1')], B: [] }), attachTailTo: 'N/A' }, []], 'insertAfter, an If/Else, last': (X) => [{ op: 'insertAfter', afterId: id(X, 't2'), step: gate('N', { A: [tag('n1')], B: [] }), attachTailTo: 'N/A' }, []],
  'insertBefore': (X) => [{ op: 'insertBefore', beforeId: id(X, 't1'), step: tag('N') }, []], 'insertBefore, an If/Else before T': (X) => [{ op: 'insertBefore', beforeId: id(X, 'T'), step: gate('N', { A: [tag('n1')], B: [] }), attachTailTo: 'N/A' }, []],
  'insertBefore p': (X) => [{ op: 'insertBefore', beforeId: id(X, 'p'), step: gate('N', { A: [], B: [] }), attachTailTo: 'N/B' }, []], 'insertAfter the loop': (X) => [{ op: 'insertAfter', afterId: id(X, 'L'), step: gate('N', { A: [], B: [] }), attachTailTo: 'N/A' }, []],
  'appendToBranch': (X) => [{ op: 'appendToBranch', containerId: id(X, 'T'), branch: 'T/Vip', step: tag('N') }, []], 'appendToBranch, a full branch': (X) => [{ op: 'appendToBranch', containerId: id(X, 'T'), branch: 'T/Yes', step: gate('N', { A: [], B: [] }) }, []],
  'appendToBranch, a full branch, a step': (X) => [{ op: 'appendToBranch', containerId: id(X, 'T'), branch: 'T/Yes', step: tag('N') }, []],
  'addBranch': (X) => [{ op: 'addBranch', containerId: id(X, 'T'), name: 'T/New', conditions: email('new') }, ['T']], 'append to R/Two': (X) => [{ op: 'appendToBranch', containerId: id(X, 'R'), branch: 'R/Two', step: tag('N') }, []],
  'replaceTag': () => [{ op: 'replaceTag', oldTag: 't1', newTag: 'z' }, ['t1']], 'disableStepsByType': () => [{ op: 'disableStepsByType', type: 'add_contact_tag', disabled: true }, null],
};
test('every other op, in every place, loses no step, cuts none off, and changes only the step it names', () => {
  const { cell, done } = table();
  for (const [place, form, X] of FORMS) for (const [what, make] of Object.entries(KEEPS)) {
    let made; try { made = make(X); } catch { continue; }
    const [op, changed] = made;
    const label = `${what}, ${place}, ${form}`;
    cell(label, () => {
    const r = run(X, op);
    assert.deepEqual(X.filter((t) => !r.templates.some((x) => x.id === t.id)).map((t) => t.name), [], label);
    if (changed) for (const t of X) if (!changed.includes(t.name)) assert.equal(bare(r.templates.find((x) => x.id === t.id)), bare(t), `${label}: ${t.name} changed`);
    linked(r.templates, label, CLEAN.has(form));
    });
  }
  done(750);
});

test('the end of a branch in a loop is the end of the branch, not of the workflow', () => {
  for (const [place, form, X] of FORMS) for (const step of [tag('N'), gate('N', { A: [], B: [] })]) {
    const got = run(X, { op: 'appendToBranch', containerId: id(X, 'T'), branch: 'T/Yes', step }).templates;
    assert.equal(got.find((t) => t.name === 'N').parentKey, id(X, 't2'), `${place}, ${form}, ${step.kind}`);
  }
});

test('a goto, or a wait for a reply, that points into the removed part: refused by name; one that goes along is no obstacle', () => {
  const go = (ref, target) => ({ ref, kind: 'goto', name: ref, target });
  const X = build(gate('G', { Yes: [gate('T', { Yes: [tag('t1'), tag('t2')], Vip: [go('inner', 't3b')], No: [tag('t3b')] })], No: [go('outer', 't2')] }));
  const at = { containerId: id(X, 'T') };
  for (const op of [{ op: 'deleteContainer', ...at }, { op: 'deleteBranch', ...at, branch: 'T/Yes' }, { op: 'dissolveContainer', ...at, keep: 'T/No' }, { op: 'deleteStep', stepId: id(X, 't2') }]) {
    const e = refusal(() => run(X, op));
    assert.match(e?.message ?? '', /'outer' \(goto\)/, op.op); assert.doesNotMatch(e.message, /'inner'/);
  }
  assert.deepEqual(names(run(X, { op: 'dissolveContainer', ...at, keep: 'T/Yes' }).templates).includes('t2'), true, 'the step it points to stays');
  const free = run(X, { op: 'deleteStep', stepId: id(X, 'outer') }).templates;
  assert.deepEqual(names(run(free, { op: 'deleteContainer', containerId: id(free, 'T') }).templates).sort(), ['G', 'G/No', 'G/Yes'], 'the goto inside goes along');
});

test('an op on the wrong kind of node is refused, and names the op to use', () => {
  const X = build(tag('p'), gate('T', { Yes: [tag('t1'), tag('t2')], No: [] }));
  for (const [op, says] of [
    [{ op: 'deleteContainer', containerId: id(X, 't1') }, /not a container[^]*deleteStep/], [{ op: 'deleteContainer', containerId: id(X, 'T/Yes') }, /deleteBranch[^]*'T\/Yes'/], [{ op: 'deleteStep', stepId: id(X, 'T') }, /container with 4 [^]*deleteContainer[^]*dissolveContainer/],
    [{ op: 'deleteStep', stepId: id(X, 'T/Yes') }, /branch, not a step[^]*deleteBranch/], [{ op: 'retypeStep', stepId: id(X, 'T/Yes'), step: { type: 'add_contact_tag', name: 'x', attributes: { tags: ['x'] } } }, /branch, not a step/],
    [{ op: 'appendToBranch', branchEntryId: id(X, 'T'), step: tag('N') }, /'T\/Yes', 'T\/No'/], [{ op: 'appendToBranch', branchEntryId: id(X, 't1'), step: tag('N') }, /insertAfter/],
  ]) assert.match(refusal(() => run(X, op))?.message ?? 'not refused', says, JSON.stringify(op));
  // appendStep behind a last If/Else: the op in the text works.
  const e = refusal(() => run(X, { op: 'appendStep', step: tag('N') }));
  assert.match(e.message, /'T'[^]*\{"op":"appendToBranch"[^]*'T\/Yes', 'T\/No'/);
  const op = { ...JSON.parse(/\{"op":"appendToBranch"[^]*?"step":/.exec(e.message)[0].replace(/,"step":$/, '}')), branch: 'T/Yes', step: tag('N') };
  assert.equal(run(X, op).templates.find((t) => t.name === 'N').parentKey, id(X, 't2'));
});

test('a stale parentKey takes nothing along: the first step, the steps above, and a step that only hangs there', () => {
  // Seen in a stored client workflow: the first step names a step inside the If/Else as its parentKey.
  const X = build(tag('top'), tag('p'), gate('T', { Yes: [tag('t1'), tag('t2')], No: [] }));
  const T = { containerId: id(X, 'T') };
  for (const [name, above] of [['top', 't1'], ['p', 't2']]) {
    const stale = X.map((t) => (t.name === name ? { ...t, parentKey: id(X, above) } : t));
    assert.deepEqual(names(run(stale, { op: 'deleteContainer', ...T }).templates), ['top', 'p'], name);
    assert.deepEqual(names(run(stale, { op: 'dissolveContainer', ...T, keep: 'T/Yes' }).templates).sort(), ['p', 't1', 't2', 'top'], name);
    // The net does not believe it either.
    assert.equal(refusal(() => keepsTheRest({ op: 'deleteContainer', ...T }, stale, []))?.code, 'EDIT_REMOVES_MORE', name);
  }
  const loose = [...X, { id: 'loose', type: 'add_contact_tag', name: 'loose', parentKey: id(X, 't2'), next: null, attributes: { type: 'add_contact_tag', tags: ['l'] } }];
  assert.ok(names(run(loose, { op: 'deleteContainer', ...T }).templates).includes('loose'), 'no run came to it, and nothing says that it is in T');
});

test('two readings of a damaged document: what only its scope holds goes along; what a next names elsewhere does not, and the edit is refused', () => {
  const X = build(tag('top'), tag('p'), gate('T', { Yes: [tag('t1')], No: [] }));
  const op = { op: 'deleteContainer', containerId: id(X, 'T') };
  const at = (name, patch) => X.map((t) => (t.name === name ? { ...t, ...patch } : t));
  const loose = [...X, { id: 'loose', type: 'add_contact_tag', name: 'loose', parent: id(X, 'T/Yes'), next: null, attributes: { type: 'add_contact_tag', tags: ['l'] } }];
  assert.deepEqual(names(run(loose, op).templates), ['top', 'p'], 'its scope is a branch of T');
  assert.deepEqual(names(run(at('top', { parent: id(X, 'T/Yes') }), op).templates), ['top', 'p'], 'the first step stands in nothing');
  const wrong = refusal(() => run(at('p', { parent: id(X, 'T/Yes') }), op));
  assert.equal(wrong?.code, 'EDIT_REMOVES_MORE', 'p comes before T, whatever its scope says'); assert.match(wrong.message, /1 step\(s\)[^]*'p'/);
  // A loop in T whose end lost its scope still takes it along; a loop whose legs carry no tag keeps them.
  const inner = build(tag('p'), gate('T', { Yes: [loop('L', tag('b'), gate('I', { A: [], B: [] })), tag('t2')], No: [] })).map((t) => { if (t.name !== 't2') return t; const { parent, ...rest } = t; return rest; });
  assert.deepEqual(names(run(inner, { op: 'deleteContainer', containerId: id(inner, 'T') }).templates), ['p']);
  const legs = build(tag('top'), loop('L', tag('p'), gate('T', { Yes: [tag('t1')], No: [] }))).map((t) => { if (!/^branch-/.test(t.nodeType ?? '')) return t; const { parentContainerId, ...rest } = t; return rest; });
  assert.deepEqual(names(run(legs, { op: 'deleteContainer', containerId: id(legs, 'T') }).templates), ['top', 'L', 'p']);
  const cycle = build(loop('L', tag('p'), gate('T', { Yes: [], No: [] })), tag('a1'));
  assert.deepEqual([...insideOf(cycle.map((t) => (t.name === 'T' ? { ...t, parent: id(cycle, 'a1') } : t)), id(cycle, 'T'))].length, 3, 'a wrong scope on T itself');
});

test('a loop saved without its end: the end is written when the order changes, and not by a rename', () => {
  for (const exitNext of [undefined, null, 'gone']) {
    const X = build(loop('L', tag('p')), tag('a1')).map((t) => { if (t.type !== 'loop') return t; const { exitNext: end, ...attributes } = t.attributes; return { ...t, attributes: exitNext === undefined ? attributes : { ...attributes, exitNext } }; });
    const L = X.find((t) => t.name === 'L');
    const same = run(X, { op: 'renameStep', stepId: id(X, 'p'), name: 'q' });
    assert.deepEqual(same.templates.find((t) => t.id === L.id), L, 'as stored'); assert.deepEqual(same.diff.modifiedSteps, [id(X, 'p')]);
    const more = run(X, { op: 'insertAfter', afterId: id(X, 'p'), step: tag('N') });
    assert.equal(more.templates.find((t) => t.id === L.id).attributes.exitNext, id(X, 'a1')); assert.ok(more.diff.modifiedSteps.includes(L.id));
    assert.equal(more.templates.find((t) => t.name === 'N').parentContainerId, L.id);
  }
});

test('small rules of the deletes', () => {
  // Another name for the same op.
  const X = build(tag('p'), gate('T', { Yes: [tag('t1')], No: [] }));
  assert.deepEqual(names(run(X, { op: 'removeStep', stepId: id(X, 't1') }).templates).sort(), ['T', 'T/No', 'T/Yes', 'p']);
  // A container that has no branches at all is one step.
  const empty = [{ ...X[0], next: 'f' }, { id: 'f', type: 'find_opportunity', name: 'F', parentKey: X[0].id, next: [], attributes: { type: 'find_opportunity' } }];
  assert.equal(run(empty, { op: 'deleteStep', stepId: 'f' }).templates[0].next, null);
  // A goto into the body of a loop holds the loop.
  const L = build(tag('p'), loop('L', tag('b1')), gate('G', { Yes: [{ ref: 'go', kind: 'goto', name: 'go', target: 'end' }], No: [tag('end')] })).map((t) => (t.name === 'go' ? { ...t, attributes: { ...t.attributes, targetNodeId: 'B1' } } : t.name === 'b1' ? { ...t, id: 'B1' } : t.name === 'L' ? { ...t, next: 'B1' } : t));
  assert.match(refusal(() => run(L, { op: 'deleteStep', stepId: id(L, 'L') }))?.message ?? '', /'go' \(goto\)/);
});

test('a branch that ends in a loop: what is appended goes behind the loop', () => {
  for (const step of [tag('N'), gate('N', { A: [], B: [] })]) {
    const X = build(gate('G', { Yes: [loop('L', tag('b1'))], No: [] }));
    const got = run(X, { op: 'appendToBranch', containerId: id(X, 'G'), branch: 'G/Yes', step }).templates;
    linked(got, step.kind);
    assert.equal(got.find((t) => t.name === 'L').attributes.exitNext, id(got, 'N'));
    assert.equal(got.find((t) => t.name === 'N').parentContainerId, undefined);
  }
});

test('the net under every op: a step that is gone and was not named, or that no run comes to any more, refuses the edit', () => {
  const X = build(tag('top'), loop('L', tag('p'), gate('T', { Yes: [tag('t1')], No: [] })), tag('a1'), tag('a2'));
  const without = (...gone) => X.filter((t) => !gone.includes(t.name));
  const net = (op, after) => refusal(() => keepsTheRest(op, X, after));
  const T1 = { op: 'deleteContainer', containerId: id(X, 'T') };
  const e = net(T1, without('T', 'T/Yes', 'T/No', 't1', 'a1', 'a2'));
  assert.equal(e?.code, 'EDIT_REMOVES_MORE');
  assert.match(e.message, /2 step\(s\)[^]*'a1', 'a2'/); assert.doesNotMatch(e.message, /'t1'/);
  for (const [op, gone] of [[{ op: 'renameStep', stepId: id(X, 't1') }, ['t1']], [{ op: 'insertAfter', afterId: id(X, 'p') }, ['a2']], [{ op: 'deleteStep', stepId: id(X, 'a2') }, ['a2', 'p']], [{ op: 'deleteStep', stepId: id(X, 'L') }, ['L', 'p', 'T', 'T/Yes', 'T/No', 't1', 'a1']],
    [{ op: 'deleteBranch', containerId: id(X, 'T'), branch: 'T/Yes' }, ['T/Yes', 't1', 'T/No']], [{ op: 'deleteBranch', containerId: id(X, 'T'), branch: 'T/Yes' }, ['T', 'T/Yes', 't1']]]) {
    assert.equal(net(op, without(...gone))?.code, 'EDIT_REMOVES_MORE', JSON.stringify(op));
  }
  // Behind the loop, and hanging under the branch that goes: still not inside it.
  const E = byEdit('a loop, last in the body');
  assert.match(refusal(() => keepsTheRest({ op: 'deleteContainer', containerId: id(E, 'T') }, E, E.filter((t) => ['top', 'L', 'p'].includes(t.name))))?.message ?? '', /2 step\(s\)[^]*'a1', 'a2'/);
  assert.deepEqual(['p', 't1', 'a1', 'top'].map((n) => loopsAround(E, id(E, n)).length), [1, 1, 0, 0], 'the end of a loop is not in it');
  // The first step stands in nothing, whatever scope is stored on it.
  const S = build(tag('top'), gate('T', { Yes: [], No: [] })).map((t, i, all) => (i ? t : { ...t, parent: id(all, 'T/Yes') }));
  assert.match(refusal(() => keepsTheRest({ op: 'deleteContainer', containerId: id(S, 'T') }, S, []))?.message ?? '', /1 step\(s\)[^]*'top'/);
  const cut = net({ op: 'insertAfter', afterId: id(X, 'p') }, X.map((t) => (t.name === 'T' ? { ...t, next: null } : t)));
  assert.equal(cut?.code, 'EDIT_CUTS_OFF'); assert.match(cut.message, /'t1'/);
  // What was cut off before is not blamed on this edit.
  const broken = X.map((t) => (t.name === 'a1' ? { ...t, next: null } : t));
  assert.equal(refusal(() => keepsTheRest({ op: 'renameStep', stepId: id(X, 'p') }, broken, broken)), null);
});

test('the answer of every delete lists what goes, with names and the count; other ops list nothing', () => {
  const X = build(tag('p'), gate('T', { Yes: [tag('t1')], No: [] }));
  const r = run(X, { op: 'renameStep', stepId: id(X, 'p'), name: 'P' }, { op: 'deleteContainer', containerId: id(X, 'T') }, { op: 'deleteStep', stepId: id(X, 'p') });
  assert.deepEqual(r.opResults.map((o) => o.removes?.count ?? null), [null, 4, 1]);
  assert.deepEqual(r.opResults[1].removes.steps.map((s) => [s.name, s.type]), [['T', 'if_else'], ['T/Yes', 'if_else'], ['t1', 'add_contact_tag'], ['T/No', 'if_else']]);
  assert.deepEqual(r.opResults[2].removes.steps, [{ id: id(X, 'p'), name: 'P', type: 'add_contact_tag' }]);
});
