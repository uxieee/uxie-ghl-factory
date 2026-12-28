import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileConvaiAgent, compileConvaiAction, compileConvaiUpdate, compileLinkFlowWorkflow, compileFlowBuilderBot, AUTH_HEADER, uiSaveViolations, compileConvaiUpdateFromRecord, applyBotTypeCleanup } from './convai-compiler.mjs';
import { IRError } from './convai-ir.mjs';

// Mirrors captures/convai-create.json's request_body 1:1 (values changed only where the
// IR supplies them; everything else must match the capture's literal defaults).
const fullIR = {
  name: 'TEST-CAP-CONVAI',
  mode: 'suggestive',
  // The capture predates the UI's tone requirement; a currently-valid agent carries tones, and
  // without them a FLOW_BUILDER_BOT is created over the API and then cannot be saved from the UI.
  // The field-for-field assertions below do not pin `tones`, so this changes nothing they check.
  tones: ['professional'],
  channels: ['SMS', 'IG', 'FB', 'WebChat', 'Live_Chat', 'WhatsApp'],
  wait: { value: 2, unit: 'seconds' },
  sleep: { enabled: false, onManualMessage: false, onWorkflowMessage: false, time: 2, timeUnit: 'hours' },
  autoPilotMaxMessages: 75,
  personality: 'You are a bot for {{ai.business_name}}, tasked to assist customers. Your primary goal is to build trust and help out the customers by referencing our wiki. \n\nYou cannot help with appointment bookings, appointment cancellations, rescheduling; politely let the customer know you can not help them with appointments.',
  goal: 'Your goal is to assist the customers with their queries.',
  instructions: 'Conversation Guidelines:\n* Maintain a casual, purposeful, and concise tone.',
  knowledgeBaseIds: [],
};

test('compileConvaiAgent: create body matches convai-create.json field-for-field', () => {
  const { create, authHeader } = compileConvaiAgent(fullIR, { locationId: 'Lq7TestLoc0000000001' });
  assert.equal(create.method, 'POST');
  assert.equal(create.path, '/ai-employees/employees');
  const b = create.body;
  assert.equal(b.locationId, 'Lq7TestLoc0000000001');
  assert.equal(b.employeeName, 'TEST-CAP-CONVAI');
  assert.equal(b.businessName, '');
  assert.equal(b.mode, 'suggestive');
  assert.deepEqual(b.channels, ['SMS', 'IG', 'FB', 'WebChat', 'Live_Chat', 'WhatsApp']);
  assert.equal(b.isPrimary, false);
  assert.equal(b.waitTime, 2);
  assert.equal(b.waitTimeUnit, 'seconds');
  assert.equal(b.sleepEnabled, false);
  assert.equal(b.sleepOnManualMessage, false);
  assert.equal(b.sleepOnWorkflowMessage, false);
  assert.equal(b.sleepTime, 2);
  assert.equal(b.sleepTimeUnit, 'hours');
  assert.equal(b.autoPilotMaxMessages, 75);
  assert.deepEqual(b.actions, []);
  assert.equal(b.personality, fullIR.personality);
  assert.equal(b.goal, fullIR.goal);
  assert.equal(b.instructions, fullIR.instructions);
  assert.equal(b.botType, 'PROMPT_BASED_BOT');
  assert.deepEqual(b.knowledgeBaseIds, []);
  assert.deepEqual(b.knowledgeBaseTriggers, []);
  assert.deepEqual(b.summary, {
    enabled: false,
    inactivity: { value: 15, unit: 'minutes' },
    minimumMessages: 3,
    workflowIds: [],
    emailNotifications: { admins: false, allUsers: false, contactAssignedUser: false, specificUsers: [], customEmail: '' },
  });
  assert.equal(b.respondToImages, false);
  assert.equal(b.respondToAudio, false);
  assert.equal(b.objectiveBuilderWorkflowId, '');
  assert.equal(b.isObjectiveBuilderEnabled, false);
  assert.equal(b.aiResponseLengthEnabled, false);
  assert.equal(b.responseLength, 'balanced');
  assert.equal(authHeader, 'ai');
  assert.equal(AUTH_HEADER, 'ai');
});

test('compileConvaiAgent: defaults apply when wait/sleep/autoPilotMaxMessages omitted', () => {
  const minimalIR = { name: 'Minimal', mode: 'off', channels: ['SMS'], goal: 'g' };
  const { create } = compileConvaiAgent(minimalIR, { locationId: 'LOC' });
  assert.equal(create.body.waitTime, 2);
  assert.equal(create.body.waitTimeUnit, 'seconds');
  assert.equal(create.body.sleepEnabled, false);
  assert.equal(create.body.sleepTime, 2);
  assert.equal(create.body.sleepTimeUnit, 'hours');
  assert.equal(create.body.autoPilotMaxMessages, 75);
  assert.equal(create.body.personality, '');
  assert.equal(create.body.goal, 'g');
  assert.equal(create.body.instructions, '');
});

test('compileConvaiAgent: rejects invalid IR (missing name)', () => {
  assert.throws(() => compileConvaiAgent({ mode: 'off', channels: ['SMS'] }, { locationId: 'LOC' }),
    (e) => e instanceof IRError && e.code === 'SCHEMA');
});

test('compileConvaiAgent: action list compiled into separate actions[] descriptors', () => {
  const ir = {
    ...fullIR,
    actions: [{
      type: 'humanHandOver',
      name: 'Human Requested',
      details: { handoverType: 'contactRequest', triggerCondition: 'Direct request to speak with human' },
    }],
  };
  const { create, actions } = compileConvaiAgent(ir, { locationId: 'LOC' });
  // create body itself always carries an empty actions[] (actions are a separate resource)
  assert.deepEqual(create.body.actions, []);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].method, 'POST');
  assert.equal(actions[0].path, '/ai-employees/actions');
  assert.equal(actions[0].body.type, 'humanHandOver');
  assert.equal(actions[0].body.name, 'Human Requested');
  assert.equal(actions[0].body.locationId, 'LOC');
  assert.deepEqual(actions[0].body.details, {
    handoverType: 'contactRequest',
    triggerCondition: 'Direct request to speak with human',
    enabled: true,
    reactivateEnabled: false,
    sleepTime: 8,
    sleepTimeUnit: 'hours',
  });
});

// Matches captures/convai-action.json's request_body field-for-field.
test('compileConvaiAction: humanHandOver matches convai-action.json shape', () => {
  const action = {
    type: 'humanHandOver',
    name: 'Human Requested',
    details: {
      triggerCondition: 'Direct request to speak with human',
      finalMessage: "Sure! I'm transferring your request to a human agent. Someone from the team will get back to you within 24 hours.",
      reactivateEnabled: true,
      sleepTimeUnit: 'hours',
      sleepTime: 8,
      enabled: true,
      tags: ['human handover'],
      examples: ['I want to talk to the manager', 'I want to talk to a human'],
      skipAssignToUser: true,
      createTask: true,
      assignToUserId: 'Uq7TestUser000000001',
      handoverType: 'contactRequest',
    },
  };
  const { method, path, body } = compileConvaiAction(action, { agentId: 'Aq7TestAgent00000001', locationId: 'Lq7TestLoc0000000001' });
  assert.equal(method, 'POST');
  assert.equal(path, '/ai-employees/actions');
  assert.equal(body.employeeId, 'Aq7TestAgent00000001');
  assert.equal(body.locationId, 'Lq7TestLoc0000000001');
  assert.equal(body.type, 'humanHandOver');
  assert.equal(body.name, 'Human Requested');
  assert.deepEqual(body.details, action.details);
  assert.equal(body.details.handoverType, 'contactRequest');
});

test('compileConvaiAction: rejects missing type/name', () => {
  assert.throws(() => compileConvaiAction({ name: 'X' }, { locationId: 'LOC' }), (e) => e.code === 'SCHEMA');
  assert.throws(() => compileConvaiAction({ type: 'humanHandOver' }, { locationId: 'LOC' }), (e) => e.code === 'SCHEMA');
});

