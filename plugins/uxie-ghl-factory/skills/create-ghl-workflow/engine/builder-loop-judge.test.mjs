// Every edit op on random workflows with loops, judged by a reference: which steps stand in which loop, and where a loop goes on.
// It found faults that hand-written tables did not (bl-1570).
//
// The reference is a module that is not part of this repository. BUILDER_LOOP_SOURCE names it; without it the test is skipped.
// Its default export takes a list of stored steps and writes on them what HighLevel reads: `parentContainerId` on each step of a
// loop, and `attributes.exitNext` on each loop.
//   BUILDER_LOOP_SOURCE=<module> node --test builder-loop-judge.test.mjs
// A longer run: BUILDER_JUDGE_SIZE=1000 (documents) BUILDER_JUDGE_SEED=7. Stored documents, one {"T":[templates]} a line:
// BUILDER_JUDGE_DOCS=<file>. That is how the documents of an older engine version are judged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const SOURCE = process.env.BUILDER_LOOP_SOURCE;
const SIZE = Number(process.env.BUILDER_JUDGE_SIZE ?? 40);
const missing = SOURCE ? false : 'needs a reference file that is not part of this repository';

const catalog = loadCatalog();
const ctx = (seed, warn = () => {}) => ({ loc: 'L', cid: 'C', uid: 'U', companyAge: 0, idGen: makeSeededIdGen(seed), catalog, warn });
const isLeg = (t) => t?.type === 'transition' || /^branch-/.test(t?.nodeType ?? '');
const nextOf = (t) => [].concat(t?.next ?? []).filter(Boolean);

/** What HighLevel reads in a document. */
function reading(reference, T) {
  const doc = structuredClone(T).map((t) => ({ ...t, attributes: t.attributes ?? {} }));
  reference(doc);
  const byId = new Map(doc.map((t) => [t.id, t]));
  const named = new Set(doc.flatMap(nextOf));
  const kids = (id) => [...nextOf(byId.get(id)), ...doc.filter((t) => t.parentKey === id && !named.has(t.id)).map((t) => t.id)].filter((k) => byId.has(k));
  const up = new Map(); for (const t of doc) for (const k of kids(t.id)) if (!up.has(k)) up.set(k, t.id);
  const loops = doc.filter((t) => t.type === 'loop');
  const loopEndingAt = new Map(loops.filter((l) => l.attributes.exitNext).map((l) => [l.attributes.exitNext, l.id]));
  const loopOf = (id) => byId.get(id)?.parentContainerId ?? null;
  const laneOf = (id) => { const seen = new Set(); while (id && !seen.has(id)) { seen.add(id); id = loopEndingAt.get(id) ?? up.get(id); if (isLeg(byId.get(id))) return id; } return null; };
  const inside = (id) => {
    if (byId.get(id).type === 'loop') return new Set([id, ...doc.filter((t) => loopOf(t.id) === id).map((t) => t.id)]);
    const stop = loopOf(id) ? byId.get(loopOf(id)).attributes.exitNext : null;
    const out = new Set(); const go = (x) => { if (!x || x === stop || out.has(x)) return; out.add(x); kids(x).forEach(go); if (byId.get(x).type === 'loop') go(byId.get(x).attributes.exitNext); }; go(id); return out;
  };
  /** The reference worked out an end that the document does not store, or gave or took a tag: then two readings are possible. */
  const unclear = loops.some((l) => (l.attributes.exitNext ?? null) !== (T.find((t) => t.id === l.id).attributes?.exitNext ?? null));
  return { byId, loopOf, laneOf, inside, unclear };
}

