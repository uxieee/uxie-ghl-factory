// A Loop and a Router can be written in two ways: as the IR has them (settings and branches beside `name`), or as GHL stores
// them and describe_step_type shows them (in `attributes`). Nothing read the second way, so the settings were dropped without
// a word: a range loop became a list loop with no list, a router became a router with no branch (bl-1056). Build and edit both
// read a step through here, before anything else looks at it.
import { mapNodes } from './ir.mjs';
import { loopForm } from './loop-authoring.mjs';
import { routerForm } from './router-authoring.mjs';

/** The same nodes, each Loop and Router in the IR's own form. The caller's objects are not changed. */
export const readContainerForms = (nodes) => mapNodes(nodes, (n) => routerForm(loopForm(n)));

/** The same for the step of an edit op. */
export const readStepForm = (step) => (step && typeof step === 'object' ? readContainerForms([step])[0] : step);