// Live-verified 422 gap: the API rejects a humanHandOver action lacking these fields
// even though only `details.handoverType` was previously emitted.
test('compileConvaiAction: humanHandOver merges API-required detail defaults over provided details', () => {
  const { body } = compileConvaiAction(
    { type: 'humanHandOver', name: 'Human Requested', details: { triggerCondition: 'Direct request to speak with human', handoverType: 'contactRequest' } },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.equal(body.details.enabled, true);
  assert.equal(body.details.reactivateEnabled, false);
  assert.equal(body.details.sleepTime, 8);
  assert.equal(body.details.sleepTimeUnit, 'hours');
  assert.equal(body.details.triggerCondition, 'Direct request to speak with human');
  assert.equal(body.details.handoverType, 'contactRequest');
});

test('compileConvaiAction: humanHandOver provided enabled/reactivateEnabled override the defaults', () => {
  const { body } = compileConvaiAction(
    { type: 'humanHandOver', name: 'Human Requested', details: { triggerCondition: 'Direct request to speak with human', enabled: false, reactivateEnabled: true } },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.equal(body.details.enabled, false);
  assert.equal(body.details.reactivateEnabled, true);
});

test('compileConvaiAction: humanHandOver rejects missing triggerCondition', () => {
  assert.throws(
    () => compileConvaiAction({ type: 'humanHandOver', name: 'Human Requested', details: { handoverType: 'contactRequest' } }, { locationId: 'LOC' }),
    (e) => e instanceof IRError && e.code === 'SCHEMA',
  );
});

test('compileConvaiAction: humanHandOver rejects too-short triggerCondition', () => {
  assert.throws(
    () => compileConvaiAction({ type: 'humanHandOver', name: 'Human Requested', details: { triggerCondition: 'short' } }, { locationId: 'LOC' }),
    (e) => e instanceof IRError && e.code === 'SCHEMA',
  );
});

test('compileConvaiAction: unverified action types keep pure passthrough (no defaults injected)', () => {
  const { body } = compileConvaiAction(
    { type: 'mcpConnect', name: 'MCP Connect', details: { someField: 'x' } },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.deepEqual(body.details, { someField: 'x' });
  assert.equal('enabled' in body.details, false);
});

// --- Newly verified action types: convai-actions-all.json ------------------------

// appointmentBooking
test('compileConvaiAction: appointmentBooking matches convai-actions-all.json shape', () => {
  const { body } = compileConvaiAction(
    { type: 'appointmentBooking', name: 'Book Appointment', details: { calendarId: 'Qp4Lr8Tn2Vx6Zb1Kc9Wd' } },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.deepEqual(body.details, {
    calendarActionType: 'single',
    onlySendLink: false,
    triggerWorkflow: false,
    workflowIds: null,
    sleepAfterBooking: false,
    sleepTimeUnit: null,
    sleepTime: null,
    transferBot: false,
    transferEmployee: null,
    cancelEnabled: false,
    rescheduleEnabled: false,
    calendarId: 'Qp4Lr8Tn2Vx6Zb1Kc9Wd',
  });
});

test('compileConvaiAction: appointmentBooking rejects missing calendarId', () => {
  assert.throws(
    () => compileConvaiAction({ type: 'appointmentBooking', name: 'Book Appointment', details: {} }, { locationId: 'LOC' }),
    (e) => e instanceof IRError && e.code === 'SCHEMA',
  );
});

// triggerWorkflow
test('compileConvaiAction: triggerWorkflow matches convai-actions-all.json shape', () => {
  const { body } = compileConvaiAction(
    {
      type: 'triggerWorkflow',
      name: 'Trigger Workflow 1',
      details: { triggerCondition: 'Test condition: customer confirms interest in a demo', workflowIds: ['00000000-0000-4000-8000-0000000000f1'] },
    },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.deepEqual(body.details, {
    triggerCondition: 'Test condition: customer confirms interest in a demo',
    workflowIds: ['00000000-0000-4000-8000-0000000000f1'],
  });
});

test('compileConvaiAction: triggerWorkflow rejects missing workflowIds', () => {
  assert.throws(
    () => compileConvaiAction({ type: 'triggerWorkflow', name: 'Trigger', details: { triggerCondition: 'when x happens' } }, { locationId: 'LOC' }),
    (e) => e instanceof IRError && e.code === 'SCHEMA',
  );
});

test('compileConvaiAction: triggerWorkflow rejects missing triggerCondition', () => {
  assert.throws(
    () => compileConvaiAction({ type: 'triggerWorkflow', name: 'Trigger', details: { workflowIds: ['wf1'] } }, { locationId: 'LOC' }),
    (e) => e instanceof IRError && e.code === 'SCHEMA',
  );
});

// updateContactField
test('compileConvaiAction: updateContactField matches convai-actions-all.json shape', () => {
  const { body } = compileConvaiAction(
    {
      type: 'updateContactField',
      name: 'Field update 1',
      details: {
        contactFieldId: 'cF7gC1kD5AjJdT951wnr',
        contactFieldName: 'Date Of Birth',
        description: 'Ask the customer for their date of birth',
        contactFieldDataType: 'STANDARD_FIELD',
        contactFieldKey: 'contact.date_of_birth',
      },
    },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.deepEqual(body.details, {
    contactFieldId: 'cF7gC1kD5AjJdT951wnr',
    contactFieldName: 'Date Of Birth',
    description: 'Ask the customer for their date of birth',
    contactFieldDataType: 'STANDARD_FIELD',
    contactFieldKey: 'contact.date_of_birth',
    contactUpdateExamples: [],
  });
});

test('compileConvaiAction: updateContactField rejects missing contactFieldId', () => {
  assert.throws(
    () => compileConvaiAction({ type: 'updateContactField', name: 'Field update', details: { description: 'x' } }, { locationId: 'LOC' }),
    (e) => e instanceof IRError && e.code === 'SCHEMA',
  );
});

test('compileConvaiAction: updateContactField rejects missing description', () => {
  assert.throws(
    () => compileConvaiAction({ type: 'updateContactField', name: 'Field update', details: { contactFieldId: 'f1' } }, { locationId: 'LOC' }),
    (e) => e instanceof IRError && e.code === 'SCHEMA',
  );
});

// stopBot
test('compileConvaiAction: stopBot merges the pre-built Goodbye Detection defaults', () => {
  const { body } = compileConvaiAction(
    { type: 'stopBot', name: 'Goodbye Detection', details: {} },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.deepEqual(body.details, {
    stopBotDetectionType: 'Goodbye',
    stopBotTriggerCondition: 'When the contact says goodbye or similar phrases ',
    finalMessage: 'Thank you for your time, Have a nice day.',
    reactivateEnabled: true,
    sleepTimeUnit: 'hours',
    sleepTime: 24,
    stopBotExamples: ['Bye', 'Goodbye', 'Thank you! have a nice day'],
    enabled: true,
    tags: ['stop bot'],
  });
});

test('compileConvaiAction: stopBot lets caller override defaults', () => {
  const { body } = compileConvaiAction(
    { type: 'stopBot', name: 'Custom Stop', details: { enabled: false, finalMessage: 'Bye!' } },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.equal(body.details.enabled, false);
  assert.equal(body.details.finalMessage, 'Bye!');
  assert.equal(body.details.stopBotDetectionType, 'Goodbye');
});

// transferBot
test('compileConvaiAction: transferBot matches convai-actions-all.json shape', () => {
  const { body } = compileConvaiAction(
    { type: 'transferBot', name: 'Default Transfer Bot', details: { transferToBot: 'Lq7TestBt00000000001' } },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.deepEqual(body.details, {
    transferBotExamples: [],
    transferBotType: 'Default',
    enabled: true,
    transferBotTriggerCondition: "If bot doesn't know the answer",
    transferToBot: 'Lq7TestBt00000000001',
  });
});

test('compileConvaiAction: transferBot rejects missing transferToBot', () => {
  assert.throws(
    () => compileConvaiAction({ type: 'transferBot', name: 'Transfer Bot', details: {} }, { locationId: 'LOC' }),
    (e) => e instanceof IRError && e.code === 'SCHEMA',
  );
});

// advancedFollowup
test('compileConvaiAction: advancedFollowup merges the pre-built Contact Stopped Replying defaults', () => {
  const { body } = compileConvaiAction(
    { type: 'advancedFollowup', name: 'Contact Stopped Replying', details: {} },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.deepEqual(body.details, {
    enabled: true,
    scenarioId: 'contactStoppedReplying',
    followupSequence: [
      { id: 1, followupTime: 15, followupTimeUnit: 'minutes', aiEnabledMessage: true, customMessage: null, workflowId: null, triggerWorkflow: false },
    ],
  });
});

test('compileConvaiAction: advancedFollowup lets caller override the followup sequence', () => {
  const customSequence = [{ id: 1, followupTime: 30, followupTimeUnit: 'minutes', aiEnabledMessage: false, customMessage: 'Still there?', workflowId: null, triggerWorkflow: false }];
  const { body } = compileConvaiAction(
    { type: 'advancedFollowup', name: 'Contact Stopped Replying', details: { followupSequence: customSequence } },
    { agentId: 'AGENT1', locationId: 'LOC' },
  );
  assert.deepEqual(body.details.followupSequence, customSequence);
});

// Matches captures/convai-kb.json's KB-trigger PUT: only locationId + the touched
// field(s) are sent — the backend merges rather than replaces.
test('compileConvaiUpdate: partial merge — only touched fields present in body', () => {
  const { method, path, body, authHeader } = compileConvaiUpdate(
    { knowledgeBaseIds: ['Kq7TestKb00000000001'] },
    { agentId: 'Aq7TestAgent00000001', locationId: 'Lq7TestLoc0000000001' },
  );
  assert.equal(method, 'PUT');
  assert.equal(path, '/ai-employees/employees/Aq7TestAgent00000001');
  assert.deepEqual(body, { locationId: 'Lq7TestLoc0000000001', knowledgeBaseIds: ['Kq7TestKb00000000001'] });
  assert.equal(authHeader, 'ai');
});

test('compileConvaiUpdate: name maps to wire field employeeName', () => {
  const { body } = compileConvaiUpdate({ name: 'Renamed Bot' }, { agentId: 'id1', locationId: 'LOC' });
  assert.equal(body.employeeName, 'Renamed Bot');
  assert.equal('name' in body, false);
});

test('compileConvaiUpdate: nested wait/sleep fields flattened to wire keys only when present', () => {
  const { body } = compileConvaiUpdate({ wait: { value: 5 }, sleep: { enabled: true } }, { agentId: 'id1', locationId: 'LOC' });
  assert.equal(body.waitTime, 5);
  assert.equal('waitTimeUnit' in body, false); // unit not supplied -> not emitted
  assert.equal(body.sleepEnabled, true);
  assert.equal('sleepTime' in body, false);
});

test('compileConvaiUpdate: requires agentId', () => {
  assert.throws(() => compileConvaiUpdate({ name: 'X' }, { locationId: 'LOC' }), (e) => e.code === 'MISSING_FIELD');
});

test('compileConvaiUpdate: rejects invalid mode even in a partial body', () => {
  assert.throws(() => compileConvaiUpdate({ mode: 'nope' }, { agentId: 'id1', locationId: 'LOC' }), (e) => e.code === 'BAD_MODE');
});

// --- humanHandOver.handoverType (live-verified 422 gap, 2026-07-15) ---------------
test('humanHandOver: handoverType defaults to custom when omitted', () => {
  const { actions } = compileConvaiAgent(
    { ...fullIR, actions: [{ type: 'humanHandOver', name: 'Handover', details: { triggerCondition: 'When the customer explicitly asks for a human agent' } }] },
    { locationId: 'LOC' });
  assert.equal(actions[0].body.details.handoverType, 'custom');
});

test('humanHandOver: valid handoverType passes through, invalid is rejected', () => {
  const { actions } = compileConvaiAgent(
    { ...fullIR, actions: [{ type: 'humanHandOver', name: 'H', details: { handoverType: 'lackOfInformation', triggerCondition: 'When the bot lacks the information needed' } }] },
    { locationId: 'LOC' });
  assert.equal(actions[0].body.details.handoverType, 'lackOfInformation');
  assert.throws(() => compileConvaiAgent(
    { ...fullIR, actions: [{ type: 'humanHandOver', name: 'H', details: { handoverType: 'nope', triggerCondition: 'A valid length trigger condition text' } }] },
    { locationId: 'LOC' }), (e) => e.code === 'SCHEMA');
});

// --- FLOW_BUILDER_BOT support -----------------------------------------------------
test('compileConvaiAgent: botType FLOW_BUILDER_BOT + flow linkage fields', () => {
  const { create } = compileConvaiAgent(
    { ...fullIR, botType: 'FLOW_BUILDER_BOT', isObjectiveBuilderEnabled: true, objectiveBuilderWorkflowId: 'WID123' },
    { locationId: 'LOC' });
  assert.equal(create.body.botType, 'FLOW_BUILDER_BOT');
  assert.equal(create.body.isObjectiveBuilderEnabled, true);
  assert.equal(create.body.objectiveBuilderWorkflowId, 'WID123');
});

test('compileConvaiAgent: rejects unknown botType', () => {
  assert.throws(() => compileConvaiAgent({ ...fullIR, botType: 'BOGUS' }, { locationId: 'LOC' }), (e) => e.code === 'BAD_BOT_TYPE');
});

test('compileLinkFlowWorkflow: PUT sets isObjectiveBuilderEnabled + objectiveBuilderWorkflowId', () => {
  const d = compileLinkFlowWorkflow('AGENT1', 'WID123', { locationId: 'LOC' });
  assert.equal(d.method, 'PUT');
  assert.equal(d.path, '/ai-employees/employees/AGENT1');
  assert.equal(d.body.isObjectiveBuilderEnabled, true);
  assert.equal(d.body.objectiveBuilderWorkflowId, 'WID123');
  assert.equal(d.body.locationId, 'LOC');
  assert.equal(d.authHeader, AUTH_HEADER);
  assert.throws(() => compileLinkFlowWorkflow(null, 'WID', { locationId: 'LOC' }), (e) => e.code === 'MISSING_FIELD');
  assert.throws(() => compileLinkFlowWorkflow('A', null, { locationId: 'LOC' }), (e) => e.code === 'MISSING_FIELD');
});

test('compileFlowBuilderBot: end-to-end plan (agent + flow workflow bound + link)', () => {
  const flow = {
    name: 'Booking flow', triggers: [],
    graph: [
      { ref: 'obj', kind: 'action', type: 'conversationai_objective', name: 'AI capture information', attributes: { objective: 'capture day-type' } },
      { ref: 'slots', kind: 'action', type: 'custom_webhook', name: 'Get slots', attributes: { method: 'GET', url: 'https://worker/slots', event: 'workflow' } },
    ],
  };
  const plan = compileFlowBuilderBot({ ...fullIR, flow }, { locationId: 'LOC' });
  // 1. agent is created as a flow bot
  assert.equal(plan.createAgent.create.body.botType, 'FLOW_BUILDER_BOT');
  // 2. the flow workflow is bound to the agent id via a conv_ai_trigger
  const wfIr = plan.flowWorkflow('AGENT9');
  const trig = wfIr.triggers.find((t) => t.type === 'conv_ai_trigger');
  assert.ok(trig, 'conv_ai_trigger injected');
  assert.equal(trig.convTriggerBotId, 'AGENT9');
  assert.equal(wfIr.workflowType, 'agent');
  assert.equal(wfIr.graph.length, 2);
  // 3. link step wires the agent to the created workflow
  const link = plan.linkWorkflow('AGENT9', 'WID55');
  assert.equal(link.body.objectiveBuilderWorkflowId, 'WID55');
  assert.equal(link.body.isObjectiveBuilderEnabled, true);
});

test('compileFlowBuilderBot: flowWorkflow honors an injected create-ghl-workflow compile fn', () => {
  const plan = compileFlowBuilderBot(
    { ...fullIR, flow: { name: 'F', triggers: [], graph: [] } },
    { locationId: 'LOC', compileWorkflow: (ir, ctx) => ({ compiled: true, triggerBot: ir.triggers[0].convTriggerBotId, ctx }), workflowCtx: { loc: 'LOC' } });
  const out = plan.flowWorkflow('AG1');
  assert.equal(out.compiled, true);
  assert.equal(out.triggerBot, 'AG1');
  assert.deepEqual(out.ctx, { loc: 'LOC' });
});

// F5-31: tones are required by the UI's save validator, and an agent built over the API without
// them saves fine and then cannot be saved from the builder at all.
test('tones: emitted on create, validated against the 7-value enum, max 3; empty tones on a FLOW bot is refused', () => {
  const base = { name: 'Bot', mode: 'suggestive', channels: ['SMS'], personality: 'p', goal: 'g', instructions: 'i' };
  // LIVE, 2026-09-07: the server refuses `tones` on a non-FLOW bot outright — 422 "tones is only
  // allowed when bot type is FLOW_BUILDER_BOT" — and refuses the WHOLE create with it, so every
  // prompt-bot creation through this tool failed. The create path now runs the same bot-type
  // cleanup the update path always ran, and NAMES what it dropped. Validation still runs first,
  // so a bad tone is still BAD_TONES rather than silently discarded.
  const warns = [];
  const ok = compileConvaiAgent({ ...base, tones: ['friendly', 'empathetic'] }, { locationId: 'LOC', warn: (m) => warns.push(m) });
  assert.equal('tones' in ok.create.body, false, 'a prompt bot must not carry tones on the wire');
  assert.ok(warns.some((w) => /^BOT_TYPE_KEY: 'tones'/.test(w)), JSON.stringify(warns));
  const flow = compileConvaiAgent({ ...base, botType: 'FLOW_BUILDER_BOT', tones: ['friendly', 'empathetic'] }, { locationId: 'LOC' });
  assert.deepEqual(flow.create.body.tones, ['friendly', 'empathetic'], 'a FLOW bot still carries them');
  assert.throws(() => compileConvaiAgent({ ...base, tones: ['zen'] }, { locationId: 'LOC' }), (e) => e.code === 'BAD_TONES');
  assert.throws(() => compileConvaiAgent({ ...base, tones: ['friendly', 'empathetic', 'confident', 'engaging'] }, { locationId: 'LOC' }), (e) => e.code === 'BAD_TONES');
  assert.throws(() => compileConvaiAgent({ ...base, botType: 'FLOW_BUILDER_BOT' }, { locationId: 'LOC' }),
    (e) => e.code === 'UI_SAVE_BLOCKED' && /Tone/.test(e.message));
  assert.doesNotThrow(() => compileConvaiAgent({ ...base, botType: 'FLOW_BUILDER_BOT', tones: ['friendly'] }, { locationId: 'LOC' }));
});

// Was a warning until 2026-09-25. Live on the test sub-account: a prompt bot created with none of
// the three prompt fields answered 500 to every later update (even one adding a goal), and part of
// each update still landed. A bot with any ONE of them updated clean.
test('a PROMPT bot with ALL of personality/goal/instructions blank is refused; one of them is enough; allowUiUnsaveable silences the flow-bot throw', () => {
  assert.throws(() => compileConvaiAgent({ name: 'Bot', mode: 'suggestive', channels: ['SMS'] }, { locationId: 'LOC' }),
    (e) => e.code === 'MISSING_FIELD' && /goal, personality or instructions/.test(e.message));
  for (const one of [{ goal: 'g' }, { personality: 'p' }, { instructions: 'i' }]) {
    assert.doesNotThrow(() => compileConvaiAgent({ name: 'Bot', mode: 'suggestive', channels: ['SMS'], ...one }, { locationId: 'LOC' }));
  }
  const warns = [];
  compileConvaiAgent({ name: 'Bot', mode: 'suggestive', channels: ['SMS'], goal: 'g' }, { locationId: 'LOC', warn: (m) => warns.push(m) });
  assert.ok(warns.some((w) => /UI_SAVE/.test(w) && /personality/i.test(w)), 'a single prompt field still warns that the UI wants the others');
  assert.doesNotThrow(() => compileConvaiAgent({ name: 'B', mode: 'suggestive', channels: ['SMS'], botType: 'FLOW_BUILDER_BOT' },
    { locationId: 'LOC', allowUiUnsaveable: true }));
});

test('summary knobs land on the create body; defaults are unchanged when absent', () => {
  const full = { name: 'Bot', mode: 'suggestive', channels: ['SMS'], personality: 'p', goal: 'g', instructions: 'i', tones: ['friendly'] };
  const out = compileConvaiAgent({ ...full, summary: { enabled: true, workflowIds: ['WF1'], customFieldId: 'CF1', minimumMessages: 5 } }, { locationId: 'LOC' });
  assert.equal(out.create.body.summary.enabled, true);
  assert.deepEqual(out.create.body.summary.workflowIds, ['WF1']);
  assert.equal(out.create.body.summary.customFieldId, 'CF1');
  assert.equal(out.create.body.summary.minimumMessages, 5);
  const dflt = compileConvaiAgent(full, { locationId: 'LOC' });
  assert.equal(dflt.create.body.summary.enabled, false);
  assert.equal('customFieldId' in dflt.create.body.summary, false,
    'the captured create body has no customFieldId — the engine must not invent one');
});

test('the wait-time bounds come from the shipped validator strings, verbatim', () => {
  const v = uiSaveViolations({ channels: ['SMS'], personality: 'p', goal: 'g', instructions: 'i', tones: ['friendly'], waitTime: { unit: 'hours', value: 9 } });
  assert.deepEqual(v.map((x) => x.msg), ['Wait time must be between 1 and 6 hours']);
});

// F5-04 (2026-08-28) reported a partial PUT resetting cancelEnabled and rescheduleEnabled; on 2026-10-30 a partial
// PUT MERGED with those booleans set away from default first (live-partial-put-booleans.json). The read-merge-write
// is kept because it is safe either way — the prompt-bot editor PUTs the whole record too.
test('compileConvaiUpdateFromRecord: full record, overlay, bot-type cleanup, actions:null, collateralKeys', () => {
  const current = { id: 'A1', locationId: 'LOC', name: 'Bot', employeeName: 'Bot', mode: 'suggestive', channels: ['SMS'],
    personality: 'p', goal: 'g', instructions: 'i', botType: 'FLOW_BUILDER_BOT', cancelEnabled: true, rescheduleEnabled: true,
    tones: ['friendly'], knowledgeBaseIds: ['KB1'], knowledgeBaseTriggers: [], sleepEnabled: false, waitTime: 2,
    summary: { enabled: false }, dateAdded: 'x', dateUpdated: 'y', actions: [{ id: 'ACT1' }] };
  const out = compileConvaiUpdateFromRecord(current, { knowledgeBaseIds: ['KB1', 'KB2'] }, { agentId: 'A1', locationId: 'LOC' });
  assert.equal(out.method, 'PUT');
  assert.deepEqual(out.body.knowledgeBaseIds, ['KB1', 'KB2']);
  assert.equal(out.body.cancelEnabled, true, 'a FLOW bot keeps its toggles — the partial-PUT reset is the exact defect this closes');
  assert.equal(out.body.rescheduleEnabled, true);
  assert.deepEqual(out.body.tones, ['friendly']);
  assert.equal(out.body.actions, null, 'the UI sends actions:null on the record PUT');
  assert.equal(out.body.dateAdded, undefined);
  assert.ok(out.collateralKeys.includes('cancelEnabled'));
  assert.ok(!out.collateralKeys.includes('knowledgeBaseIds'), 'a key this update SETS is not collateral');
  assert.throws(() => compileConvaiUpdateFromRecord(null, {}, { agentId: 'A1' }), (e) => e.code === 'SCHEMA' && /GET it first/.test(e.message));
});

// Ported verbatim from useAIEmployee's `eo`, including the FORM_BASED_BOT branch and the llm
// pruning the review's plan did not mention.
test('applyBotTypeCleanup matches the UI: flow-only keys, the FORM branch, and llm pruning', () => {
  assert.equal('tones' in applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', tones: ['friendly'], cancelEnabled: true }), false);
  assert.equal('cancelEnabled' in applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', cancelEnabled: true }), false);
  assert.deepEqual(applyBotTypeCleanup({ botType: 'FLOW_BUILDER_BOT', tones: ['friendly'] }).tones, ['friendly']);

  const form = applyBotTypeCleanup({ botType: 'FORM_BASED_BOT', personality: 'p', goal: 'g', steps: [1], brandId: 'B' });
  assert.equal('personality' in form, false);
  assert.equal('goal' in form, false);
  assert.deepEqual(form.steps, [1], 'the FORM branch keeps the form-only keys');

  const prompt = applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', steps: [1], brandId: 'B', botInitialMessage: 'hi', personality: 'p' });
  assert.equal('steps' in prompt, false);
  assert.equal('brandId' in prompt, false);
  assert.equal(prompt.personality, 'p');

  assert.equal('llm' in applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', llm: { primary: '', secondary: '' } }), false);
  assert.deepEqual(applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', llm: { primary: 'gpt', secondary: '' } }).llm, { primary: 'gpt' });
});

// R-21 (2026-09-02). A read-merge-write replayed keys that GET returns and PUT refuses, so
// update_convai_agent could not update a FLOW_BUILDER_BOT at all: the PUT 422'd and nothing was
// written. The record shape below is the live one read off the sandbox agent on 2026-09-02 --
// `employeeType` and `errors` come back on every GET, and the DTO rejects both.
test('compileConvaiUpdateFromRecord: strips the read-only keys GHL returns and the PUT refuses', () => {
  const current = {
    id: 'A1',
    name: 'Front Desk',
    botType: 'FLOW_BUILDER_BOT',
    locationId: 'LOC',
    mode: 'auto-pilot',
    // returned by GET, refused by PUT
    employeeType: 'custom',
    errors: [],
    isDeleted: false,
    rootParentAgentId: 'A0',   // minted by the UI's Duplicate (R-59)
    // ordinary server metadata, already stripped before this fix
    dateAdded: '2026-01-01',
    traceId: 'abc',
    // a real setting that must survive
    cancelEnabled: true,
  };
  const out = compileConvaiUpdateFromRecord(current, { knowledgeBaseIds: ['KB1'] }, { agentId: 'A1', locationId: 'LOC' });
  const body = out.body ?? out;
  for (const k of ['employeeType', 'errors', 'isDeleted', 'rootParentAgentId', 'id', 'dateAdded', 'traceId']) {
    assert.ok(!(k in body), `${k} must not reach the PUT body`);
  }
  // and the fix must not become a blunt filter: real settings still ride along
  assert.equal(body.cancelEnabled, true);
  assert.deepEqual(body.knowledgeBaseIds, ['KB1']);
});

// R-143 / D-68 / backlog 28: the PUT's DTO refuses `workingHours` and `steps` outright
// (`422 "property workingHours should not exist"`), so a read-merge-write that echoed them could
// not write ANY agent whose GET carried them — every agent-level edit and the autoPilot mode
// switch failed the same way. They are server projections and never ride the body.
test('compileConvaiUpdateFromRecord strips workingHours and steps (null or not) so the PUT is never 422d on them', () => {
  const current = {
    id: 'A1', name: 'Zoe', botType: 'FLOW_BUILDER_BOT', locationId: 'LOC', cancelEnabled: true, rescheduleEnabled: true,
    autoPilot: false, workingHours: null, steps: [{ id: 's' }], knowledgeBaseIds: ['KB1'],
  };
  const out = compileConvaiUpdateFromRecord(current, { knowledgeBaseIds: ['KB2'] }, { agentId: 'A1', locationId: 'LOC' });
  assert.equal('workingHours' in out.body, false);
  assert.equal('steps' in out.body, false);
  assert.deepEqual(out.body.knowledgeBaseIds, ['KB2']);
  assert.equal(out.body.employeeName, 'Zoe');
  assert.ok(out.collateralKeys.includes('cancelEnabled'));
  assert.equal(out.collateralKeys.includes('workingHours'), false, 'a key never sent cannot be collateral');
  const withHours = compileConvaiUpdateFromRecord({ ...current, workingHours: { mon: [] } }, { knowledgeBaseIds: ['KB2'] }, { agentId: 'A1', locationId: 'LOC' });
  assert.equal('workingHours' in withHours.body, false);
});

// Live-proven on the designated test sub-account 2026-09-07 (0.57.0 live-fire): an agent that has
// no summary/emailSettings configured READS them as `{}`, and echoing either back makes the PUT
// 422 on their INNER fields ("summary.enabled must be a boolean value", …). The identical PUT
// succeeds with both dropped, and the read-back leaves them `{}` with every collateral field
// intact. Same class as workingHours, one level in.
test('compileConvaiUpdateFromRecord drops an EMPTY summary/emailSettings, keeps a configured one', () => {
  // cancelEnabled/rescheduleEnabled are FLOW-only and are stripped for a prompt bot by
  // applyBotTypeCleanup — assert on a key that survives for this bot type.
  const base = { id: 'A1', name: 'Zoe', botType: 'PROMPT_BASED_BOT', locationId: 'LOC', autoPilotMaxMessages: 75, goal: 'g' };
  const empty = compileConvaiUpdateFromRecord({ ...base, summary: {}, emailSettings: {} }, { respondToAudio: true }, { agentId: 'A1', locationId: 'LOC' });
  assert.equal('summary' in empty.body, false);
  assert.equal('emailSettings' in empty.body, false);
  assert.equal(empty.collateralKeys.includes('summary'), false, 'a key never sent cannot be collateral');
  assert.equal(empty.body.autoPilotMaxMessages, 75, 'the whole-record contract still holds for every other key');

  const configured = { enabled: true, minimumMessages: 5, inactivity: '1h' };
  const kept = compileConvaiUpdateFromRecord({ ...base, summary: configured, emailSettings: { from: 'x@y.z' } }, { respondToAudio: true }, { agentId: 'A1', locationId: 'LOC' });
  assert.deepEqual(kept.body.summary, configured);
  assert.deepEqual(kept.body.emailSettings, { from: 'x@y.z' });

  const nulled = compileConvaiUpdateFromRecord({ ...base, summary: null }, { respondToAudio: true }, { agentId: 'A1', locationId: 'LOC' });
  assert.equal('summary' in nulled.body, false, 'null is the same unset state');
});

// Live-proven 2026-09-07: `actions` is a WRITE-ONLY convention — the PUT sends null as the UI
// does, the record reads back the real list, and holding the read-back to that null reported
// AGENT_VERIFY_MISMATCH on an update that had demonstrably written its field.
test('compileConvaiUpdateFromRecord marks `actions` write-only so the read-back is never held to the null it sends', () => {
  const out = compileConvaiUpdateFromRecord(
    { id: 'A1', name: 'Zoe', botType: 'PROMPT_BASED_BOT', locationId: 'LOC', actions: [{ id: 'act1' }], goal: 'g' },
    { respondToAudio: true }, { agentId: 'A1', locationId: 'LOC' },
  );
  assert.equal(out.body.actions, null, 'the UI sends null; that does not change');
  assert.deepEqual(out.writeOnlyKeys, ['actions']);
  // Seen live on 2026-12-24 (look-bot-fields-fb9s, 1b): a save with actions:null keeps the actions, and the read shows them. So a lost one is told (bl-1614).
  assert.equal(out.collateralKeys.includes('actions'), true, 'compared before and after, never held to the null');
});

// 0.64.0 replaced the partial-PUT compiler with a read-merge-write one and LOST two keys on the
// way. `wait` and `sleep` are not in UPDATE_FIELD_MAP because each fans out to several wire keys;
// the old compileConvaiUpdate handled them explicitly and compileConvaiUpdateFromRecord did not.
//
// The result was the worst available shape: parseConvaiPartialIR VALIDATES both, so a correct spec
// passed validation, was dropped, produced a PUT that changed nothing, and reported success —
// because the read-back verify found no mismatch on a field nothing had tried to change.
//
// Found on a live client account by a peer session whose separate waitTime control probe also
// failed to land, which is what turned "my payload was wrong" into "this path drops payloads".
test('update: wait and sleep reach the wire, and are counted as CHANGING not collateral', () => {
  const record = { _id: 'A1', locationId: 'LOC', employeeName: 'Bot', botType: 'conversation_ai',
    personality: 'old', mode: 'auto_pilot' };
  const changing = (spec) => {
    const p = compileConvaiUpdateFromRecord(record, spec, { agentId: 'A1', locationId: 'LOC' });
    return Object.keys(p.body).filter((k) => !p.collateralKeys.includes(k));
  };

  const w = changing({ wait: { value: 30, unit: 'seconds' } });
  assert.ok(w.includes('waitTime') && w.includes('waitTimeUnit'), `wait must reach the body, got ${w}`);

  const s = changing({ sleep: { onManualMessage: true, enabled: false } });
  assert.ok(s.includes('sleepOnManualMessage') && s.includes('sleepEnabled'), `sleep must reach the body, got ${s}`);

  // a mapped key still works — the fix must not narrow what already landed
  assert.ok(changing({ personality: 'NEW' }).includes('personality'));
});

test('update: a spec key the compiler cannot apply is REFUSED, never silently dropped', () => {
  // Restoring wait/sleep fixes two keys. It does not fix the shape that lost them — a compiler
  // that iterates what it knows and never looks at what it was handed. A misspelled key must not
  // buy a clean success and no change.
  const record = { _id: 'A1', locationId: 'LOC', employeeName: 'Bot', botType: 'conversation_ai', goal: 'g' };
  assert.throws(
    () => compileConvaiUpdateFromRecord(record, { thisKeyDoesNotExist: 'x' }, { agentId: 'A1', locationId: 'LOC' }),
    (e) => {
      assert.equal(e.code, 'SPEC_KEY_UNAPPLIED');
      assert.match(e.message, /thisKeyDoesNotExist/);
      assert.match(e.message, /Applicable keys:/, 'a refusal has to say what WOULD work');
      return true;
    });

  // near-miss spellings are the realistic case and must not slip through
  for (const bad of [{ personalty: 'x' }, { Wait: {} }, { knowledgeBaseId: ['k'] }]) {
    assert.throws(() => compileConvaiUpdateFromRecord(record, bad, { agentId: 'A1', locationId: 'LOC' }),
      /SPEC_KEY_UNAPPLIED|cannot apply spec key/, `${JSON.stringify(bad)} must be refused`);
  }

  // CONTROL: every applicable key together still compiles
  assert.doesNotThrow(() => compileConvaiUpdateFromRecord(record,
    { personality: 'p', goal: 'g', wait: { value: 1, unit: 'minutes' }, sleep: { enabled: true } },
    { agentId: 'A1', locationId: 'LOC' }));
});

// bl-181: reaching for rescheduleEnabled on the agent is a refusal, correctly — but it has to send
// the caller to the switch that works (the appointmentBooking action), not leave them stuck.
test('update: a refused rescheduleEnabled/cancelEnabled names the booking action as where the switch lives', () => {
  const record = { _id: 'A1', locationId: 'LOC', employeeName: 'Bot', botType: 'PROMPT_BASED_BOT', goal: 'g' };
  assert.throws(
    () => compileConvaiUpdateFromRecord(record, { rescheduleEnabled: true }, { agentId: 'A1', locationId: 'LOC' }),
    (e) => {
      assert.equal(e.code, 'SPEC_KEY_UNAPPLIED');
      assert.match(e.message, /appointmentBooking ACTION/);
      assert.match(e.message, /details\.rescheduleEnabled/);
      return true;
    });
  // CONTROL: an unrelated bad key does not get the booking hint
  assert.throws(
    () => compileConvaiUpdateFromRecord(record, { personalty: 'x' }, { agentId: 'A1', locationId: 'LOC' }),
    (e) => !/appointmentBooking ACTION/.test(e.message));
});

test('update: an agent stored with NO prompt field is refused before any PUT, even when the spec adds one', () => {
  const record = { _id: 'A1', locationId: 'LOC', employeeName: 'Bot', botType: 'PROMPT_BASED_BOT', goal: '', personality: '', instructions: '' };
  for (const spec of [{ name: 'x' }, { goal: 'now one' }]) {
    assert.throws(() => compileConvaiUpdateFromRecord(record, spec, { agentId: 'A1', locationId: 'LOC' }),
      (e) => e.code === 'AGENT_UNUPDATABLE' && /Nothing was sent/.test(e.message));
  }
  assert.doesNotThrow(() => compileConvaiUpdateFromRecord({ ...record, instructions: 'i' }, { name: 'x' }, { agentId: 'A1', locationId: 'LOC' }));
});

// T4 (2026-09-26): the update tool's gaps, each measured live on the designated test sub-account.
const T4_RECORD = {
  id: 'a', name: 'TEST agent', goal: 'g', botType: 'PROMPT_BASED_BOT', channels: ['SMS'],
  summary: { enabled: false, inactivity: { value: 15, unit: 'minutes' }, minimumMessages: 3, workflowIds: [],
    emailNotifications: { admins: false, allUsers: false, contactAssignedUser: false, specificUsers: [], customEmail: '' } },
};

test('T4: a partial summary is laid over the stored one and sent WHOLE', () => {
  const plan = compileConvaiUpdateFromRecord(T4_RECORD, { summary: { minimumMessages: 5, emailNotifications: { admins: true } } }, { agentId: 'a', locationId: 'L' });
  assert.deepEqual(plan.body.summary, { ...T4_RECORD.summary, minimumMessages: 5, emailNotifications: { ...T4_RECORD.summary.emailNotifications, admins: true } });
});

test('T4: an unconfigured summary ({}) merges onto the create default, never partial', () => {
  const plan = compileConvaiUpdateFromRecord({ ...T4_RECORD, summary: {} }, { summary: { minimumMessages: 4 } }, { agentId: 'a', locationId: 'L' });
  assert.equal(plan.body.summary.minimumMessages, 4);
  assert.deepEqual(plan.body.summary.inactivity, { value: 15, unit: 'minutes' });
});

test('T4: enabling the summary without a workflow id is refused before any request', () => {
  assert.throws(() => compileConvaiUpdateFromRecord(T4_RECORD, { summary: { enabled: true } }, { agentId: 'a', locationId: 'L' }), (e) => e instanceof IRError);
  const ok = compileConvaiUpdateFromRecord(T4_RECORD, { summary: { enabled: true, workflowIds: ['00000000-0000-4000-8000-0000000000f1'] } }, { agentId: 'a', locationId: 'L' });
  assert.equal(ok.body.summary.enabled, true);
});

test('T4: businessName, llm and response style are applied, and a style turns its switch on', () => {
  const plan = compileConvaiUpdateFromRecord(T4_RECORD, { businessName: 'B', llm: { primary: 'gpt-4.1', secondary: 'gpt-4.1-mini' }, responseLength: 'concise', channels: ['TIKTOK', 'Email'] }, { agentId: 'a', locationId: 'L' });
  assert.equal(plan.body.businessName, 'B');
  assert.deepEqual(plan.body.llm, { primary: 'gpt-4.1', secondary: 'gpt-4.1-mini' });
  assert.equal(plan.body.responseLength, 'concise');
  assert.equal(plan.body.aiResponseLengthEnabled, true);
  assert.deepEqual(plan.body.channels, ['TIKTOK', 'Email']);
  for (const k of ['businessName', 'llm', 'responseLength', 'aiResponseLengthEnabled']) assert.ok(!plan.collateralKeys.includes(k), k);
});

test('T4: the switch of the response style can be named alone to take it off (with a style beside it: convai-named-fields.test.mjs)', () => {
  const plan = compileConvaiUpdateFromRecord(T4_RECORD, { aiResponseLengthEnabled: false }, { agentId: 'a', locationId: 'L' });
  assert.equal(plan.body.aiResponseLengthEnabled, false);
});

test('T4: create carries businessName, llm and response style when authored', () => {
  const { create } = compileConvaiAgent({ name: 'T', mode: 'off', channels: ['Email'], goal: 'g', businessName: 'Biz', llm: { primary: 'gpt-4.1-mini', secondary: 'gpt-4.1' }, responseLength: 'detailed' }, { locationId: 'L' });
  assert.equal(create.body.businessName, 'Biz');
  assert.deepEqual(create.body.llm, { primary: 'gpt-4.1-mini', secondary: 'gpt-4.1' });
  assert.equal(create.body.responseLength, 'detailed');
  assert.equal(create.body.aiResponseLengthEnabled, true);
});

test('T4: a stopBot with fewer than 2 examples is refused before any request (server needs 2)', () => {
  assert.throws(() => compileConvaiAction({ type: 'stopBot', name: 'S', details: { stopBotExamples: ['bye'] } }, { locationId: 'L' }), (e) => e instanceof IRError);
  assert.doesNotThrow(() => compileConvaiAction({ type: 'stopBot', name: 'S' }, { locationId: 'L' }));
});

// t19 (2026-09-29): the current builder saves the prompt as ONE fullPrompt document. Measured live on the designated test
// sub-account: once fullPrompt is stored the three fields are frozen (a PUT changing them is ignored) and the bot answers
// from fullPrompt. So an edit of the three fields on such an agent must be refused before sending, and fullPrompt taken whole.
const FP_RECORD = { id: 'A1', locationId: 'LOC', employeeName: 'Bot', botType: 'PROMPT_BASED_BOT', personality: 'p', goal: 'g', instructions: 'old',
  fullPrompt: '## Personality\n\np\n\n## Goal\n\ng\n\n## Instructions\n\nold' };
const at = { agentId: 'A1', locationId: 'LOC' };

test('t19: the three prompt fields on an agent with a stored fullPrompt refuse FULLPROMPT_OWNS_PROMPT and return the stored prompt', () => {
  for (const spec of [{ instructions: 'new' }, { personality: 'x' }, { goal: 'x', name: 'n' }]) {
    assert.throws(() => compileConvaiUpdateFromRecord(FP_RECORD, spec, at), (e) => {
      assert.equal(e.code, 'FULLPROMPT_OWNS_PROMPT'); assert.equal(e.currentFullPrompt, FP_RECORD.fullPrompt); assert.match(e.message, /Nothing was sent/);
      return true;
    });
  }
  // CONTROL (the differential): the same spec on an agent WITHOUT fullPrompt compiles and writes the field.
  const { fullPrompt, ...noFp } = FP_RECORD;
  assert.equal(compileConvaiUpdateFromRecord(noFp, { instructions: 'new' }, at).body.instructions, 'new');
  // An EMPTY stored fullPrompt counts as absent.
  assert.equal(compileConvaiUpdateFromRecord({ ...FP_RECORD, fullPrompt: '' }, { instructions: 'new' }, at).promptOwner, 'fields');
});

test('t19: fullPrompt together with any of the three fields is refused on ANY agent (ambiguous)', () => {
  const { fullPrompt, ...noFp } = FP_RECORD;
  for (const rec of [FP_RECORD, noFp]) {
    assert.throws(() => compileConvaiUpdateFromRecord(rec, { fullPrompt: 'whole', goal: 'g2' }, at), (e) => e.code === 'FULLPROMPT_OWNS_PROMPT' && /ambiguous/.test(e.message));
  }
});

test('t19: spec.fullPrompt is written whole, verified as a set key, and names fullPrompt as the owner', () => {
  const plan = compileConvaiUpdateFromRecord(FP_RECORD, { fullPrompt: '## Instructions\n\nnew whole prompt' }, at);
  assert.equal(plan.body.fullPrompt, '## Instructions\n\nnew whole prompt');
  assert.ok(!plan.collateralKeys.includes('fullPrompt')); assert.equal(plan.promptOwner, 'fullPrompt');
  // The three old fields stay at home, and are compared after the save.
  for (const k of ['personality', 'goal', 'instructions']) { assert.ok(plan.collateralKeys.includes(k)); assert.equal(k in plan.body, false); }
  // Allowed on an agent without one (what the builder does), and switches the owner.
  const { fullPrompt, ...noFp } = FP_RECORD;
  assert.equal(compileConvaiUpdateFromRecord(noFp, { fullPrompt: 'x' }, at).promptOwner, 'fullPrompt');
  // An ordinary update keeps the stored fullPrompt as collateral.
  const other = compileConvaiUpdateFromRecord(FP_RECORD, { mode: 'off' }, at);
  assert.ok(other.collateralKeys.includes('fullPrompt')); assert.equal(other.promptOwner, 'fullPrompt');
});

test('t19: an empty or non-string fullPrompt is refused, and so is fullPrompt on a non-prompt bot', () => {
  for (const v of ['', '   ', 5]) assert.throws(() => compileConvaiUpdateFromRecord(FP_RECORD, { fullPrompt: v }, at), (e) => e.code === 'SCHEMA');
  assert.throws(() => compileConvaiUpdateFromRecord({ ...FP_RECORD, botType: 'FLOW_BUILDER_BOT' }, { fullPrompt: 'x' }, at), (e) => e.code === 'SPEC_KEY_UNAPPLIED');
});

test('t19: a stored fullPrompt counts as a prompt for the no-prompt refusal (the builder saves the three fields empty)', () => {
  const rec = { ...FP_RECORD, personality: '', goal: '', instructions: '' };
  assert.doesNotThrow(() => compileConvaiUpdateFromRecord(rec, { name: 'x' }, at));
  assert.throws(() => compileConvaiUpdateFromRecord({ ...rec, fullPrompt: '' }, { name: 'x' }, at), (e) => e.code === 'AGENT_UNUPDATABLE');
});

// agent-builder build 872 (2026-10-29) pre-save cleanup: outbound, rich elements, email. Source:
// analysis/2026-10-29-plugin-improvement-recon/conversation-ai-bundles/bundles/agentBuilderApp-872/static_js_async_agent-builder.b09001e57c95de06.js
const OUT = { outboundOpeningMessage: { mode: 'ai_generated', body: 'hi' }, outboundDisclaimer: { enabled: true, style: 'concise', customText: '' } };
test('872 cleanup: outbound fields are deleted when the location has outbound OFF', () => {
  const b = applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', ...OUT }, { isOutboundEnabled: false });
  assert.equal('outboundOpeningMessage' in b, false);
  assert.equal('outboundDisclaimer' in b, false);
});
test('872 cleanup: outbound fields are KEPT when outbound is ON, and when the flag is unknown', () => {
  for (const flags of [{ isOutboundEnabled: true }, {}, undefined]) {
    const b = applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', ...OUT }, flags);
    assert.deepEqual(b.outboundOpeningMessage, OUT.outboundOpeningMessage, JSON.stringify(flags));
    assert.deepEqual(b.outboundDisclaimer, OUT.outboundDisclaimer);
  }
});
test('872 cleanup: richElementSettings survives only on a PROMPT_BASED_BOT that has it', () => {
  const rich = { enabled: true, elements: {} };
  assert.deepEqual(applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', richElementSettings: rich }).richElementSettings, rich);
  assert.equal('richElementSettings' in applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', richElementSettings: null }), false);
  for (const botType of ['FLOW_BUILDER_BOT', 'FORM_BASED_BOT']) {
    assert.equal('richElementSettings' in applyBotTypeCleanup({ botType, richElementSettings: rich }), false, botType);
  }
});
test('872 cleanup: FLOW and FORM bots keep what the old rules kept (Review Focus 5)', () => {
  assert.deepEqual(applyBotTypeCleanup({ botType: 'FLOW_BUILDER_BOT', tones: ['friendly'], cancelEnabled: true }).tones, ['friendly']);
  const form = applyBotTypeCleanup({ botType: 'FORM_BASED_BOT', steps: [1], personality: 'p' });
  assert.deepEqual(form.steps, [1]); assert.equal('personality' in form, false);
});
test('872 cleanup: email fields go only when channel management is OFF and Email is not a channel', () => {
  const EMAIL = { emailWaitTime: 1, emailWaitTimeUnit: 'minutes', emailSettings: { emailFormat: 'plain_text' } };
  const off = applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', channels: ['SMS'], ...EMAIL }, { isChannelManagementEnabled: false });
  for (const k of Object.keys(EMAIL)) assert.equal(k in off, false, k);
  const withEmail = applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', channels: ['SMS', 'Email'], ...EMAIL }, { isChannelManagementEnabled: false });
  assert.equal(withEmail.emailWaitTime, 1);
  const managed = applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', channels: ['SMS'], ...EMAIL }, { isChannelManagementEnabled: true });
  assert.equal(managed.emailWaitTime, 1);
  const unknown = applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', channels: ['SMS'], ...EMAIL });
  assert.equal(unknown.emailWaitTime, 1);
});
test('872 cleanup: the prompt fields are NOT blanked (the editor sets personality/goal/instructions to "" — not ported)', () => {
  assert.equal(applyBotTypeCleanup({ botType: 'PROMPT_BASED_BOT', personality: 'p', goal: 'g' }).personality, 'p');
});

// ---- W5a Task 5: the wave keys, and V2 flow agents fail closed ---------------------------------
// Partial employee PUTs MERGE on V1 flow, prompt and V2 (live 2026-10-30, knowledge
// sniffs/convai-wave-2026-10-29/live-partial-put-booleans.json). Prompt/V1 keep the read-merge-write;
// V2 sends the V2 editor's own partial body (ui-capture-10-flowv2.json) and nothing else.
const PROMPT_RECORD = () => ({ id: 'agent_1', locationId: 'loc_1', name: 'Bot', mode: 'off', channels: ['SMS'], botType: 'PROMPT_BASED_BOT',
  personality: 'p', goal: 'g', instructions: 'i', llm: { primary: 'claude-haiku-5-5', secondary: 'gemini-3.8-flash' },
  respondToImages: true, sleepEnabled: true, autoPilotMaxMessages: 73,
  outboundOpeningMessage: { mode: 'ai_generated', body: 'Send a short, friendly greeting.' },
  outboundDisclaimer: { enabled: true, style: 'concise' } });
const V2_RECORD = () => ({ id: 'agent_2', locationId: 'loc_1', name: 'Flow V2', mode: 'off', botType: 'FLOW_BUILDER_BOT_V2',
  channels: ['SMS', 'IG', 'FB', 'WebChat', 'Live_Chat', 'WhatsApp'], personality: 'p', goal: 'g', instructions: 'i',
  cancelEnabled: false, rescheduleEnabled: true, autoPilotMaxMessages: 100, respondToImages: false, dateUpdated: 'x' });
const OPENER = { mode: 'static', body: 'Hi {{contact.first_name}}, checking in.' };
const DISCLAIMER = { enabled: true, style: 'custom', customText: 'Sent by an AI assistant' };
const RICH = { enabled: true, customRulesOnly: false,
  elements: { richText: { enabled: true }, quickReplies: { enabled: true }, linkButtons: { enabled: true }, list: { enabled: true }, image: { enabled: false }, file: { enabled: true } },
  customInstructions: [{ name: 'Rule 1', type: 'quickReplies', trigger: 'asks what services exist', enabled: true }] };

test('update: the three wave keys land in the PUT body as set keys; every other stored key is echoed', () => {
  const out = compileConvaiUpdateFromRecord(PROMPT_RECORD(), { outboundOpeningMessage: OPENER, outboundDisclaimer: DISCLAIMER, richElementSettings: RICH },
    { agentId: 'agent_1', locationId: 'loc_1' });
  assert.deepEqual(out.body.outboundOpeningMessage, OPENER);
  assert.deepEqual(out.body.outboundDisclaimer, DISCLAIMER);
  assert.deepEqual(out.body.richElementSettings, RICH);
  for (const k of ['outboundOpeningMessage', 'outboundDisclaimer', 'richElementSettings']) assert.ok(!out.collateralKeys.includes(k), k);
  // echoed, untouched, and watched as collateral
  assert.deepEqual(out.body.llm, { primary: 'claude-haiku-5-5', secondary: 'gemini-3.8-flash' });
  assert.equal(out.body.respondToImages, true);
  assert.equal(out.body.sleepEnabled, true);
  assert.equal(out.body.personality, 'p');
  assert.ok(out.collateralKeys.includes('respondToImages'));
});

test('update: a stored opener/disclaimer is echoed when the whole record goes and the spec does not touch it', () => {
  const out = compileConvaiUpdateFromRecord(PROMPT_RECORD(), { respondToAudio: true }, { agentId: 'agent_1', locationId: 'loc_1' });
  assert.deepEqual(out.body.outboundOpeningMessage, PROMPT_RECORD().outboundOpeningMessage);
  assert.ok(out.collateralKeys.includes('outboundDisclaimer'));
});

test('update: the wave keys are validated (BAD_OPENER / BAD_DISCLAIMER) before anything is compiled', () => {
  assert.throws(() => compileConvaiUpdateFromRecord(PROMPT_RECORD(), { outboundOpeningMessage: { mode: 'static', body: '' } }, { agentId: 'agent_1' }), (e) => e.code === 'BAD_OPENER');
  assert.throws(() => compileConvaiUpdateFromRecord(PROMPT_RECORD(), { outboundDisclaimer: { enabled: true, style: 'custom' } }, { agentId: 'agent_1' }), (e) => e.code === 'BAD_DISCLAIMER');
});

test('update: richElementSettings on a FLOW_BUILDER_BOT is refused (prompt bots only)', () => {
  const flow = { ...PROMPT_RECORD(), botType: 'FLOW_BUILDER_BOT' };
  assert.throws(() => compileConvaiUpdateFromRecord(flow, { richElementSettings: RICH }, { agentId: 'agent_1' }), (e) => e.code === 'RICH_ELEMENTS_PROMPT_ONLY');
});

test('create: FLOW_BUILDER_BOT_V2 is refused with a pointer to the editor; nothing compiled', () => {
  assert.throws(() => compileConvaiAgent({ ...fullIR, botType: 'FLOW_BUILDER_BOT_V2' }, { locationId: 'LOC' }),
    (e) => e.code === 'V2_CREATE_UNSUPPORTED' && /editor/i.test(e.message));
});

test('create: the wave keys are refused with a pointer to update_convai_agent (create does not apply them)', () => {
  assert.throws(() => compileConvaiAgent({ ...fullIR, outboundOpeningMessage: OPENER }, { locationId: 'LOC' }),
    (e) => e.code === 'SPEC_KEY_UNAPPLIED' && /update_convai_agent/.test(e.message));
});

test('V2 update: cancel/reschedule go as the editor\'s own partial body, EXACTLY {locationId, cancelEnabled, rescheduleEnabled}', () => {
  const out = compileConvaiUpdateFromRecord(V2_RECORD(), { cancelEnabled: true }, { agentId: 'agent_2', locationId: 'loc_1' });
  assert.equal(out.method, 'PUT');
  assert.equal(out.path, '/ai-employees/employees/agent_2');
  assert.deepEqual(out.body, { locationId: 'loc_1', cancelEnabled: true, rescheduleEnabled: true }, 'the switch not named keeps its stored value');
  assert.deepEqual(Object.keys(out.body).sort(), ['cancelEnabled', 'locationId', 'rescheduleEnabled']);
  assert.ok(out.collateralKeys.includes('mode') && out.collateralKeys.includes('channels') && out.collateralKeys.includes('autoPilotMaxMessages'));
  assert.ok(!out.collateralKeys.includes('cancelEnabled') && !out.collateralKeys.includes('dateUpdated'));
  const both = compileConvaiUpdateFromRecord(V2_RECORD(), { cancelEnabled: false, rescheduleEnabled: false }, { agentId: 'agent_2', locationId: 'loc_1' });
  assert.deepEqual(both.body, { locationId: 'loc_1', cancelEnabled: false, rescheduleEnabled: false });
});

test('V2 update: every other key is refused pre-write with a pointer to the editor — name, mode, channels, prompt, rich, outbound', () => {
  const specs = [{ name: 'X' }, { mode: 'auto-pilot' }, { channels: ['SMS'] }, { fullPrompt: '## Goal\n\nx' }, { instructions: 'x' },
    { richElementSettings: RICH }, { outboundOpeningMessage: OPENER }, { outboundDisclaimer: DISCLAIMER }, { llm: { primary: 'gpt-4.1' } },
    { cancelEnabled: true, name: 'X' }, {}];
  for (const spec of specs) {
    assert.throws(() => compileConvaiUpdateFromRecord(V2_RECORD(), spec, { agentId: 'agent_2', locationId: 'loc_1' }),
      (e) => e.code === 'V2_KEY_REFUSED' && /editor/i.test(e.message), JSON.stringify(spec));
  }
});

test('update: turning an existing agent INTO a V2 agent is refused', () => {
  assert.throws(() => compileConvaiUpdateFromRecord(PROMPT_RECORD(), { botType: 'FLOW_BUILDER_BOT_V2' }, { agentId: 'agent_1' }),
    (e) => e.code === 'V2_CREATE_UNSUPPORTED');
});
test('a new list for a bot whose only rule is the one that HighLevel made: the rule goes along; a rule of yours stays as it is (p226-yvqz)', () => {
  const own = { id: 'made', mode: 'all', knowledgeBaseIds: ['KB1'], triggerCondition: '', priority: 1 }, bot = (rules) => ({ id: 'A1', name: 'Bot', botType: 'PROMPT_BASED_BOT', mode: 'off', fullPrompt: 'Answer.', goal: 'g', personality: 'p', instructions: 'i', knowledgeBaseIds: ['KB1'], knowledgeBaseTriggers: rules }), go = (rules, list) => compileConvaiUpdateFromRecord(bot(rules), { knowledgeBaseIds: list }, { agentId: 'A1', locationId: 'LOC' });
  assert.deepEqual(go([own], ['KB1', 'KB2']).body.knowledgeBaseTriggers, [{ ...own, knowledgeBaseIds: ['KB1', 'KB2'] }]);
  assert.deepEqual(go([own], []).body.knowledgeBaseTriggers, []);
  assert.ok(!go([own], ['KB2']).collateralKeys.includes('knowledgeBaseTriggers'));
  const mine = { ...own, mode: 'custom', triggerCondition: 'price' }, out = go([mine], ['KB1', 'KB2']); assert.deepEqual(out.body.knowledgeBaseTriggers, [mine]); assert.ok(out.collateralKeys.includes('knowledgeBaseTriggers'));
});

test('compileConvaiAgent: a handover that names no user gets a warning, and is still built', () => {
  const hand = (details) => { const warns = [], out = compileConvaiAgent({ ...fullIR, actions: [{ type: 'humanHandOver', name: 'Human', details: { triggerCondition: 'They ask for a human being', ...details } }] }, { locationId: 'LOC', warn: (m) => warns.push(m) }); assert.equal(out.actions.length, 1); return warns.filter((w) => /^HANDOVER_TO_NOBODY/.test(w)); };
  assert.equal(hand({}).length, 1); assert.match(hand({})[0], /action "Human" names no user/); assert.equal(hand({ assignToUserId: '' }).length, 1);
  assert.equal(hand({ assignToUserId: 'user-1' }).length, 0); assert.equal(hand({ enabled: false }).length, 0, 'an action that is off runs for nobody');
});
