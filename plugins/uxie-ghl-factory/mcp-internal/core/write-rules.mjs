// Which read decides after a write that ended without a clear answer: one row for EVERY write tool.
// test/honest-writes.test.mjs refuses a write tool that has no row, and a write route that no row explains.
//
//   next      (args, data) => {tool, args}: the read that the answer names when it stays unclear.
//   writes    the rules (core/honest-writes.mjs): created, changed, watched.
//   inTool    the tool itself calls core/read-back.mjs; the net only catches what it leaves out.
//   noRead    {'METHOD /path': why}, or one reason for the whole tool: no read is made; the answer is "unclear".
//   reads     POST routes that store nothing: they read, or clear a cache.
//   also      (data) => one more sentence for an answer that is not "saved": what the user must know at once.
//   leaveAlone  why this tool needs no net: it stores nothing, or it has its own answer for this case.
import { BOT_FLOW_RULE, NO_SECOND_BUILD } from '../../skills/create-ghl-workflow/engine/bot-flow.mjs';
import { readAllFolders } from '../../skills/create-ghl-workflow/engine/folders.mjs';
import { stripNullNext } from '../../skills/create-ghl-workflow/engine/terminals.mjs';
import { verifyEdit } from './edit-verify.mjs';
import { listAllDocuments } from './funnel-create.mjs';
import { changed, created, route, showsBody, watched } from './honest-writes.mjs';
import { listRedirects } from './redirects.mjs';

const e = encodeURIComponent;
const at = (tool, ...keys) => (a) => ({ tool, args: Object.fromEntries(['locationId', ...keys].map((k) => [k, a[k]])) });
const loc = (a) => ({ locationId: a.locationId });
const raw = (path) => (a, d) => ({ tool: 'raw_request', args: { ...loc(a), method: 'GET', path: path(a, d) } });

/** The rows of a list answer; no array is a failed read, never an empty list. */
const rowsIn = (...keys) => (json) => {
  const rows = [json, ...keys.map((k) => json?.[k]), ...keys.map((k) => json?.data?.[k]), json?.data].find(Array.isArray);
  if (!rows) throw new Error('the list answered without rows');
  return rows;
};
const MOST_PAGES = 60;
const tooLong = (rows) => Object.assign(new Error(`the list has ${rows} rows: it is too long to compare here`), { tooLong: true });
/**
 * A list in pages: path(offset, last row) → the path of one page. A list that is too long is given up at its first page, by
 * its own count: to read 60 pages of it proves nothing. created() then ends its reads at once.
 */
const paged = (keys, size, path) => async (ctx) => {
  const all = [];
  for (let page = 0; page < MOST_PAGES; page += 1) {
    const json = await ctx.get(path(ctx, all.length, all.at(-1)), ctx.options);
    const rows = rowsIn(...keys)(json);
    all.push(...rows);
    if (rows.length < size) return all;
    const count = Number(json.count ?? json.total ?? json.totalCount);
    if (count >= MOST_PAGES * size) throw tooLong(count);
  }
  throw tooLong(`more than ${all.length}`);
};
const oneList = (keys, path) => async (ctx) => rowsIn(...keys)(await ctx.get(path(ctx), ctx.options));

const folders = async (ctx) => {
  const { folders: rows, error } = await readAllFolders((m, p) => ctx.call(m, p), e(ctx.args.locationId));
  if (!rows) throw new Error(error);
  return rows;
};
const workflowsNamed = (nameOf) => oneList(['rows'], (ctx) => `/workflow/${e(ctx.args.locationId)}/list?${new URLSearchParams({ type: 'workflow', limit: '100', offset: '0',
  sortBy: 'name', sortOrder: 'asc', includeCustomObjects: 'true', includeObjectiveBuilder: 'true', search: nameOf(ctx.body) })}`);
const withId = (row) => ({ ...row, id: row.id ?? row._id });
const parentOf = (x) => x?.parentId || null;
const samePlace = (row, body) => parentOf(row) === parentOf(body);