/** A document that was broken before the op says nothing about the op: cut off steps, two ways to one step, a container without branches. */
function broken(T) {
  const byId = new Map(T.map((t) => [t.id, t])); const seen = new Set(); const all = T.flatMap(nextOf);
  const go = (id) => { if (!byId.has(id) || seen.has(id)) return; seen.add(id); nextOf(byId.get(id)).forEach(go); if (byId.get(id).type === 'loop') go(byId.get(id).attributes?.exitNext); }; go(T[0]?.id);
  return seen.size !== T.length || new Set(all).size !== all.length || T.some((t) => ['if_else', 'router'].includes(t.type) && !isLeg(t) && !Array.isArray(t.next));
}

/** HighLevel refuses a save where next and parentKey do not say the same: [a step, the step it stands under, which way it fails]. */
function badLinks(T) {
  const byId = new Map(T.map((t) => [t.id, t]));
  const down = T.flatMap((t) => nextOf(t).filter((n) => byId.has(n) && byId.get(n).parentKey !== t.id).map((n) => [n, t.id, 'runs to it, and it names another step before it']));
  const up = T.filter((t) => byId.has(t.parentKey) && !nextOf(byId.get(t.parentKey)).includes(t.id)).map((t) => [t.id, t.parentKey, 'is named as the step before it, and does not run to it']);
  return [...down, ...up];
}

// ── random workflows ──
function generator(seed) {
  let x = seed | 0; const rnd = () => { x = (x + 0x6d2b79f5) | 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };   // mulberry32: it does not repeat
  let n = 0; const ref = (p) => `${p}${n += 1}`;
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const email = (v) => [{ conditionType: 'contact_detail', conditionSubType: 'email', conditionOperator: '==', conditionValue: `${v}@example.com` }];
  const tag = (name = ref('s')) => ({ ref: name, kind: 'action', type: 'add_contact_tag', name, attributes: { tags: [name] } });
  const gate = (depth, inLoop, name = ref('g')) => { const kind = rnd() < 0.7 ? 'if_else' : 'router'; const names = rnd() < 0.5 ? ['A', 'B'] : ['A', 'B', 'C'];
    return { ref: name, kind, name, branches: names.map((b, i) => ({ ref: `${name}/${b}`, name: `${name}/${b}`, then: depth > 0 ? list(depth, inLoop, 2) : rnd() < 0.5 ? [tag()] : [], ...(kind === 'if_else' && i === names.length - 1 ? { else: true } : { conditions: email(`${name}${b}`) }) })) }; };
  const loop = (depth, name = ref('L')) => { const body = list(Math.min(depth, 1), true, 2); return { ref: name, kind: 'loop', name, items: '{{inboundWebhookRequest.items}}', body: body.length ? body : [tag()] }; };
  const list = (depth, inLoop, most = 3) => { const out = []; for (let i = Math.floor(rnd() * (most + 1)); i > 0; i -= 1) out.push(!inLoop && rnd() < 0.35 ? loop(depth) : tag()); if (depth > 0 && rnd() < 0.45) out.push(gate(depth - 1, inLoop)); return out; };
  return { rnd, pick, tag, gate, loop, list };
}
const place = (t, step, tail) => (isLeg(t) ? { op: 'appendToBranch', branchEntryId: t.id, step } : { op: 'insertAfter', afterId: t.id, step, ...(tail ? { attachTailTo: tail } : {}) });
function* documents(size, seed) {
  const g = generator(seed);
  for (let made = 0, tries = 0; made < size && tries < size * 20; tries += 1) {
    let T; try { T = compile({ name: 'W', triggers: [], graph: [g.tag(), ...g.list(2, false)] }, ctx(`c${tries}`))._templates; } catch { continue; }
    if (!T.some((t) => t.type === 'loop')) continue;
    for (let i = Math.floor(g.rnd() * 3); i > 0; i -= 1) {
      const step = g.rnd() < 0.5 ? g.gate(0, true) : g.rnd() < 0.5 ? g.loop(0) : g.tag();
      try { T = applyOps(structuredClone(T), [place(g.pick(T), step, step.branches ? step.branches[0].name : null)], { ctx: ctx(`e${tries}-${i}`), idGen: makeSeededIdGen(`f${tries}-${i}`), stepIndexCounter: {} }).templates; } catch { /* a loop in a loop, or a place that takes nothing */ }
    }
    made += 1;
    yield T;
    // The same as version 1.48.0 stored it: a container in a loop without its tag; and as an old builder did: without the end.
    const box = T.find((t) => Array.isArray(t.next) && t.parentContainerId);
    if (box) { const under = new Set([box.id, ...box.next]); yield T.map((t) => { if (!under.has(t.id)) return t; const { parentContainerId, ...rest } = t; return rest; }); }
    if (made % 4 === 0) yield T.map((t) => { if (t.type !== 'loop') return t; const { exitNext, ...attributes } = t.attributes; return { ...t, attributes }; });
  }
}

