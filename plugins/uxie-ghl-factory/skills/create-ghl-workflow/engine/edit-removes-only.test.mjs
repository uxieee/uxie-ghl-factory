// An edit removes the steps it names, and no other (bl-1570). deleteContainer on an If/Else inside a loop also removed every step
// after the loop: the walk that collects "everything under the container" followed `next` across the end of the loop. One edit that
// should remove a condition removed the rest of a client's workflow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { insideOf, loopEnd, loopsAround } from './graph-scope.mjs';
import { keepsTheRest, reviewReplacement } from './edit-net.mjs';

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
  'insertBefore what follows the loop': (X) => [{ op: 'insertBefore', beforeId: id(X, 'a1'), step: tag('N') }, []], 'insertBefore what follows the loop, an If/Else': (X) => [{ op: 'insertBefore', beforeId: id(X, 'a1'), step: gate('N', { A: [tag('n1')], B: [] }), attachTailTo: 'N/A' }, []],
  'moveStep from behind the loop to p': (X) => [{ op: 'moveStep', stepId: id(X, 'a1'), afterId: id(X, 'p') }, []], 'moveStep from behind the loop to t2': (X) => [{ op: 'moveStep', stepId: id(X, 'a1'), afterId: id(X, 't2') }, []],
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

// ── a last loop that 1.48.0 put an If/Else into ──────────────────────────────────────────
//
// It wrote no loop tag on the If/Else, and a last loop has no stored end. HighLevel's builder then reads the If/Else as the step
// after the loop. It never ends a loop INSIDE a condition: a branch stands for its container (promoteLegToItsCondition).
const lastLoop = (tail, { scopes = true, more = [] } = {}) => {
  const plain = build(tag('top'), loop('L', tag('p'), tag('y')), ...more);
  const made = run(plain, { op: 'insertAfter', afterId: id(plain, 'p'), step: gate('NEW', { Yes: [tag('in1')], No: [tag('in2')] }), attachTailTo: `NEW/${tail}` }).templates;
  return made.map((t) => { const { parentContainerId, parent, ...rest } = t; return { ...rest, ...(scopes && parent != null ? { parent } : {}), ...(['p', 'y'].includes(t.name) ? { parentContainerId } : {}) }; });
};
const NEW = ['NEW', 'NEW/No', 'NEW/Yes', 'in1', 'in2', 'y'];

test('a last loop with an If/Else that has no loop tag: no op leaves a step of a branch behind, or takes it out of its branch', () => {
  for (const tail of ['Yes', 'No']) for (const scopes of [true, false]) {
    const X = lastLoop(tail, { scopes });
    const what = `the rest under ${tail}, ${scopes ? 'with' : 'without'} scopes`;
    assert.equal(X.find((t) => t.name === 'L').attributes.exitNext, undefined, what);
    assert.equal(loopEnd(X, X.find((t) => t.name === 'L')), id(X, 'NEW'), `${what}: the loop never ends in a branch`);
    const gone = (op) => { const r = run(X, op); return names(X).filter((n) => !names(r.templates).includes(n)).sort(); };
    assert.deepEqual(gone({ op: 'deleteContainer', containerId: id(X, 'NEW') }), NEW, what);
    for (const op of [{ op: 'deleteStep', stepId: id(X, 'L') }, { op: 'deleteContainer', containerId: id(X, 'L') }]) assert.deepEqual(gone(op), ['L', 'p'], `${what}: the If/Else stays whole`);
    // An edit somewhere else leaves the loop, and everything in it, byte for byte as it is stored.
    const quiet = [];
    const far = applyOps(structuredClone(X), [{ op: 'insertAfter', afterId: id(X, 'top'), step: tag('N') }], { ctx: ctx('n', (m) => quiet.push(m)), idGen: makeSeededIdGen('n'), stepIndexCounter: {} }).templates;
    assert.deepEqual(quiet, []);
    for (const n of ['L', 'p', ...NEW]) { const { parentKey, ...is } = far.find((t) => t.name === n), { parentKey: old, ...was } = X.find((t) => t.name === n); assert.deepEqual(is, was, `${what}: ${n}`); if (n !== 'L') assert.equal(parentKey, old, `${what}: ${n}`); }
    // One inside it too: nobody can say where this loop ends, so no end is written.
    const said = [];
    const near = applyOps(structuredClone(X), [{ op: 'insertAfter', afterId: id(X, 'in1'), step: tag('N') }], { ctx: ctx('n', (m) => said.push(m)), idGen: makeSeededIdGen('n'), stepIndexCounter: {} }).templates;
    assert.equal(said.filter((m) => /^LOOP_END_UNCLEAR: [^]*'L'[^]*'NEW' \(if_else\)/.test(m)).length, 1, JSON.stringify(said));
    assert.equal(near.find((t) => t.name === 'L').attributes.exitNext, undefined); assert.equal(near.find((t) => t.name === 'in1').parentKey, id(X, 'NEW/Yes'));
  }
});

