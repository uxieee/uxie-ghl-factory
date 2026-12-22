// w6c-1 (bl-784): the offline refusals for an AUTHORED Router, in GHL's own order (router-rules.ts:223-230 for the branch
// rules, router.ts:249,414 for nesting, Router.ts:75 for the steps a branch may not hold). Each refusal carries our code and
// names GHL's rule so the caller can tell which rule fired. Evidence: console/.superpowers/sdd/release-2026-11-06/router-loop.md §3.
import { IRError } from './ir.mjs';
import { incompleteBranchViolation, duplicatePairViolation } from './router-branches.mjs';

export const MAX_ROUTER_BRANCHES = 10;   // GHL: tooManyBranches above 10
export const MAX_ROUTER_NESTING = 10;    // GHL: "Cannot nest more than 10 routers" (MAX_ROUTER_NESTING)
const NOT_IN_BRANCH = new Set(['workflow_goal', 'goto']); // GHL: stepNotAllowedInBranch

const BRANCH_TYPES = ['custom', 'fallback', 'always_run'];
const BRANCH_KEYS = ['ref', 'name', 'branchType', 'conditions', 'op', 'then', 'assocGuaranteed'];
const STORED_BRANCH_KEYS = ['id', 'segments', 'operator', 'showErrors', 'branchNameError'];   // read, or without meaning in a new branch
const isRouter = (n) => n?.kind === 'router' || ((n?.kind === undefined || n?.kind === 'action') && n?.type === 'router');

const bareRows = (rows) => rows.map(({ __conditionId, ...c }) => c);

// How to write several condition groups with one group on the branch, so that the same contacts get the steps, and get them once.
// A Router runs EVERY branch that fits, so two branches with the same steps would run them twice; an If/Else takes the first one.
function oneGroupAdvice(b, groups, siblings) {
  const join = b.operator ?? 'and';
  const opOf = (g) => g.operator ?? 'and';
  if (groups.every((g) => g.conditions.length === 1 || opOf(g) === join)) {
    return `They mean the same as one group: put all ${groups.reduce((n, g) => n + g.conditions.length, 0)} conditions into "conditions", with op: '${join}'.`;
  }
  const group = (g) => ({ op: opOf(g), conditions: bareRows(g.conditions) });
  const gate = (name, rows, no) => ({ kind: 'if_else', name, branches: [...rows, { name: 'no', else: true, then: no }] });
  /** The groups as questions of an If/Else: `yes` for who fits, `no` for everybody else. */
  const asks = (list, yes, no) => (join === 'and'
    ? list.reduceRight((then, g, i) => [gate(`${b.name}: group ${i + 1 + groups.length - list.length}`, [{ name: 'yes', ...group(g), then }], no)], yes)
    : [gate(`${b.name}: which group`, list.map((g, i) => ({ name: `group ${i + 1}`, ...group(g), then: yes })), no)]);
  const steps = '…the steps of this branch…';
  const once = 'The If/Else takes the first branch that fits, so the steps run once.'
    + (join === 'or' ? ' Do not make a Router branch of each group: every branch that fits runs, so a contact that fits two would get the steps twice.' : '');
  if (siblings.some((s) => s?.branchType === 'fallback')) {
    // The fallback asks if NO branch fits. A wider branch in the Router would take people away from it, so the question goes in front.
    const others = siblings.some((s) => s !== b && s?.branchType !== 'fallback');
    const [form] = asks(groups, others ? [steps, '…this Router without this branch and without the fallback branch…'] : [steps], [others ? '…this Router without this branch…' : '…the steps of the fallback branch…']);
    return `The Router has a fallback branch, so ask the groups in front of it. Write in place of the Router: ${JSON.stringify(form)}. ${once}`;
  }
  // Without a fallback, a wider branch does no harm: the If/Else in it asks in full.
  const form = join === 'and' ? { name: b.name, ...group(groups[0]), then: asks(groups.slice(1), [steps], []) }
    : { name: b.name, op: 'or', conditions: groups.flatMap((g) => bareRows(opOf(g) === 'or' ? g.conditions : g.conditions.slice(0, 1))), then: asks(groups, [steps], []) };
  return `Write the branch as: ${JSON.stringify(form)}. ${once}`;
}