const TAG = { type: 'add_contact_tag', name: 'NEW', attributes: { tags: ['z'] } };
const has = (field) => [{ conditionType: 'contact_detail', conditionSubType: field, conditionOperator: 'has_value' }];
const inner = (name) => ({ ...TAG, name });
const LOOP = { kind: 'loop', name: 'NEW', items: '{{inboundWebhookRequest.items}}', body: [inner('NEW/in')] };
const LOOP_GATE = { kind: 'loop', name: 'NEW', loopOver: 'range', startNumber: '1', endNumber: '2', body: [{ kind: 'if_else', name: 'NEW/g', branches: [{ name: 'NEW/gA', conditions: has('email'), then: [inner('NEW/in')] }, { name: 'NEW/gB', else: true, then: [] }] }] };
const GATE = { kind: 'if_else', name: 'NEW', branches: [{ name: 'NEW/A', conditions: has('email'), then: [] }, { name: 'NEW/B', else: true, then: [] }] };
const ROUTER = { kind: 'router', name: 'NEW', branches: [{ name: 'NEW/A', conditions: has('email'), then: [{ ...LOOP, name: 'NEW/L' }] }, { name: 'NEW/B', branchType: 'fallback', then: [] }] };
const STEPS = [[TAG], [GATE, 'NEW/A'], [LOOP], [LOOP_GATE], [ROUTER, 'NEW/B']];
function* opsFor(T, i) {
  for (const t of T) {
    for (const [step, tail] of STEPS) {
      yield place(t, step, isLeg(t) ? null : tail);
      if (!isLeg(t)) yield { op: 'insertBefore', beforeId: t.id, step, ...(tail ? { attachTailTo: tail } : {}) };
      if (t.type === 'loop') yield { op: 'appendToBranch', branchEntryId: t.id, step };
    }
    if (isLeg(t)) continue;
    if (Array.isArray(t.next)) { yield { op: 'deleteContainer', containerId: t.id }; for (const b of t.next) { yield { op: 'deleteBranch', containerId: t.id, branch: b }; yield { op: 'dissolveContainer', containerId: t.id, keep: b }; } } else yield { op: 'deleteStep', stepId: t.id };
    yield { op: 'moveStep', stepId: t.id, afterId: T[(T.indexOf(t) * 7 + i) % T.length].id };
  }
  for (const [step] of STEPS) yield { op: 'appendStep', step };
}
const bare = (t) => { const { next, parent, parentKey, order, sibling, parentContainerId, attributes, ...rest } = t; const { exitNext, branches, ...a } = attributes ?? {}; return JSON.stringify([rest, a]); };