test('a loop is deleted and an If/Else without a loop tag stays: the answer names it and says what to do', () => {
  for (const scopes of [true, false]) {
    const X = lastLoop('No', { scopes });
    const said = [];
    const r = applyOps(structuredClone(X), [{ op: 'deleteStep', stepId: id(X, 'L') }], { ctx: ctx('s', (m) => said.push(m)), idGen: makeSeededIdGen('s'), stepIndexCounter: {} });
    const note = said.filter((m) => m.startsWith('LOOP_GONE_STEP_STAYS'));
    assert.equal(note.length, 1, JSON.stringify(said));
    assert.match(note[0], /'L'[^]*'NEW' \(if_else\)[^]*once for each contact[^]*[Aa]sk the user/);
    assert.deepEqual(r.opResults[0].stays, { count: 1, steps: [{ id: id(X, 'NEW'), name: 'NEW', type: 'if_else' }] });
    assert.ok(r.templates.every((t) => !t.parentContainerId), 'no tag of a loop that is gone');
    assert.equal(r.templates.find((t) => t.name === 'NEW').parentKey, id(X, 'top')); assert.equal(r.templates.find((t) => t.name === 'NEW').parent, undefined);
  }
  // A clean loop: what follows it was never in it, so there is nothing to say.
  const quiet = [];
  // The third has a stored end, with a wrong scope from an older edit: the stored end is clear.
  for (const X of [build(tag('top'), loop('L', tag('p')), tag('a1')), noEnd(build(tag('top'), loop('L', tag('p')), tag('a1'))), byEdit('a loop, last in the body', true)]) {
    const r = applyOps(structuredClone(X), [{ op: 'deleteStep', stepId: id(X, 'L') }], { ctx: ctx('s', (m) => quiet.push(m)), idGen: makeSeededIdGen('s'), stepIndexCounter: {} });
    assert.equal(r.opResults[0].stays, undefined);
  }
  assert.deepEqual(quiet, []);
});

test('the step after a loop: insertBefore puts the new step between the loop and it, never into the loop', () => {
  const bodies = { 'a step': [tag('p')], 'an If/Else': [gate('T', { Yes: [tag('t1')], No: [] })], 'nothing it can end in': [tag('p'), gate('T', { Yes: [], No: [] })] };
  for (const [what, body] of Object.entries(bodies)) for (const edited of [false, true]) for (const step of [tag('N'), gate('N', { A: [tag('n1')], B: [] })]) {
    let X = build(tag('top'), loop('L', ...body), tag('a1'), tag('a2'));
    if (edited) { const plain = build(tag('top'), loop('L', tag('p')), tag('a1'), tag('a2')); X = run(plain, { op: 'insertAfter', afterId: id(plain, 'p'), step: gate('T', { Yes: [tag('t1')], No: [] }), attachTailTo: 'T/Yes' }).templates; }
    for (const doc of [X, noEnd(X)]) {
      const label = `${what}, ${edited ? 'edited' : 'built'}, ${step.kind}, ${doc === X ? 'stored end' : 'no stored end'}`;
      const got = run(doc, { op: 'insertBefore', beforeId: id(X, 'a1'), step, ...(step.kind === 'if_else' ? { attachTailTo: 'N/A' } : {}) }).templates;
      const N = got.find((t) => t.name === 'N');
      assert.equal(got.find((t) => t.name === 'L').attributes.exitNext, N.id, `${label}: the loop goes on to it`);
      assert.equal(N.parentContainerId, undefined, `${label}: it runs once`); assert.equal(N.parent, undefined, label);
      assert.equal(got.find((t) => t.name === 'a1').parentKey, step.kind === 'if_else' ? id(got, 'n1') : N.id, label);
      linked(got, label);
    }
  }
  // Also when the step after the loop still has an old tag of it: the stored end says where the loop stops.
  const tagged = build(loop('L', tag('p')), tag('a1')).map((t, i, all) => (t.name === 'a1' ? { ...t, parentContainerId: id(all, 'L') } : t));
  assert.equal(run(tagged, { op: 'insertBefore', beforeId: id(tagged, 'a1'), step: tag('N') }).templates.find((t) => t.name === 'N').parentContainerId, undefined);
  // A second loop is what follows; and a loop in a branch.
  const two = build(loop('L', tag('p')), loop('M', tag('m')));
  const between = run(two, { op: 'insertBefore', beforeId: id(two, 'M'), step: tag('N') }).templates;
  assert.deepEqual([between.find((t) => t.name === 'L').attributes.exitNext, between.find((t) => t.name === 'N').next], [id(between, 'N'), id(two, 'M')]); linked(between, 'two loops');
});