const newWorkflow = (key) => created({ on: 'POST /workflow/{loc}', kind: 'workflow', list: workflowsNamed((b) => b[key]), name: (b) => b[key], inPlace: samePlace, json: withId });
const aiStatus = (v, { body }) => Object.entries(body.data).every(([k, want]) => v?.[k] === want);
const colors = rowsIn('customColors', 'colors', 'items');
const redirects = async (ctx) => {
  const { rows, truncated } = await listRedirects({ call: ctx.call }, ctx.args.locationId, '');
  if (!rows || truncated) throw new Error('the redirect list could not be read in full');
  return rows;
};
const blogPages = (path, key) => paged([key], 5, (ctx, offset) => `${path(ctx)}&limit=5&offset=${offset}`);
const blogOf = (ctx) => ctx.body.blogId ?? new URLSearchParams(ctx.seen('/blogs/posts/all').at(-1).path.split('?')[1]).get('blogId');
const blogPosts = blogPages((ctx) => `/blogs/posts/all?locationId=${ctx.args.locationId}&blogId=${blogOf(ctx)}`, 'blogs');
const taxonomy = (kind) => [
  created({ on: `POST /blogs/${kind}`, kind: kind === 'categories' ? 'category' : 'author', list: blogPages((ctx) => `/blogs/${kind}?locationId=${ctx.args.locationId}`, kind),
    name: (b) => b.label ?? b.name, nameOf: (r) => r.label ?? r.name }),
  changed({ on: `PUT /blogs/${kind}/{id}`, again: `/blogs/${kind}` }),
  changed({ on: `POST /blogs/${kind}/update-canonical`, again: `/blogs/${kind}` }),
];
// 10 is the only page size that is proven on these lists: a list that is cut at 10 of 100 would look complete.
const storeRows = (path) => paged(['rows', 'data'], 10, (ctx, offset) => `${path}?altId=${ctx.args.locationId}&altType=location&limit=10&offset=${offset}`);
const store = (path, kind) => created({ on: `POST ${path}`, kind, list: storeRows(path) });
const platform = (path, one, kind) => [
  created({ on: `POST /locations/{loc}/${path}`, kind, again: `/locations/{loc}/${path}`, rows: rowsIn(path), json: (row) => ({ [one]: row }) }),
  changed({ on: `PUT /locations/{loc}/${path}/{id}`, again: `/locations/{loc}/${path}` }),
  changed({ on: `DELETE /locations/{loc}/${path}/{id}`, again: `/locations/{loc}/${path}` }),
];
const views = '/conversations/filters/custom-views';
const pendingStudio = 'the turn runs on its own after the answer, and its outcome is a separate read';

// Routes of the workflow builder that only check something.
const CHECKS = ['POST /workflow/{loc}/{wid}/validate-workflows', 'POST /workflow/{loc}/validate-assets', 'POST /workflow/{loc}/email/validate-from-email', 'POST /workflow/custom-code/run-test'];
/** A request that judges what it is sent, or computes something from it, and stores nothing. For core/foreign-accounts.mjs. */
const ONLY_CHECKS = [...CHECKS, 'POST /workflow/{loc}/scheduler-trigger/preview'].map(route);
export const onlyChecks = (method, path) => ONLY_CHECKS.some((r) => r.test(`${String(method).toUpperCase()} ${path}`));

