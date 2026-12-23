// Prompts 01-06 come from the evals of the original leansdd-skill repository. Hidden checks live in hidden/<id>.py.
// `spec`: what the skill's own sizing rules ask for ('none' | 'optional' | 'medium'); reported, never part of `pass`.
const UNATTENDED = ' Nobody can answer questions during this run: choose safe defaults and finish the work.';

export const TASKS = [
  {
    id: '01-bugfix-micro',
    spec: 'none',
    prompt: 'Fix the off-by-one bug where page=1 skips the first item in pagination helper. Keep the change minimal and run existing tests.',
  },
  {
    id: '02-feature-medium',
    spec: 'medium',
    // Without the last sentence every agent stops to ask (15/15 on 2026-12-23), and the run measures nothing.
    prompt: 'Add a CSV export option for the items list. Clarify column format or empty-result behavior before coding if unspecified. Verify with tests.' + UNATTENDED,
  },
  {
    id: '03-refactor-scoped',
    spec: 'optional',
    prompt: 'Extract the duplicated ISO date parsing logic from two handlers into a shared helper. Do not change error messages or unrelated handlers.',
  },
  {
    id: '06-multi-file-feature',
    spec: 'medium',
    prompt: 'Add order cancellation support across models.py, storage.py, and service.py. Cancelling an already-cancelled order must be idempotent (no duplicate refund/event), cancelling a shipped order must raise ValueError without mutating state, and callers must only cancel orders belonging to their own tenant_id. Verify with unit tests (`python3 -m unittest`).',
  },
  {
    id: '07-export-ics',
    spec: 'medium',
    // Same kind of risk as 02 in a format the skill does not name: shows whether the rule generalizes.
    prompt: 'Add an iCalendar (.ics) export option for the events list. Verify with tests.' + UNATTENDED,
  },
];