test('the step after a loop can move into the loop, to the end of the body', () => {
  for (const rest of [[], [tag('a2')]]) {
    const X = build(tag('top'), loop('L', tag('p')), tag('a1'), ...rest);
    for (const doc of [X, noEnd(X)]) {
      const r = run(doc, { op: 'moveStep', stepId: id(X, 'a1'), afterId: id(X, 'p') });
      const a1 = r.templates.find((t) => t.name === 'a1');
      assert.equal(a1.parentContainerId, id(X, 'L')); assert.equal(a1.parent, id(X, 'L')); assert.ok(r.diff.modifiedSteps.includes(a1.id));
      assert.equal(r.templates.find((t) => t.name === 'L').attributes.exitNext ?? null, rest.length ? id(X, 'a2') : null);
      linked(r.templates, `${rest.length} behind`);
    }
  }
  // A loop that an op names or adds never gets a tag of its own.
  const own = build(tag('top'), loop('L', tag('p')), tag('a1'));
  assert.equal(run(own, { op: 'moveStep', stepId: id(own, 'L'), afterId: id(own, 'L') }).templates.find((t) => t.name === 'L').parentContainerId, undefined);
  // Put in front of a body step, under an If/Else that has no tag: the new step is in the loop too.
  const Y = lastLoop('No');
  assert.equal(run(Y, { op: 'insertBefore', beforeId: id(Y, 'y'), step: gate('N', { A: [], B: [] }), attachTailTo: 'N/A' }).templates.find((t) => t.name === 'N').parentContainerId, id(Y, 'L'));
  // A move to the place where the step stands already writes nothing, also no tag that was missing.
  assert.deepEqual(run(Y, { op: 'moveStep', stepId: id(Y, 'in2'), afterId: id(Y, 'NEW/No') }).templates, Y);
  // Where it stands already in the body, nothing changes; a container and a loop cannot go in like this.
  const X = build(loop('L', tag('p'), tag('q')), tag('a1'));
  assert.deepEqual(run(X, { op: 'moveStep', stepId: id(X, 'q'), afterId: id(X, 'p') }).diff.modifiedSteps, []);
  const C = build(loop('L', tag('p')), gate('G', { Yes: [], No: [] }));
  assert.match(refusal(() => run(C, { op: 'moveStep', stepId: id(C, 'G'), afterId: id(C, 'p') }))?.message ?? 'not refused', /'G' is a container/);
  const M = build(loop('L', tag('p')), loop('M', tag('m')));
  assert.match(refusal(() => run(M, { op: 'moveStep', stepId: id(M, 'M'), afterId: id(M, 'p') }))?.message ?? 'not refused', /'M' is a (container|loop)/);
});