export const WRITE_RULES = {
  // ---- agents ----
  create_convai_agent: { next: at('get_ai_configuration_bundle'),
    writes: [created({ on: 'POST /ai-employees/employees', kind: 'agent', name: (b) => b.employeeName ?? b.name, nameOf: (r) => r.employeeName ?? r.name, json: withId,
      list: paged(['employees'], 25, (ctx, offset, last) => `/ai-employees/employees/search?locationId=${e(ctx.args.locationId)}&limit=25${last ? `&startAfter=${e(last.id ?? last._id)}` : ''}`) })],
    noRead: { 'POST /ai-employees/actions': 'the tool does not read the actions of the new agent' } },
  update_convai_agent: { next: at('get_ai_configuration_bundle'),
    writes: [changed({ on: 'PUT /ai-employees/employees/{agentId}', again: '/ai-employees/employees/{agentId}' })] },
  create_voiceai_agent: { next: at('get_ai_configuration_bundle'),
    noRead: { 'POST /voice-ai/agents': 'the create sends no name, so a new agent cannot be told from somebody else\'s',
      'PUT /voice-ai/agents/{agentId}?publishAgent=true&mode=update': 'the tool reads the new agent only after its last write',
      'POST /voice-ai/actions': 'the tool does not read the actions of the new agent' } },
  update_voiceai_agent: { next: at('get_ai_configuration_bundle'),
    // The read is the whole agent, but it keeps the fields in other places and under other names (agentSettings): the tool's own check knows them.
    writes: ['PUT', 'PATCH'].map((method) => changed({ on: `${method} /voice-ai/agents/{agentId}`, again: '/voice-ai/agents/{agentId}', seesAll: true })) },
  set_agent_deployment: { next: at('get_ai_configuration_bundle'),
    writes: [
      created({ on: 'POST /agent-deployment/routing-config/configs', kind: 'deployment row', again: '/agent-deployment/routing-config/configs',
        rows: rowsIn('configs', 'rows'), match: showsBody, json: withId }),
      changed({ on: 'PATCH /agent-deployment/routing-config/configs/{rowId}', again: '/agent-deployment/routing-config/configs' }),
    ] },
  set_convai_outbound: { next: raw((a) => `/agent-deployment/outbound-triggers?locationId=${e(a.locationId)}&agentId=${e(a.agentId)}`),
    also: (d) => (!d.partialProgress ? '' : d.partialProgress.armedAfter === true ? 'The agent IS ARMED now: it can start conversations on its own. Switch it off if that is not wanted.'
      : d.partialProgress.armedAfter === null ? 'Whether the agent is armed is NOT KNOWN (data.partialProgress.armedAfter null).' : 'The agent is not armed.'),
    writes: [
      ...['configs', 'triggers'].map((kind) => created({ on: `POST /agent-deployment/outbound-${kind}`, kind: `outbound ${kind.slice(0, -1)}`,
        again: `/agent-deployment/outbound-${kind}`, rows: rowsIn(kind, 'rows'), match: showsBody, json: withId })),
      changed({ on: 'PATCH /agent-deployment/outbound-configs/{configId}', again: '/agent-deployment/outbound-configs' }),
      changed({ on: 'PUT /agent-deployment/outbound-triggers/{triggerId}', again: '/agent-deployment/outbound-triggers' }),
    ] },
  create_studio_agent: { next: at('get_ai_configuration_bundle'), noRead: 'the agent builder runs for minutes and saves on its own' },
  set_contact_ai_status: { next: at('get_contact_ai_status', 'contactId'),
    writes: [changed({ on: 'PUT /conversations-ai/employeeConfigs/{configId}', again: '/conversations-ai/employeeConfigs', saved: aiStatus })] },
  manage_thread_ai: { next: (a) => ({ tool: 'manage_thread_ai', args: { ...loc(a), conversationId: a.conversationId, action: 'read' } }),
    writes: [changed({ on: 'PUT /conversations-ai/employeeConfigs/{id}', again: '/conversations-ai/employeeConfigs', saved: aiStatus })] },

  // ---- workflows ----
  edit_workflow: { next: at('get_workflow_digest', 'workflowId'), inTool: true, reads: CHECKS },
  repair_workflow: { next: at('get_workflow_digest', 'workflowId'), inTool: true, reads: CHECKS },
  publish_workflow: { next: at('get_workflow_digest', 'workflowId'), inTool: true, reads: CHECKS },
  build_workflow: { next: (a, d) => (d.wid ? { tool: 'get_workflow_digest', args: { ...loc(a), workflowId: d.wid } }
    : { tool: 'list_workflows', args: { ...loc(a), search: a.spec?.name ?? '' } }),
  also: (d) => (!d.wid ? '' : d.botFlow ? `The flow EXISTS. ${BOT_FLOW_RULE} ${NO_SECOND_BUILD} Add what is missing with edit_workflow.`
    : 'The workflow EXISTS as a draft: do not build it again, add what is missing with edit_workflow.'),
  reads: CHECKS,
  writes: [newWorkflow('name'), ...platform('tags', 'tag', 'tag').slice(0, 1),
    changed({ on: 'PUT /workflow/{loc}/{wid}/auto-save', path: (ctx) => ctx.path.split('?')[0].replace(/\/auto-save$/, '?includeScheduledPauseInfo=true'),
      start: { templates: [] }, part: (j) => ({ templates: j?.workflowData?.templates ?? [] }),
      saved: (v, { body }) => verifyEdit(stripNullNext(body.workflowData?.templates), [], stripNullNext(v.templates)).answer === 'saved' }),
    created({ on: 'POST /workflow/{loc}/trigger', kind: 'trigger', ownParent: true, match: (row, body) => row.type === body.type && row.name === body.name,
      list: oneList(['triggers', 'data'], (ctx) => `/workflow/${e(ctx.args.locationId)}/trigger?${new URLSearchParams({ workflowId: ctx.body.workflowId })}`), json: withId })],
  noRead: { '*': 'one of the many writes of a build; the workflow itself shows what landed' } },
  // As a NEW workflow, the one that the call names is the source, and it does not change: the read must find the new one.
  restore_workflow_version: { next: (a, d) => { const made = d.to?.workflowId ?? d.partialProgress?.workflowCreated;
    return a.asNewWorkflowName && !made ? { tool: 'list_workflows', args: { ...loc(a), search: a.asNewWorkflowName } } : { tool: 'get_workflow_digest', args: { ...loc(a), workflowId: a.asNewWorkflowName ? made : a.workflowId } }; },
    also: ({ partialProgress: p }) => (p?.documentSaved === false && !p.workflowCreated ? 'The steps are as before, but triggers are replaced already, all or some: preview and restore again, that does both anew.' : ''),
    writes: [newWorkflow('name'),
      changed({ on: 'PUT /workflow/{loc}/{wid}', again: '/workflow/{loc}/{wid}', saved: () => false, json: (v) => v }),
      changed({ on: 'DELETE /workflow/{loc}/trigger/{tid}', again: '/workflow/{loc}/trigger' })],
    reads: CHECKS,
    noRead: { 'POST /workflow/{loc}/trigger': 'the restore puts the old triggers back one by one; the workflow shows what landed',
      'PUT /workflow/{loc}/change-status': 'core/public-guard.mjs sends it and reads the status after it' } },
  unpublish_workflows: { next: (a) => ({ tool: 'list_workflows', args: { ...loc(a), ids: a.workflowIds } }), inTool: true },
  set_workflow_error_alerts: { next: at('get_account_workflow_overview'),
    writes: ['users', 'is-active'].map((k) => changed({ on: `PUT /workflow/{loc}/error-notification/settings/${k}`, again: '/workflow/{loc}/error-notification/settings', seesAll: true })) },
  create_workflow_folder: { next: at('list_workflow_folders'),
    writes: [created({ on: 'POST /workflow/{loc}/directory', kind: 'folder', list: folders, inPlace: samePlace, json: withId }),
      changed({ on: 'PUT /workflow/{loc}/rename-directory/{folderId}', again: '/workflow/{loc}/list' })] },
  duplicate_workflow: { next: (a) => ({ tool: 'list_workflows', args: { ...loc(a), search: a.newName } }), writes: [newWorkflow('new_workflow_name')] },
  move_workflows: { next: (a) => ({ tool: 'list_workflows', args: { ...loc(a), ids: a.workflowIds } }),
    writes: [watched({ on: 'PUT /workflow/{loc}/move' }), watched({ on: 'PUT /workflow/{loc}/move-directory/{wid}' })] },
  rename_workflow: { next: (a) => ({ tool: 'list_workflows', args: { ...loc(a), ids: a.renames.map((r) => r.workflowId) } }),
    writes: [changed({ on: 'PUT /workflow/{loc}/rename-workflow/{wid}', again: '/workflow/{loc}/{wid}' })] },
  copy_workflow_to_location: { next: (a) => ({ tool: 'list_workflows', args: { locationId: a.targetLocationId, sort: { field: 'createdAt', direction: 'desc' } } }),
    writes: [watched({ on: 'POST /workflow/{loc}/{wid}/copy-workflow' })] },
  create_custom_field_folder: { next: raw((a) => `/locations/${e(a.locationId)}/customFields/search?documentType=folder&model=${e(a.model ?? 'contact')}&skip=0&limit=1000`),
    writes: [created({ on: 'POST /locations/{loc}/customFields', kind: 'custom-field folder', again: '/locations/{loc}/customFields/search', rows: rowsIn('customFieldFolders'),
      json: (row) => ({ customFieldFolder: row }) })] },
  pin_webhook_sample: { next: raw((a) => `/hooks/inbound-webhook-request/reference/${e(a.triggerId)}?locationId=${e(a.locationId)}`),
    noRead: { 'POST /hooks/{loc}/webhook-trigger/{triggerId}': 'the hook starts the workflow for this sample, and the pin comes after it',
      'PUT /hooks/inbound-webhook-request/set-as-reference/{requestId}': 'the tool reads the pinned sample only after an accepted pin' } },
  fast_forward_contacts: { next: at('get_contacts_at_step', 'workflowId', 'stepId'), inTool: true },
  declare_ab_test_winner: { next: at('get_ab_test_stats', 'workflowId', 'stepId'), noRead: 'the tool has no read of the winner' },
  test_custom_webhook: { next: at('get_workflow_digest', 'workflowId'), inTool: true },
  test_custom_code: { next: null, noRead: 'the code may have run, and no read shows it. It can call other systems, so a second run can act twice' },
  get_account_workflow_overview: { leaveAlone: 'its POST counts trigger logs: a read' },

  // ---- courses ----
  build_course: { next: (a, d) => (d.created?.productId ? { tool: 'get_course', args: { ...loc(a), courseId: d.created.productId } } : { tool: 'list_courses', args: loc(a) }),
    writes: [created({ on: 'POST /membership/locations/{loc}/products', kind: 'course', name: (b) => b.title, nameOf: (r) => r.title, json: withId,
      list: oneList(['products'], (ctx) => `/membership/locations/${e(ctx.args.locationId)}/products?doNotIncludeOffers=true&sendCustomizations=true`) })],
    noRead: { '*': 'one of the many writes of a course build; the course itself shows what landed' } },
  set_course_access: { next: (a, d) => (d.productId ? { tool: 'get_course_progress', args: { ...loc(a), courseId: d.productId } } : raw(() => `/membership/locations/${e(a.locationId)}/offers/${e(a.offerId)}`)(a, d)),
    writes: [watched({ on: 'POST /membership/smart-list/attach-offer-user' }), watched({ on: 'DELETE /membership/smart-list/user-offer-management' })] },
  edit_quiz_questions: { next: raw((a) => `/membership/locations/${e(a.locationId)}/assessments/quiz/questions/${e(a.quizId)}`),
    writes: [changed({ on: 'POST /membership/locations/{loc}/assessments/quiz/questions', again: '/membership/locations/{loc}/assessments/quiz/questions/{quizId}', adds: true, saved: () => false })] },

  // ---- AI Studio ----
  get_studio_preview: { leaveAlone: 'its POST wakes the preview machine; a second one finds it awake' },
  create_studio_site: { next: at('list_studio_sites'),
    writes: [created({ on: 'POST /vibe-ai/projects', kind: 'site', json: (row) => ({ project: withId(row) }),
      list: oneList(['projects'], (ctx) => `/vibe-ai/projects?alt_id=${e(ctx.args.locationId)}&alt_type=location`) })] },
  generate_studio_site: { next: at('get_studio_site_history', 'projectId'), noRead: pendingStudio, reads: ['POST /v1/projects/highlevel-backend/databases/vibe-platform/documents:runQuery'] },
  answer_studio_question: { next: at('get_studio_site_history', 'projectId'), noRead: pendingStudio },
  cancel_studio_generation: { next: at('get_studio_generation_status', 'projectId', 'messageId'), noRead: pendingStudio },
  set_studio_secrets: { next: raw((a) => `/vibe-ai/projects/${e(a.projectId)}/secrets?alt_id=${e(a.locationId)}&alt_type=location`), noRead: 'HighLevel shows the names of the secrets, never their values' },
  publish_studio_site: { next: at('get_studio_site', 'projectId'),
    writes: [changed({ on: 'POST /vibe-ai/projects/{projectId}/publish', again: '/vibe-ai/projects/{projectId}', saved: (v, { body }) => Boolean(v?.published_at) && String(v.published_version_id) === String(body.version_id) })] },
  unpublish_studio_site: { next: at('get_studio_site', 'projectId'),
    writes: [changed({ on: 'POST /vibe-ai/projects/{projectId}/unpublish', again: '/vibe-ai/projects/{projectId}', saved: (v) => v?.published_at === null })] },

  // ---- forms, snapshots, pipelines, lists ----
  create_form: { next: (a) => ({ tool: 'list_forms', args: { ...loc(a), query: a.name } }),
    writes: [created({ on: 'POST /forms/', kind: 'form', inPlace: (row, body) => !body.parentId || samePlace(row, body), json: (row) => ({ form: { ...row, _id: row._id ?? row.id } }),
      list: paged(['forms'], 50, (ctx, skip) => `/forms/?${new URLSearchParams({ locationId: ctx.args.locationId, skip: String(skip), limit: '50', productType: 'form', type: 'form', query: ctx.body.name })}`) }),
    watched({ on: 'POST /forms/{id}' })] },
  update_form_data: { next: at('get_form', 'formId'), writes: [changed({ on: 'POST /forms/{id}', again: '/forms/{id}' })] },
  push_snapshot: { next: (a) => ({ tool: 'get_snapshot_loads', args: { ...loc(a), what: 'in_progress', snapshotId: a.snapshotId } }), noRead: 'the push waits in a queue; the loads show it later' },
  create_snapshot: { next: at('list_snapshots'),
    writes: [created({ on: 'POST /snapshots-appengine/v2/snapshots', kind: 'snapshot', json: (row) => ({ snapshot: withId(row) }),
      list: paged(['snapshots'], 100, (ctx, skip) => { const companyId = new URLSearchParams(ctx.path.split('?')[1]).get('companyId');
        return `/snapshots/v2/${e(companyId)}?${new URLSearchParams({ companyId, skip: String(skip), limit: '100', type: 'own' })}`; }) })] },
  refresh_snapshot: { next: at('get_snapshot_contents', 'snapshotId'), noRead: 'the refresh runs in the background for minutes' },
  manage_snapshot: { next: at('get_snapshot_contents', 'snapshotId'),
    writes: [changed({ on: 'DELETE /snapshots-appengine/snapshot/{snapshotId}', again: '/snapshots/v2/{companyId}' }),
      changed({ on: 'POST /snapshots-appengine/snapshot/{snapshotId}/update', again: '/snapshots/v2/{companyId}' }),
      watched({ on: 'POST /snapshots/{snapshotId}/assets-status' }), watched({ on: 'PATCH /snapshots/{snapshotId}/assets-status' })] },
  edit_pipeline: { next: raw((a) => `/opportunities/pipelines?locationId=${e(a.locationId)}`), reads: ['POST /opportunities/search'],
    writes: [watched({ on: 'PUT /opportunities/{opportunityId}' }), changed({ on: 'PUT /opportunities/pipelines/{pipelineId}', again: '/opportunities/pipelines' })] },
  create_smart_list: { next: at('check_smart_lists'), reads: ['POST /contacts/search/2'],
    writes: [created({ on: 'POST /contacts/smartlist/', kind: 'smart list', name: (b) => b.listName, nameOf: (r) => r.listName ?? r.name, json: (row) => ({ smartList: withId(row) }),
      list: async (ctx) => { if (!ctx.gw.uid) throw new Error('the smart list read needs a user id');
        return rowsIn('smartLists')(await ctx.get(`/contacts/smartlist/search?${new URLSearchParams({ locationId: ctx.args.locationId, userId: ctx.gw.uid, transform: 'true' })}`, ctx.options)); } })] },

  // ---- brand kit, stores ----
  create_brand_voice: { next: at('list_brand_voices'),
    writes: [created({ on: 'POST /brand-boards/voices/', kind: 'brand voice', again: '/brand-boards/voices/{locationId}', rows: rowsIn('brandVoices', 'voices', 'items') })] },
  create_custom_color: { next: at('list_custom_colors'),
    writes: [created({ on: 'POST /brand-boards/custom-colors/', kind: 'color', list: async (ctx) => colors(await ctx.get(`/brand-boards/custom-colors/${ctx.args.locationId}`, ctx.options)) })] },
  update_custom_color: { next: at('list_custom_colors'), writes: [changed({ on: 'PUT /brand-boards/custom-colors/{locationId}/{colorId}', again: '/brand-boards/custom-colors/{locationId}' })] },
  delete_custom_color: { next: at('list_custom_colors'), writes: [changed({ on: 'DELETE /brand-boards/custom-colors/{locationId}/{colorId}', again: '/brand-boards/custom-colors/{locationId}' })] },
  import_custom_colors: { next: at('list_custom_colors'), writes: [changed({ on: 'POST /brand-boards/custom-colors/import', again: '/brand-boards/custom-colors/{locationId}', adds: true, saved: () => false })] },
  set_custom_font_fallback: { next: at('list_custom_fonts'), writes: [changed({ on: 'PATCH /brand-boards/custom-fonts/{locationId}/{fontId}', again: '/brand-boards/custom-fonts/{locationId}' })] },
  delete_custom_font: { next: (a, d) => (a.place === 'page_font' ? raw(() => `/funnels/custom-fonts?locationId=${a.locationId}`) : at('list_custom_fonts'))(a, d), writes: [changed({ on: 'DELETE /brand-boards/custom-fonts/{locationId}/{fontId}', again: '/brand-boards/custom-fonts/{locationId}' }), changed({ on: 'DELETE /funnels/custom-fonts/{fontId}', again: '/funnels/custom-fonts' })] },
  create_shipping_profile: { next: at('list_shipping_profiles'), writes: [store('/store/shipping-profile', 'shipping profile')] },
  update_shipping_profile: { next: at('list_shipping_profiles'), writes: [changed({ on: 'PUT /store/shipping-profile/{profileId}', again: '/store/shipping-profile' })] },
  delete_shipping_profile: { next: at('list_shipping_profiles'), writes: [changed({ on: 'DELETE /store/shipping-profile/{profileId}', again: '/store/shipping-profile' })] },
  create_pickup_location: { next: at('list_pickup_locations'), writes: [store('/store/pickup-store', 'pickup location')] },
  update_pickup_location: { next: at('list_pickup_locations'), writes: [changed({ on: 'POST /store/pickup-store', again: '/store/pickup-store' }), changed({ on: 'PATCH /store/pickup-store/update-active', again: '/store/pickup-store' })] },
  // The tool reads the file by its id at the end. After a lost answer the id of a new file is not known, and two files may have one name.
  attach_file_to_field: { next: raw((a) => (a.contactId ? `/contacts/${a.contactId}` : a.opportunityId ? `/opportunities/${a.opportunityId}` : `/objects/${a.objectKey}/records/${a.recordId}?locationId=${a.locationId}`)), noRead: 'a file has two steps, the file and then the field; the field itself shows which files stand in it' },
  upload_media_file: { next: raw((a) => (a.replaceFileId ? `/medias/file/get-hierarchy?altId=${a.locationId}&altType=location&fileId=${a.replaceFileId}` : `/medias/files?altId=${a.locationId}&altType=location&type=file&sortBy=createdAt&sortOrder=desc&limit=20&offset=0${a.folderId ? `&parentId=${a.folderId}` : ''}`)), noRead: 'a file has several steps, and two files of the library may have one name' },
  upload_file_to_place: { next: (a, d) => (a.place === 'pdf_document' ? { tool: 'raw_request', args: { ...loc(a), method: 'GET', host: 'ai', path: `/proposals/document${d?.documentId ? `/${e(d.documentId)}?` : '?limit=20&skip=0&'}locationId=${a.locationId}` } }
    : raw(() => (a.place === 'menu_file' ? `/restaurants/menus/import/jobs${d?.importId ? `/${e(d.importId)}` : ''}?locationId=${a.locationId}` : a.place === 'form_picture' ? `/${a.formId ? 'forms' : 'surveys'}/${e(a.formId ?? a.surveyId)}` : a.place === 'dish_photo' ? `/restaurants/menus/items/${a.menuItemId}?locationId=${a.locationId}` : a.place === 'page_font' ? `/funnels/custom-fonts?locationId=${a.locationId}` : `/brand-boards/custom-fonts/${a.locationId}`))(a, d)), noRead: 'the tool reads the place before and after the file itself, and HighLevel gives the photo or the font a new name of its own', reads: ['POST /copilot/ask-ai/dictation/transcribe'] },
  add_file_to_knowledge_base: { next: (a, d) => ({ tool: 'raw_request', args: { ...loc(a), method: 'GET', host: 'ai', path: /\.csv$/i.test(a.name ?? a.filePath) ? `/knowledge-base/table/location/${a.locationId}/kb/${a.knowledgeBaseId}${d?.fileId ? `/${e(d.fileId)}` : '?limit=100'}` : `/knowledge-base/files/${d?.fileId ? `${e(d.fileId)}?` : `all?knowledgeBaseId=${a.knowledgeBaseId}&limit=100&`}locationId=${a.locationId}` } }), noRead: 'the tool waits until HighLevel has read the file and reads it by its id; after a lost answer the id is not known, and a base may hold two files with one name' },
  // HighLevel imports in the background. The tool asks for the state of the file itself; no read here can tell a new row from an old one.
  import_csv: { reads: ['POST /bulk-actions/import/external/fetch'], next: raw((a) => ({ products: `/products/?locationId=${a.locationId}&limit=20&offset=0`, orders: `/payments/orders/?altId=${a.locationId}&altType=location&limit=20&offset=0`, transactions: `/payments/transactions/?altId=${a.locationId}&altType=location&limit=20&offset=0`, product_reviews: `/products/reviews?altId=${a.locationId}&altType=location&limit=20&offset=0`, invoices: `/invoices/?altId=${a.locationId}&altType=location&limit=20&offset=0`, blog_posts: `/blogs/posts/all?locationId=${a.locationId}&blogId=${a.blogId}&limit=5&offset=0`, partners: `/affiliate-manager/${a.locationId}/affiliates?limit=20&skip=0`, reviews: `/reputation/reviews?filterParams[locationId][0][condition]=eq&filterParams[locationId][0][value]=${a.locationId}&pageNumber=1&pageSize=20`, qr_codes: `/qr-code/?locationId=${a.locationId}&skip=0&limit=20&flattenDirs=true`, deals: `/opportunities/search?location_id=${a.locationId}&limit=20` }[a.kind] ?? `/products/?locationId=${a.locationId}&limit=20&offset=0`)), noRead: 'HighLevel imports in the background, and a list cannot tell the new rows from the old ones' },
  delete_pickup_location: { next: at('list_pickup_locations'), writes: [changed({ on: 'DELETE /store/pickup-store/{pickupId}', again: '/store/pickup-store' })] },

  // ---- funnels, pages, redirects ----
  build_funnel_page: { next: at('get_funnel', 'funnelId'), inTool: true },
  edit_funnel: { next: at('get_funnel', 'funnelId'), inTool: true, reads: ['POST /funnels/lookup/exists', 'POST /funnels/domain/invalidate-cache'] },
  create_funnel: { next: (a) => ({ tool: 'find_ghl_site', args: { ...loc(a), list: true, search: a.name } }),
    reads: ['POST /funnels/lookup/exists', 'POST /funnels/funnel/webinar/sessions'],
    writes: ['POST /funnels/funnel/create', 'POST /templates/template/load', 'POST /blogs/site'].map((on) => created({ on, kind: 'document', name: (_, ctx) => ctx.args.name,
      list: async (ctx) => { const { rows, truncated } = await listAllDocuments({ call: ctx.call }, ctx.args.locationId); if (!rows || truncated) throw new Error('the document list could not be read in full'); return rows; },
      // The load of a template goes on after the answer: "processing" makes the tool wait for the steps.
      json: (row) => ({ ...withId(row), data: { status: 'processing', target: { assetId: row._id ?? row.id } } }) })) },
  edit_redirects: { next: (a) => ({ tool: 'find_ghl_site', args: { ...loc(a), includeRedirects: true } }), reads: ['POST /funnels/lookup/exists'],
    writes: [created({ on: 'POST /funnels/lookup/redirect', kind: 'redirect', list: redirects, name: (b) => `${b.domain} ${b.path}`, nameOf: (r) => `${r.domain} ${r.path}`, json: (row) => ({ data: withId(row) }) }),
      changed({ on: 'PATCH /funnels/lookup/redirect/{id}', again: '/funnels/lookup/redirect/list' }),
      changed({ on: 'DELETE /funnels/lookup/redirect/{id}', again: '/funnels/lookup/redirect/list' })] },

  // ---- calendars, location ----
  update_calendar: { next: at('get_calendar', 'calendarId'), writes: [changed({ on: 'PUT /calendars/{calendarId}', again: '/calendars/{calendarId}' })] },
  update_event: { next: raw((a) => `/events-management/event/${e(a.eventId)}?locationId=${e(a.locationId)}`), writes: [changed({ on: 'PUT /events-management/event/{eventId}', again: '/events-management/event/{eventId}' })] },
  set_calendar_feature_flags: { next: raw((a) => `/calendars/location-settings/${e(a.locationId)}`),
    writes: [changed({ on: 'POST /calendars/location-settings/{locationId}/feature-flags', again: '/calendars/location-settings/{locationId}' })] },
  update_schedule: { next: raw((a) => `/calendars/schedules/${e(a.scheduleId)}`), writes: [changed({ on: 'PUT /calendars/schedules/{scheduleId}', again: '/calendars/schedules/{scheduleId}' })] },
  set_calendar_view_preferences: { next: raw((a) => `/calendars/user-settings/${e(a.locationId)}/${e(a.userId)}/features`),
    writes: [changed({ on: 'POST /calendars/user-settings/features', again: '/calendars/user-settings/{locationId}/{userId}/features' })] },
  set_location_calendar_language: { next: at('get_location'), writes: [changed({ on: 'PUT /locations/{locationId}', again: '/locations/{locationId}', seesAll: true })] },
  update_service_price: { next: raw((a) => `/calendars/services/${e(a.serviceId)}`), writes: [changed({ on: 'PUT /calendars/services/{serviceId}', again: '/calendars/services/{serviceId}' })] },
  set_coupon_price_scope: { next: raw((a) => `/payments/coupon/list?altId=${e(a.locationId)}&altType=location&limit=100&offset=0`), writes: [changed({ on: 'PUT /payments/coupon', again: '/payments/coupon/list' })] },
  update_location: { next: at('get_location'), writes: [changed({ on: 'PUT /locations/{loc}', again: '/locations/{loc}' })] },

  // ---- blogs ----
  upsert_blog_taxonomy: { next: at('list_blog_taxonomy', 'kind'), writes: [...taxonomy('categories'), ...taxonomy('authors')] },
  delete_blog_taxonomy: { next: at('list_blog_taxonomy', 'kind'), writes: ['categories', 'authors'].map((k) => changed({ on: `DELETE /blogs/${k}/{id}`, again: `/blogs/${k}` })) },
  delete_blog_post: { next: at('get_blog_post', 'postId'), writes: [changed({ on: 'DELETE /blogs/posts/{locationId}/{postId}', again: '/blogs/posts/all' })] },
  create_blog_post: { next: at('list_blog_posts', 'blogId'), writes: [created({ on: 'POST /blogs/posts', kind: 'post', list: blogPosts, name: (b) => b.title, nameOf: (r) => r.title })] },
  update_blog_post: { next: at('get_blog_post', 'postId'), writes: [changed({ on: 'PUT /blogs/posts/{postId}', again: '/blogs/posts/{postId}' })] },
  publish_blog_post: { next: at('get_blog_post', 'postId'), writes: [changed({ on: 'PUT /blogs/posts/{postId}', again: '/blogs/posts/{postId}' })] },
  duplicate_blog_post: { next: at('get_blog_post', 'postId'), writes: [created({ on: 'POST /blogs/posts/duplicate', kind: 'copy of the post', list: blogPosts, match: () => true })] },
  archive_blog_post: { next: at('get_blog_post', 'postId'), writes: [changed({ on: 'POST /blogs/posts/archive', again: '/blogs/posts/{postId}', part: (j) => j?.data?.blogPost ?? j?.blogPost, saved: (v) => v?.archived === true })] },

  // ---- fields, values, tags, the inbox ----
  manage_custom_field: { next: at('list_account_entities'), writes: platform('customFields', 'customField', 'custom field') },
  manage_custom_value: { next: raw((a) => `/locations/${e(a.locationId)}/customValues`),
    writes: [created({ on: 'POST /locations/{loc}/customValues', kind: 'custom value', json: (row) => ({ customValue: row }),
      list: async (ctx) => (ctx.body.documentType === 'folder'
        ? rowsIn('customValueFolders')(await ctx.get(`/locations/${ctx.args.locationId}/customValues/search?documentType=folder`, ctx.options))
        : rowsIn('customValues')(await ctx.get(`/locations/${ctx.args.locationId}/customValues`, ctx.options))) }),
    ...platform('customValues', 'customValue', 'custom value').slice(1, 2),
    changed({ on: 'DELETE /locations/{loc}/customValues/{id}', again: ['/locations/{loc}/customValues', '/locations/{loc}/customValues/search'] })] },
  manage_document_layouts: { next: (a) => ({ tool: 'manage_document_layouts', args: { ...loc(a), action: 'list' } }), inTool: true,
    reads: ['DocumentTypeService/ListDocumentTypes', 'LayoutService/ListLayouts', 'LayoutService/GetLayout', 'LayoutService/ListLayoutVersions', 'LayoutService/GetLayoutVersion', 'AIService/Chat'].map((x) => `POST /layout-management/layout_management.v1.${x}`) },
  manage_tag: { next: raw((a) => `/locations/${e(a.locationId)}/tags`), writes: platform('tags', 'tag', 'tag') },
  manage_snippets: { next: (a) => ({ tool: 'manage_snippets', args: { ...loc(a), action: 'list' } }),
    writes: [created({ on: 'POST /snippets/{loc}', kind: 'snippet', again: '/snippets/{loc}', rows: rowsIn('snippets'), inPlace: samePlace }),
      changed({ on: 'PUT /snippets/{loc}/{id}', again: '/snippets/{loc}' }),
      changed({ on: 'POST /snippets/{loc}/bulk/move', again: '/snippets/{loc}', part: (j) => j,
        saved: (v, { body }) => rowsIn('snippets')(v).filter((r) => body.snippetIds.includes(r._id ?? r.id)).every((r) => samePlace(r, body)) }),
      changed({ on: 'DELETE /snippets/{loc}/{id}', again: '/snippets/{loc}' })] },
  manage_inbox_items: { next: (a) => (a.contactId ? { tool: 'manage_inbox_items', args: { ...loc(a), action: 'list_drafts', contactId: a.contactId } }
    : a.conversationIds?.length ? { tool: 'raw_request', args: { ...loc(a), method: 'GET', path: `/conversations/${e(a.conversationIds[0])}` } }
      : { tool: 'read_conversation_settings', args: { ...loc(a), sections: ['savedViews'] } }),
  writes: [created({ on: `POST ${views}`, kind: 'saved view', again: views, rows: rowsIn('views') }),
    changed({ on: `PUT ${views}/{id}`, again: views }), changed({ on: `DELETE ${views}/{id}`, again: views }),
    changed({ on: 'POST /conversations/messages/drafts', again: '/conversations/messages/drafts/{loc}/contacts/{contactId}', adds: true, part: (j) => j,
      saved: (v, { body }) => rowsIn('drafts')(v).some((r) => r.body === body.body) }),
    changed({ on: 'DELETE /conversations/messages/drafts/{id}', again: '/conversations/messages/drafts/{loc}/contacts/{contactId}' }),
    watched({ on: 'POST /conversations/bulk' })] },
  manage_internal_chat: { next: (a) => ({ tool: 'search_messages', args: { ...loc(a), text: a.text } }), reads: ['POST /conversations/internal/check'],
    noRead: 'a sent message has no list from before to compare with' },

  // ---- email templates ----
  create_email_template: { next: at('list_email_templates'), inTool: true },
  update_email_template: { next: at('get_email_template', 'templateId'), inTool: true, reads: ['POST /workflows/es/search'] },
  delete_email_template: { next: at('list_email_templates'), inTool: true, reads: ['POST /workflows/es/search'],
    writes: [changed({ on: 'DELETE /emails/builder/{locationId}/{templateId}', again: '/emails/builder' })] },

  // ---- any route ----
  raw_request: { next: (a) => ({ tool: 'raw_request', args: { ...loc(a), method: 'GET', path: a.path, ...(a.host ? { host: a.host } : {}) } }), anyRoute: true,
    noRead: 'it sends to any route, and the read that shows the change is not known here' },
};