// A branch in the IR's own form: `conditions` and `op`. GHL stores them as one row of `segments`. A copied row gets new ids.
function branchForm(b, where, siblings) {
  if (!b || typeof b !== 'object') return b;
  const at = `${where}, branch '${b.name ?? b.ref ?? '?'}'`;
  const type = b.branchType ?? 'custom';
  if (!BRANCH_TYPES.includes(type)) refuse('ROUTER_BRANCH_TYPE', `${at}: branchType '${type}' is not one of ${BRANCH_TYPES.join(', ')}. For the branch that takes everybody else use branchType: 'fallback'.`);
  const unknown = Object.keys(b).filter((k) => !BRANCH_KEYS.includes(k) && !STORED_BRANCH_KEYS.includes(k));
  if (unknown.length) {
    refuse('BRANCH_KEY', `${at} has unknown key(s) ${unknown.map((k) => `'${k}'`).join(', ')}, which nothing reads. Known: ${BRANCH_KEYS.join(', ')}.`
      + (unknown.includes('else') ? " The branch of a Router that takes everybody else is branchType: 'fallback', without conditions." : ''));
  }
  const groups = Array.isArray(b.segments) ? b.segments.filter((s) => s?.conditions?.length) : [];
  for (const word of [b.op, ...groups.map((g) => g.operator), groups.length > 1 ? b.operator : undefined]) {
    if (word !== undefined && word !== 'and' && word !== 'or') refuse('BRANCH_OP', `${at}: op must be 'and' or 'or', got ${JSON.stringify(word)}.`);
  }
  if (groups.length > 1) refuse('ROUTER_ONE_GROUP', `${at} has ${groups.length} condition groups, and this engine writes one group for each branch. ${oneGroupAdvice(b, groups, siblings)}`);
  if (groups.length && b.conditions?.length) refuse('ROUTER_SETTING', `${at}: the conditions are given twice, in conditions and in segments. Keep one.`);
  const joins = groups.length ? groups[0].operator === undefined && b.op === undefined && groups[0].conditions.length > 1 : true;   // nothing else says how the conditions are joined
  if (joins && b.operator !== undefined && b.operator !== 'and') refuse('BRANCH_KEY', `${at}: 'operator' joins condition groups, and this branch has one. To join its conditions write op: '${b.operator}'.`);
  if (b.segments === undefined && b.operator === undefined) return b;
  const { segments, operator, ...out } = b;
  if (groups.length) {
    out.conditions = groups[0].conditions.map(({ __conditionId, ...c }) => c);
    if (out.op === undefined && groups[0].operator !== undefined) out.op = groups[0].operator;
  }
  return out;
}

// The settings GHL stores in `attributes`: routerName, version and the branch rows.
export function routerForm(n) {
  if (!isRouter(n)) return n;
  const where = `router '${n.name ?? n.ref ?? 'router'}'`;
  let out = n;
  if (n.attributes && typeof n.attributes === 'object') {
    const { attributes, ...rest } = n;
    const { routerName, version, branches, type, ...other } = attributes;
    const extra = Object.keys(other).filter((k) => other[k] !== undefined);
    if (extra.length) refuse('ROUTER_SETTING', `${where}: ${extra.map((k) => `'${k}'`).join(', ')} in attributes is not a setting of a Router (routerName, version, branches).`);
    if (branches !== undefined && n.branches !== undefined) refuse('ROUTER_SETTING', `${where}: branches is given twice, beside attributes and in it. Keep one.`);
    if (routerName !== undefined && n.name !== undefined && routerName !== n.name) refuse('ROUTER_SETTING', `${where}: the name is given twice, as '${n.name}' and as attributes.routerName '${routerName}'. Keep one.`);
    out = { ...rest, ...(rest.name === undefined && routerName !== undefined ? { name: routerName } : {}), ...(branches !== undefined ? { branches } : {}) };
  }
  if (!Array.isArray(out.branches)) return out;
  const rows = out.branches.map((b) => branchForm(b, where, out.branches));
  return rows.every((b, i) => b === out.branches[i]) ? out : { ...out, branches: rows };
}

// The IR branch carries `conditions` (+ optional `op`) like an if_else branch, or `segments` as GHL stores them.
// The id is kept distinct per branch (its own id, else its ref, else its position): the duplicate check treats two branches
// with the same id as one, so an id-less shape would hide a real duplicate.
function branchShape(b, i, full) {
  const segments = Array.isArray(b.segments) ? b.segments
    : (Array.isArray(b.conditions) && b.conditions.length ? [{ operator: b.op ?? 'and', conditions: b.conditions.map(full) }] : []);
  return { id: b.id ?? b.ref ?? `#${i}`, name: b.name, branchType: b.branchType ?? 'custom', segments };
}

// Children of a branch: the IR key is `then`, as on if_else and split.
const childrenOf = (b) => b.then ?? [];