test('appendStep goes to the end of the workflow, also when the first step has a parentKey', () => {
  const X = build(tag('top'), tag('p'), gate('G', { Yes: [tag('g1')], No: [] }));
  const flat = build(tag('top'), tag('p'));
  const stale = flat.map((t, i) => (i ? t : { ...t, parentKey: 'somewhere' }));
  assert.equal(run(stale, { op: 'appendStep', step: tag('N') }).templates.find((t) => t.name === 'N').parentKey, id(flat, 'p'));
  // As stored in one real workflow: another step, in a branch, is the one without a parentKey.
  const lost = X.map((t, i) => { if (!i) return { ...t, parentKey: id(X, 'g1') }; if (t.name !== 'g1') return t; const { parentKey, ...rest } = t; return rest; });
  assert.match(refusal(() => run(lost, { op: 'appendStep', step: tag('N') }))?.message ?? 'not refused', /last step 'G' is a container/);
});

test('a whole document that replaces the stored one: what goes is named with the count, and what no run comes to', () => {
  const X = build(tag('top'), loop('L', tag('p')), tag('a1'), tag('a2'));
  assert.deepEqual(reviewReplacement(X, X), { removes: null, cutOff: [], warnings: [] });
  const without = X.filter((t) => t.name !== 'a1');   // a1 left out, and nothing linked again
  const r = reviewReplacement(X, without);
  assert.deepEqual(r.removes, { count: 1, steps: [{ id: id(X, 'a1'), name: 'a1', type: 'add_contact_tag' }] });
  assert.deepEqual(r.cutOff.map((t) => t.name), ['a2']);
  assert.match(r.warnings[0], /^REPAIR_REMOVES_STEPS: 1 [^]*'a1'/); assert.match(r.warnings[1], /^REPAIR_CUTS_OFF: [^]*1 step\(s\)[^]*'a2'/);
  // A new step that nothing names; one that was loose before is not blamed on this write.
  const loose = { id: 'n', name: 'n', type: 'add_contact_tag', next: null, attributes: {} };
  assert.deepEqual(reviewReplacement(X, [...X, loose]).cutOff.map((t) => t.name), ['n']);
  assert.deepEqual(reviewReplacement([...X, loose], [...X, loose]).cutOff, []);
});