/** One op on one document → what is wrong with it, in words. */
function judge(reference, T, B, op, k) {
  const wrong = []; const said = []; const nm = (id) => T.find((t) => t.id === id)?.name ?? id;
  let r;
  try { r = applyOps(structuredClone(T), [op], { ctx: ctx(`n${k}`, (m) => said.push(m)), idGen: makeSeededIdGen(`m${k}`), stepIndexCounter: {} }); } catch (e) {
    const near = op.afterId ?? op.beforeId ?? op.branchEntryId;
    if (/GHL refuses a nested loop/.test(e.message) && !B.unclear && !B.loopOf(near) && !(op.op === 'appendToBranch' && B.byId.get(near).type === 'loop')) return { wrong: ['refused as a loop in a loop, and HighLevel reads no loop there'] };
    // A refusal is right when it says why. The net may only speak where the end of a loop is not stored.
    return /^EDIT_/.test(e.message) && !(B.unclear && /stored no end for the loop/.test(e.message)) ? { wrong: [`the net had to stop it: ${e.message.slice(0, 160)}`] } : { refused: `${op.op}${op.step ? ` ${op.step.kind ?? 'step'}` : ''}: ${e.message.replace(/'[^']*'/g, '…').replace(/\{.*/s, '').replace(/^\w+: /, '').slice(0, 90)}`, wrong };
  }
  const A = reading(reference, r.templates);
  const gone = new Set(T.filter((t) => !A.byId.has(t.id)).map((t) => t.id));
  let expected = new Set();
  if (op.op === 'deleteStep') expected = B.byId.get(op.stepId).type === 'loop' ? B.inside(op.stepId) : new Set([op.stepId]);
  if (op.op === 'deleteContainer') expected = B.inside(op.containerId);
  if (op.op === 'deleteBranch') expected = B.inside(op.branch);
  if (op.op === 'dissolveContainer') { expected = B.inside(op.containerId); for (const x of B.inside(op.keep)) if (x !== op.keep) expected.delete(x); }
  for (const x of gone) if (!expected.has(x)) wrong.push(`removes ${nm(x)} too`);
  for (const x of expected) if (!gone.has(x)) wrong.push(`leaves ${nm(x)}`);
  const told = said.some((m) => /^LOOP_(END_UNCLEAR|GONE_STEP_STAYS)/.test(m));
  if (told) return { told, wrong };   // the answer says that HighLevel can read the loop in another way
  for (const t of T) {
    const is = r.templates.find((x) => x.id === t.id); if (!is) continue;
    if (bare(is) !== bare(t) && t.id !== op.containerId) wrong.push(`changes ${t.name}`);
    if (op.op === 'dissolveContainer' || (op.op === 'moveStep' && t.id === op.stepId)) continue;
    if (B.loopOf(t.id) !== A.loopOf(t.id) && (!B.loopOf(t.id) || A.byId.has(B.loopOf(t.id)))) wrong.push(`moves ${t.name} ${A.loopOf(t.id) ? 'into' : 'out of'} a loop`);
    const was = B.laneOf(t.id), now = A.laneOf(t.id);
    if (was !== now && !(now && !B.byId.has(now)) && (!was || A.byId.has(was))) wrong.push(`moves ${t.name} from ${nm(was)} to ${nm(now)}`);
  }
  if (r.templates.length && broken(r.templates)) wrong.push('cuts a step off, or leaves a container without its branches');
  const before = new Set(badLinks(T).map(String));
  for (const bad of badLinks(r.templates)) if (!before.has(String(bad))) wrong.push(`${A.byId.get(bad[0]).name}: ${A.byId.get(bad[1]).name} ${bad[2]}`);
  // A loop goes on from one step of its body.
  for (const loop of r.templates.filter((t) => t.type === 'loop')) {
    const ways = r.templates.filter((t) => A.loopOf(t.id) === loop.id && nextOf(t).some((n) => A.loopOf(n) !== loop.id));
    if (ways.length > 1) wrong.push(`the loop goes on from ${ways.length} steps`);
  }
  if (op.step && !r.templates.some((t) => t.name === 'NEW')) wrong.push('the new step is not there');
  // Where the new or moved step stands, with everything that came with it.
  const at = op.afterId ?? op.beforeId ?? op.branchEntryId;
  const X = at && T.find((t) => t.id === at);
  const placed = op.op === 'moveStep' ? r.templates.find((t) => t.id === op.stepId) : r.templates.find((t) => t.name === 'NEW');
  if (X && placed && r.diff.modifiedSteps.length) {
    const loop = X.type === 'loop' && op.op === 'appendToBranch' ? at : B.loopOf(at);
    const lane = isLeg(X) ? at : B.laneOf(at);
    if (A.loopOf(placed.id) !== loop) wrong.push(`the new step stands in the loop ${nm(A.loopOf(placed.id))}, not ${nm(loop)}`);
    if (A.laneOf(placed.id) !== lane) wrong.push(`the new step stands in the branch ${nm(A.laneOf(placed.id))}, not ${nm(lane)}`);
  }
  for (const t of r.templates) if (!T.some((x) => x.id === t.id) && (t.parentContainerId ?? null) !== A.loopOf(t.id)) wrong.push(`${t.name} is stored with the loop ${nm(t.parentContainerId)}, and HighLevel reads ${nm(A.loopOf(t.id))}`);
  for (const t of r.templates) if (t.type === 'loop' && !T.some((x) => x.id === t.id)) {
    const mine = r.templates.filter((x) => x.name === 'NEW/in').map((x) => A.loopOf(x.id));
    if (!mine.length || mine.some((l) => l !== t.id)) wrong.push('the body of the new loop is not in it');
    if (A.byId.get(t.id).attributes.exitNext !== (t.attributes.exitNext ?? null) && A.byId.get(t.id).attributes.exitNext != null) wrong.push('HighLevel reads another end of the new loop');
  }
  return { wrong };
}

