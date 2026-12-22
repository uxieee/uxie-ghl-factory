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

// A branch in the IR's own form: `conditions` and `op`. GHL stores them as one row of `segments`. A copied row gets new ids.
function branchForm(b, where) {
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
  if (groups.length > 1) refuse('ROUTER_ONE_GROUP', `${at} has ${groups.length} condition groups. This engine writes one group for each branch. Put the conditions into one group (conditions, with op 'and' or 'or'), or put an If/Else into the branch for the second group.`);
  if (groups.length && b.conditions?.length) refuse('ROUTER_SETTING', `${at}: the conditions are given twice, in conditions and in segments. Keep one.`);
  if (!groups.length && b.operator !== undefined && b.operator !== 'and') refuse('BRANCH_KEY', `${at}: 'operator' joins condition groups, and this branch has one. To join its conditions write op: '${b.operator}'.`);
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
  const rows = out.branches.map((b) => branchForm(b, where));
  return rows.every((b, i) => b === out.branches[i]) ? out : { ...out, branches: rows };
}

// The IR branch carries `conditions` (+ optional `op`) like an if_else branch, or `segments` as GHL stores them.
// The id is kept distinct per branch (its own id, else its ref, else its position): the duplicate check treats two branches
// with the same id as one, so an id-less shape would hide a real duplicate.
function branchShape(b, i) {
  const segments = Array.isArray(b.segments) ? b.segments
    : (Array.isArray(b.conditions) && b.conditions.length ? [{ operator: b.op ?? 'and', conditions: b.conditions }] : []);
  return { id: b.id ?? b.ref ?? `#${i}`, name: b.name, branchType: b.branchType ?? 'custom', segments };
}

// Children of a branch: the IR key is `then`, as on if_else and split.
const childrenOf = (b) => b.then ?? [];

// Every scope key of a node that holds a child sequence (not a router branch): a router inside any of them counts too.
const CHILD_SCOPES = ['onFound', 'onNotFound', 'onEvent', 'onTimeout', 'onBooked', 'onNotBooked', 'default', 'body'];

function refuse(code, message) { throw new IRError(code, message); }

function checkBranches(n, ctx) {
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
  const shapes = bs.map((b, i) => branchShape(b, i));
  const incomplete = incompleteBranchViolation(shapes);
  if (incomplete) refuse('ROUTER_BRANCH_INCOMPLETE', `${where}: branchError (GHL): ${incomplete}`);
  const dup = duplicatePairViolation(shapes);
  if (dup) refuse('ROUTER_DUPLICATE_BRANCH', `${where}: duplicateBranchError (GHL): ${dup}`);
}

/** Walk the authored graph; `routerDepth` counts the routers around a node, `inBranch` says it sits inside a router branch. */
function walk(nodes, routerDepth, inBranch, ctx) {
  for (const n of nodes ?? []) {
    if (inBranch && (n.kind === 'goto' || NOT_IN_BRANCH.has(n.type)))
      refuse('ROUTER_STEP_NOT_ALLOWED', `'${n.ref ?? n.name ?? n.type}' cannot sit inside a router branch: stepNotAllowedInBranch (GHL disallows ${[...NOT_IN_BRANCH].join(', ')} there).`);
    if (n.kind === 'router') {
      const depth = routerDepth + 1;
      if (depth > MAX_ROUTER_NESTING)
        refuse('ROUTER_NESTING_LIMIT', `router '${n.ref ?? n.name ?? 'router'}' is nested ${depth} deep: nestingLimit — Cannot nest more than ${MAX_ROUTER_NESTING} routers.`);
      checkBranches(n, ctx);
      for (const b of n.branches ?? []) walk(childrenOf(b), depth, true, ctx);
      continue;
    }
    for (const b of n.branches ?? []) walk(childrenOf(b), routerDepth, inBranch, ctx);
    for (const p of n.paths ?? []) walk(p.then, routerDepth, inBranch, ctx);
    for (const k of CHILD_SCOPES) walk(n[k], routerDepth, inBranch, ctx);
  }
}

/** Refuse, offline and with GHL's rule named, any authored router GHL would refuse on save. */
export function checkRouters(graph, ctx = {}) { walk(graph, 0, false, ctx); }