// Every scope key of a node that holds a child sequence (not a router branch): a router inside any of them counts too.
const CHILD_SCOPES = ['onFound', 'onNotFound', 'onEvent', 'onTimeout', 'onBooked', 'onNotBooked', 'default', 'body'];

function refuse(code, message) { throw new IRError(code, message); }

function checkBranches(n, ctx, full) {
  const bs = n.branches ?? [];
  const where = `router '${n.ref ?? n.name ?? 'router'}'`;
  if (!bs.length && ctx.pinIds !== true) {   // a stored one is replayed as it is
    refuse('ROUTER_NO_BRANCHES', `${where} needs at least one branch: GHL refuses a Router without one ("Array must contain at least 1 element"). `
      + 'Write "branches": [{"name": "…", "conditions": [{…}], "then": [{…}]}], and {"name": "…", "branchType": "fallback", "then": [{…}]} for everybody else.');
  }
  if (bs.length > MAX_ROUTER_BRANCHES)
    refuse('ROUTER_BRANCH_LIMIT', `${where} has ${bs.length} branches: tooManyBranches (GHL allows at most ${MAX_ROUTER_BRANCHES}).`);
  const fallbacks = bs.filter((b) => b.branchType === 'fallback').length;
  if (fallbacks > 1) refuse('ROUTER_FALLBACK_LIMIT', `${where} has ${fallbacks} fallback branches: fallbackExists (GHL allows one).`);
  if (fallbacks === 1 && bs.some((b) => b.branchType === 'always_run'))
    refuse('ROUTER_ALWAYS_RUN_FALLBACK', `${where} has an always-run branch and a fallback: alwaysRunFallbackConflict (GHL does not allow both).`);
  const extra = bs.find((b) => ['fallback', 'always_run'].includes(b.branchType) && b.conditions?.length);
  if (extra && ctx.pinIds !== true) {
    refuse('ROUTER_CONDITIONS_UNUSED', `${where}, branch '${extra.name ?? extra.ref ?? '?'}': branchType '${extra.branchType}' takes no conditions. ${extra.branchType === 'fallback' ? 'It runs for everybody that fits no other branch' : 'It runs for everybody'}, so the conditions here would do nothing. `
      + 'To ask the conditions, leave branchType out. For everybody, leave the conditions out.');
  }
  const shapes = bs.map((b, i) => branchShape(b, i, full));
  const incomplete = incompleteBranchViolation(shapes);
  if (incomplete) refuse('ROUTER_BRANCH_INCOMPLETE', `${where}: branchError (GHL): ${incomplete}`);
  const dup = duplicatePairViolation(shapes);
  if (dup) refuse('ROUTER_DUPLICATE_BRANCH', `${where}: duplicateBranchError (GHL): ${dup}`);
}

/** Walk the authored graph; `routerDepth` counts the routers around a node, `inBranch` says it sits inside a router branch. */
function walk(nodes, routerDepth, inBranch, ctx, full) {
  for (const n of nodes ?? []) {
    if (inBranch && (n.kind === 'goto' || NOT_IN_BRANCH.has(n.type)))
      refuse('ROUTER_STEP_NOT_ALLOWED', `'${n.ref ?? n.name ?? n.type}' cannot sit inside a router branch: stepNotAllowedInBranch (GHL disallows ${[...NOT_IN_BRANCH].join(', ')} there).`);
    if (n.kind === 'router') {
      const depth = routerDepth + 1;
      if (depth > MAX_ROUTER_NESTING)
        refuse('ROUTER_NESTING_LIMIT', `router '${n.ref ?? n.name ?? 'router'}' is nested ${depth} deep: nestingLimit — Cannot nest more than ${MAX_ROUTER_NESTING} routers.`);
      checkBranches(n, ctx, full);
      for (const b of n.branches ?? []) walk(childrenOf(b), depth, true, ctx, full);
      continue;
    }
    for (const b of n.branches ?? []) walk(childrenOf(b), routerDepth, inBranch, ctx, full);
    for (const p of n.paths ?? []) walk(p.then, routerDepth, inBranch, ctx, full);
    for (const k of CHILD_SCOPES) walk(n[k], routerDepth, inBranch, ctx, full);
  }
}

/** Refuse, offline and with GHL's rule named, any authored router GHL would refuse on save. `full` writes a condition out from its
 *  short form ({conditionType: 'contact_detail', tag: 'vip'}), as an If/Else does: GHL's rules ask for the written-out one. */
export function checkRouters(graph, ctx = {}, full = (c) => c) { walk(graph, 0, false, ctx, full); }