test('every op on random workflows with loops: HighLevel reads the result as it should be', { skip: missing }, async () => {
  const { default: reference } = await import(pathToFileURL(resolve(SOURCE)).href);
  const stored = process.env.BUILDER_JUDGE_DOCS ? readFileSync(process.env.BUILDER_JUDGE_DOCS, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).T) : null;
  const every = process.env.BUILDER_JUDGE_SIZE || stored ? 1 : 5;   // the short run takes one op in five
  const count = { documents: 0, unclear: 0, broken: 0, ops: 0, refused: 0, told: 0 }; const faults = new Map(), why = new Map(); let k = 0;
  for (const T of stored ?? documents(SIZE, Number(process.env.BUILDER_JUDGE_SEED ?? 11))) {
    if (broken(T)) { count.broken += 1; continue; }
    if (!stored) assert.deepEqual(badLinks(T), [], 'a workflow that the build and the edits made');
    const B = reading(reference, T); count.documents += 1; if (B.unclear) count.unclear += 1;
    for (const op of opsFor(T, count.documents)) {
      k += 1; if (k % every) continue;
      count.ops += 1;
      const v = judge(reference, T, B, op, k); if (v.refused) { count.refused += 1; why.set(v.refused, (why.get(v.refused) ?? 0) + 1); } if (v.told) count.told += 1;
      for (const w of new Set(v.wrong.map((x) => x.replace(/\b[sgL]\d+(\/[A-C])?/g, '…')))) { const key = `${op.op}${op.step ? ` ${op.step.kind ?? 'step'}` : ''}: ${w}`; faults.set(key, [...(faults.get(key) ?? []), `#${count.documents} ${JSON.stringify(op).slice(0, 110)}`]); }
    }
  }
  if (process.env.BUILDER_JUDGE_SIZE || stored) console.log(`${JSON.stringify(count)}\nrefused:\n${[...why].sort((x, y) => y[1] - x[1]).map(([what, n]) => `  ${n} × ${what}`).join('\n')}`);
  assert.deepEqual([...faults].sort((x, y) => y[1].length - x[1].length).map(([what, where]) => `${where.length} × ${what} (${where[0]})`).slice(0, 25), []);
  assert.ok(count.ops > (stored ? 0 : SIZE * 20), JSON.stringify(count));
});