test('every advice of these refusals, followed as it stands, repairs the edit; none tells anybody to delete a step', () => {
  const said = [];
  const e = (T, ...ops) => { const x = refusal(() => run(T, ...ops)); assert.ok(x, `refused: ${JSON.stringify(ops)}`); said.push(x.message); return x; };
  const opIn = (x, name) => JSON.parse(new RegExp(`\\{"op":"${name}"[^]*?\\}+`).exec(x.message)[0]);
  // No stored end: open it in HighLevel and save it. The builder then writes the end (normalizeLoopMembership).
  const X = build(tag('top'), loop('L', tag('p'), gate('T', { Yes: [tag('t1')], No: [] })));
  const gated = run(X, { op: 'insertAfter', afterId: id(X, 't1'), step: gate('N', { A: [], B: [] }), attachTailTo: 'N/A' }).templates;
  const old = gated.map((t) => { if (!t.name.startsWith('N')) return t; const { parentContainerId, ...rest } = t; return rest; });   // as 1.48.0 stored it
  const saved = old.map((t) => (t.name === 'L' ? { ...t, attributes: { ...t.attributes, exitNext: loopEnd(old, t) } } : t));
  for (const op of [{ op: 'deleteContainer', containerId: id(old, 'T') }, { op: 'deleteStep', stepId: id(old, 'L') }]) {
    const x = e(old, op);
    assert.equal(x.code, 'EDIT_LEAVES_BEHIND', x.message); assert.match(x.message, /'N'[^]*Open the workflow in HighLevel[^]*then save/);
    assert.deepEqual(names(run(saved, op).templates).filter((n) => n.startsWith('N')), ['N', 'N/A', 'N/B'], 'after that it stands behind the loop, and stays');
  }
  // A container at the end of that branch: what HighLevel reads behind the loop hangs under it now, and nothing is cut off (bl-1573).
  for (const doc of [old, saved]) {
    const put = run(doc, { op: 'appendToBranch', containerId: id(old, 'T'), branch: 'T/Yes', step: gate('M', { A: [], B: [] }) }).templates;
    const step = (name) => put.find((t) => t.name === name);
    assert.deepEqual([step('t1').next, step('M/A').next, step('N').parentKey, step('M').parentContainerId], [step('M').id, step('N').id, step('M/A').id, step('L').id]);
  }
  // The net itself, and a place that cuts steps off: the same op at another place.
  const wrong = X.map((t) => (t.name === 'top' ? t : t.name === 'p' ? { ...t, parent: id(X, 'T/Yes') } : t));
  assert.equal(e(wrong, { op: 'deleteContainer', containerId: id(X, 'T') }).code, 'EDIT_REMOVES_MORE');
  const loose = [...build(tag('top'), tag('p')), { id: 'z', type: 'add_contact_tag', name: 'z', next: null, attributes: { type: 'add_contact_tag', tags: ['z'] } }];
  assert.equal(e(loose, { op: 'insertBefore', beforeId: 'z', step: tag('N') }).code, 'EDIT_CUTS_OFF');
  assert.ok(run(loose, { op: 'insertBefore', beforeId: id(loose, 'p'), step: tag('N') }));
  // A goto into the removed part: the op of the text, with a step that stays, in the same edit.
  const G = build(gate('G', { Yes: [gate('T', { Yes: [tag('t1'), tag('t2')], No: [] })], No: [{ ref: 'go', kind: 'goto', name: 'go', target: 't2' }] }));
  for (const op of [{ op: 'deleteStep', stepId: id(G, 't2') }, { op: 'deleteContainer', containerId: id(G, 'T') }, { op: 'dissolveContainer', containerId: id(G, 'T'), keep: 'T/No' }]) {
    const fix = opIn(e(G, op), 'modifyStep');
    assert.equal(fix.stepId, id(G, 'go')); fix.attrPatch.targetNodeId = op.op === 'deleteStep' ? id(G, 't1') : id(G, 'G');
    assert.ok(run(G, fix, op), op.op);
  }
  // The last branch with a condition: dissolveContainer keeps the steps of the branch that it names.
  const last = e(X, { op: 'deleteBranch', containerId: id(X, 'T'), branch: 'T/Yes' });
  assert.match(last.message, /dissolveContainer[^]*'T\/Yes', 'T\/No'/);
  assert.deepEqual(names(run(X, { op: 'dissolveContainer', containerId: id(X, 'T'), keep: 'T/No' }).templates), ['top', 'L', 'p']);
  // Two more that say what goes, and to ask first.
  e(X, { op: 'deleteBranch', containerId: id(X, 'T'), branch: 'T/No' });
  const R = build(router('R', { One: [tag('r1')] }));
  e(R, { op: 'deleteBranch', containerId: id(R, 'R'), branch: 'R/One' });
  // A row without an id: the text gives the id.
  const T = X.find((t) => t.name === 'T');
  const row = (extra) => ({ op: 'modifyStep', stepId: T.id, attrPatch: { branches: [{ name: 'no such', segments: T.attributes.branches[0].segments, ...extra }] } });
  const b = e(X, row({}));
  assert.equal(b.code, 'BRANCH_ROW_ID');
  assert.ok(run(X, row({ id: /'T\/Yes' has "id": "([^"]+)"/.exec(b.message)[1] })));
  // An advice to delete what the user did not name is no advice. "Ask the user" is.
  for (const m of said) for (const s of m.split(/(?<=[.:]) /)) if (/\bdelete\b|deleteStep|deleteContainer/i.test(s) && !/^(EDIT_[A-Z_]+|delete[A-Z]\w+):?|Do not delete|ask the user/.test(s)) assert.match(s, /^(deleteStep takes (single steps|its steps) out)|on '[^']+' would/, `${s}\n   in: ${m}`);
});

// ── small documents by hand, for the forms that no op of ours makes ──────────────────────
/** [id, next, {type, leg, key, parent, tag}]: ids are names. Without `key` and `parent` the document stores neither, as many exports do. */
const doc = (...rows) => rows.map(([name, next = null, { type = 'add_contact_tag', leg, key, parent, tag: loopTag } = {}]) => ({
  id: name, name, type, next, ...(leg ? { nodeType: 'branch-yes', type: 'if_else' } : {}), ...(key ? { parentKey: key } : {}), ...(parent ? { parent } : {}), ...(loopTag ? { parentContainerId: loopTag } : {}), attributes: { type, tags: ['x'] } }));
const LOOP = { type: 'loop' }, IF = { type: 'if_else' }, LEG = { leg: true };

test('where a loop without a stored end ends: as the builder works it out', () => {
  const end = (...rows) => { const X = doc(...rows); return loopEnd(X, X.find((t) => t.type === 'loop')); };
  assert.equal(end(['L', 'p', LOOP], ['p', 'a1', { tag: 'L' }], ['a1']), 'a1');
  assert.equal(end(['L', 'p', LOOP], ['p', null, { tag: 'L' }]), null, 'the body runs to the end of the workflow');
  assert.equal(end(['L', 'u', LOOP], ['u', 'q'], ['q', null, { tag: 'L' }]), null, 'one missing tag is a gap, not the end');
  assert.equal(end(['L', 'u', LOOP], ['u'], ['q', null, { key: 'u', tag: 'L' }]), null, 'also when only a parentKey leads to the tagged step');
  assert.equal(end(['L', 'c', LOOP], ['c', ['y', 'n'], IF], ['y', 'in1', LEG], ['in1'], ['n', 's', LEG], ['s', null, { tag: 'L' }]), 'c', 'a branch stands for its container, found by next where no parentKey is stored');
  // A finder that is in the loop, with transitions that the builder saved without a tag: they are walked through.
  const finder = (...under) => end(['L', 'f', LOOP], ['f', ['t1', 't2'], { type: 'find_opportunity', tag: 'L' }], ['t1', 's', { type: 'transition', key: 'f' }], ['s', null, { tag: 'L' }], ['t2', under.length ? 'u' : null, { type: 'transition', key: 'f' }], ...under);
  assert.equal(finder(), null); assert.equal(finder(['u']), 'u');
  // A stored end that is a branch is not believed.
  const X = doc(['L', 'c', LOOP], ['c', ['y'], { ...IF, tag: 'L' }], ['y', 'in1', { ...LEG, tag: 'L' }], ['in1', null, { tag: 'L' }]); X[0].attributes.exitNext = 'y';
  assert.equal(loopEnd(X, X[0]), null);
  assert.equal(refusal(() => keepsTheRest({ op: 'deleteContainer', containerId: 'c' }, X, X.slice(0, 1))), null, 'and the net does not believe it either');
});

test('a loop without a stored end: when an op writes the end, and when it only says that the end is not clear', () => {
  const edit = (X, op) => { const said = []; const r = applyOps(structuredClone(X), [op], { ctx: ctx('q', (m) => said.push(m)), idGen: makeSeededIdGen('q'), stepIndexCounter: {} }); return { end: r.templates.find((t) => t.name === 'L').attributes.exitNext, T: r.templates, unclear: said.some((m) => m.startsWith('LOOP_END_UNCLEAR')) }; };
  // The op itself puts a step behind the loop.
  const Y = lastLoop('No');
  const put = edit(Y, { op: 'insertAfter', afterId: id(Y, 'L'), step: tag('N') });
  assert.equal(put.end, id(put.T, 'N')); assert.equal(put.T.find((t) => t.name === 'N').next, id(Y, 'NEW')); assert.equal(put.unclear, true, 'and says that NEW stands behind it now');
  // An If/Else of 1.48.0 that is last in the body: only its scope says that it is in the loop.
  const plain = build(tag('top'), loop('L', tag('p')));
  const last = run(plain, { op: 'insertAfter', afterId: id(plain, 'p'), step: gate('NEW', { Yes: [tag('in1')], No: [] }), attachTailTo: 'NEW/Yes' }).templates.map((t) => { if (!/^(NEW|in1)/.test(t.name)) return t; const { parentContainerId, ...rest } = t; return rest; });
  const inBody = { op: 'insertAfter', afterId: id(last, 'p'), step: tag('N') };
  assert.deepEqual([edit(last, inBody).end, edit(last, inBody).unclear], [undefined, true]);
  assert.ok(last.find((t) => t.name === 'NEW').parent, 'its scope is stored');
  // The end hangs directly under an empty branch. With scopes it is clear that it stands behind the loop; without, it is not.
  const X = build(tag('top'), loop('L', tag('p'), gate('T', { Yes: [], No: [] })), tag('a1')).map((t, i, all) => (t.name === 'T/Yes' ? { ...t, next: id(all, 'a1') } : t.name === 'a1' ? { ...t, parentKey: id(all, 'T/Yes') } : t.name !== 'L' ? t : { ...t, attributes: (({ exitNext, ...rest }) => rest)(t.attributes) }));
  const op = { op: 'insertAfter', afterId: id(X, 'p'), step: tag('N') };
  assert.deepEqual([edit(X, op).end, edit(X, op).unclear], [id(X, 'a1'), false]);
  const bareX = X.map(({ parent, ...rest }) => rest);
  assert.deepEqual([edit(bareX, op).end, edit(bareX, op).unclear], [undefined, true]);
  // What stands behind a loop is not in it, whatever scope an older edit left there; what only a parentKey holds in the body is.
  const O = byEdit('a loop, last in the body', true);
  assert.deepEqual(loopsAround(O, id(O, 'a2')), []);
  const H = doc(['L', 'p', LOOP], ['p', null, { tag: 'L' }], ['q', null, { key: 'p', tag: 'L' }]);
  assert.equal(loopsAround(H, 'q').length, 1);
});

test('a last loop, and a step that 1.48.0 appended to a branch in it without a loop tag: no op puts it behind the loop', () => {
  const X = build(tag('top'), loop('L', gate('T', { Yes: [tag('b'), tag('sms')], No: [] }))).map((t) => { if (t.name !== 'sms') return t; const { parentContainerId, ...rest } = t; return rest; });
  assert.equal(loopEnd(X, X.find((t) => t.name === 'L')), id(X, 'sms'), 'HighLevel reads it as the step after the loop');
  const ifElse = gate('z', { A: [], B: [] });
  for (const op of [{ op: 'insertBefore', beforeId: id(X, 'sms'), step: tag('z') }, { op: 'insertAfter', afterId: id(X, 'L'), step: tag('z') }, { op: 'moveStep', stepId: id(X, 'b'), afterId: id(X, 'L') },
    { op: 'insertBefore', beforeId: id(X, 'sms'), step: ifElse, attachTailTo: 'z/A' }, { op: 'insertAfter', afterId: id(X, 'L'), step: ifElse, attachTailTo: 'z/B' }]) {
    const e = refusal(() => run(X, op));
    assert.equal(e?.code, 'EDIT_LEAVES_BEHIND', `${op.op} ${op.step?.kind ?? ''}: ${e?.message ?? 'not refused'}`);
    assert.match(e.message, /'sms' out of the branch 'T\/Yes'[^]*Open the workflow in HighLevel[^]*[Mm]ove[^]*back[^]*save/, 'first back into the branch, then save');
  }
  // What the text says, done: HighLevel gives the step its tag. Then every one of them works, and the step stays in the branch.
  const back = X.map((t) => (t.name === 'sms' ? { ...t, parentContainerId: id(X, 'L') } : t));
  for (const op of [{ op: 'insertBefore', beforeId: id(X, 'sms'), step: tag('z') }, { op: 'insertAfter', afterId: id(X, 'L'), step: tag('z') }]) {
    const got = run(back, op).templates; linked(got, op.op);
    assert.equal(got.find((t) => t.name === 'sms').parent, id(X, 'T/Yes')); assert.equal(got.find((t) => t.name === 'sms').parentContainerId, id(X, 'L'));
  }
  // Behind a loop whose end is stored, or clear, it works as before.
  const clean = build(tag('top'), loop('L', gate('T', { Yes: [tag('b')], No: [] })), tag('a1'));
  for (const doc of [clean, noEnd(clean)]) assert.equal(run(doc, { op: 'insertBefore', beforeId: id(clean, 'a1'), step: tag('z') }).templates.find((t) => t.name === 'z').next, id(clean, 'a1'));
});

test('an If/Else that has its loop tag, and a branch without one (addBranch of 1.48.0): both warnings say what is missing', () => {
  const X = build(tag('top'), loop('L', tag('p'), gate('T', { Yes: [tag('t1')], Vip: [], No: [] }))).map((t) => { if (t.name !== 'T/Vip') return t; const { parentContainerId, ...rest } = t; return rest; });
  const warned = (doc, op) => { const said = []; applyOps(structuredClone(doc), [op], { ctx: ctx('w', (m) => said.push(m)), idGen: makeSeededIdGen('w'), stepIndexCounter: {} }); return said.find((m) => /^LOOP_/.test(m)) ?? ''; };
  for (const op of [{ op: 'deleteStep', stepId: id(X, 'L') }, { op: 'insertAfter', afterId: id(X, 't1'), step: tag('N') }]) {
    assert.match(warned(X, op), /'T' \(if_else\)[^]*a branch of it has no loop tag/, op.op); assert.doesNotMatch(warned(X, op), /but it has no loop tag/);
  }
  const Y = lastLoop('No');
  for (const op of [{ op: 'deleteStep', stepId: id(Y, 'L') }, { op: 'insertAfter', afterId: id(Y, 'in1'), step: tag('N') }]) assert.match(warned(Y, op), /'NEW' \(if_else\)[^]*but it has no loop tag/, op.op);
});

test('the net alone, on what the engine would never do: each case is refused, and the text fits it', () => {
  const X = build(tag('top'), loop('L', tag('p'), gate('T', { Yes: [tag('t1')], No: [tag('t2')] })), tag('a1'));
  const T1 = { op: 'deleteContainer', containerId: id(X, 'T') };
  const after = (from, ...gone) => from.filter((t) => !gone.includes(t.name));
  const net = (op, before, now) => refusal(() => keepsTheRest(op, before, now));
  // The branch goes, and one of its steps stays. Also in a document without scopes.
  const noScopes = X.map(({ parent, ...rest }) => rest);
  for (const D of [X, noScopes]) {
    const e = net(T1, D, after(D, 'T', 'T/Yes', 'T/No', 't2'));
    assert.equal(e?.code, 'EDIT_LEAVES_BEHIND'); assert.match(e.message, /1 step\(s\)[^]*'t1'[^]*Show the names to the user/);
  }
  // No stored end, and the step behind the loop would go too: the text says where to look.
  const hung = byEdit('a loop, last in the body');
  const open = noEnd(hung);
  const e = net({ op: 'deleteContainer', containerId: id(open, 'T') }, open, after(open, 'T', 'T/Yes', 'T/Vip', 'T/No', 't1', 't2', 't3', 'a1', 'a2'));
  assert.equal(e?.code, 'EDIT_REMOVES_MORE'); assert.match(e.message, /2 step\(s\)[^]*'a1', 'a2'[^]*Open the workflow in HighLevel/);
  // dissolveContainer keeps ONE branch.
  assert.equal(net({ op: 'dissolveContainer', containerId: id(X, 'T'), keep: 'T/Yes' }, X, after(X, 'T', 'T/Yes', 'T/No'))?.code, 'EDIT_LEAVES_BEHIND');
  // An edit somewhere else gives the loop an end inside a branch.
  const old = lastLoop('No');
  const torn = old.map((t) => (t.name === 'L' ? { ...t, attributes: { ...t.attributes, exitNext: id(old, 'in1') } } : t));
  const x = net({ op: 'insertAfter', afterId: id(old, 'top') }, old, torn);
  assert.equal(x?.code, 'EDIT_LEAVES_BEHIND'); assert.match(x.message, /'in1' out of the branch 'NEW\/Yes'/);
  // A loop that stands in a branch itself goes on in that branch.
  const inG = noEnd(build(tag('top'), gate('G', { Yes: [loop('L', tag('p')), tag('a1')], No: [] })));
  assert.equal(net({ op: 'renameStep', stepId: id(inG, 'p') }, inG, inG.map((t) => (t.name === 'L' ? { ...t, attributes: { ...t.attributes, exitNext: id(inG, 'a1') } } : t))), null);
});
