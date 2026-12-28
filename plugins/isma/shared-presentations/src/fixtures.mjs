// Invented examples only. These IDs and values have no source-system mapping.
export const SOURCE_VERSION = 'invented-2026-11-02-v1';
export const DESIGN_VERSION = 'code-layout-experiment-v2';
export const profiles = [
  { id: 'demo-csm', label: 'Demo CSM', mode: 'csm', accounts: ['demo-outdoors'] },
  { id: 'demo-manager', label: 'Demo manager', mode: 'manager', accounts: ['demo-outdoors', 'demo-transit'] }
];
const accounts = [
  { id: 'demo-outdoors', name: 'Example Outdoors', industry: 'Outdoor retail', team: 12,
    currentTickets: 2020, previousTickets: 1840, replyHours: 9.1,
    priorities: ['Understand the reasons for repeat contacts', 'Make support knowledge easier to find', 'Agree on one measured improvement'],
    observations: ['The invented snapshot records 2,020 tickets, compared with 1,840 in the previous month.', 'The invented median first reply time is 9.1 hours.', 'The example support team has 12 agents.'] },
  { id: 'demo-transit', name: 'Example Transit', industry: 'Transport services', team: 8,
    currentTickets: 960, previousTickets: 1100, replyHours: 4.8,
    priorities: ['Review support demand across channels', 'Check which answers need updating', 'Choose one improvement to validate'],
    observations: ['The invented snapshot records 960 tickets, compared with 1,100 in the previous month.', 'The invented median first reply time is 4.8 hours.', 'The example support team has 8 agents.'] }
];
export class PrototypeError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
export function profileFor(id) {
  const profile = profiles.find(x => x.id === id);
  if (!profile) throw new PrototypeError('DEMO_PROFILE_REQUIRED', 'Choose one of the two invented demo profiles.');
  return profile;
}
export function visibleAccounts(profileId) {
  const profile = profileFor(profileId);
  return accounts.filter(x => profile.accounts.includes(x.id)).map(({ id, name, industry, team }) => ({ id, name, industry, team }));
}
export function accountFor(profileId, accountId) {
  if (!profileFor(profileId).accounts.includes(accountId)) throw new PrototypeError('DEMO_ACCOUNT_ACCESS_DENIED', 'This demo profile cannot use that invented account.', 403);
  const account = accounts.find(x => x.id === accountId);
  if (!account) throw new PrototypeError('DEMO_ACCOUNT_NOT_FOUND', 'Choose an account from the returned demo list.', 404);
  return structuredClone(account);
}
export function buildProposal(profileId, accountId, workflow = 'meeting_prep') {
  const account = accountFor(profileId, accountId);
  if (!['meeting_prep', 'renewal_brief'].includes(workflow)) throw new PrototypeError('WORKFLOW_UNSUPPORTED', 'Choose meeting preparation or a renewal conversation brief.');
  const renewal = workflow === 'renewal_brief';
  return {
    account, workflow, sourceVersion: SOURCE_VERSION, designVersion: DESIGN_VERSION, synthetic: true,
    evidence: account.observations.map((text, i) => ({ id: `invented-evidence-${i + 1}`, text, source: 'Invented local fixture', state: 'synthetic' })),
    gaps: ['Customer priorities have not been confirmed.', 'No real customer records or call transcripts were read.', ...(renewal ? ['The renewal date and commercial terms are not established.'] : ['No customer satisfaction result is supplied.'])],
    slides: [
      { id: 'purpose', title: renewal ? 'Plan the renewal conversation' : 'Make support easier to plan', bullets: [ `A working conversation for ${account.name}.`, 'Review the example observations and check what matters to the team.', 'Agree on the next step together.' ], evidenceRefs: [] },
      { id: 'observations', title: 'Start with the observations', bullets: account.observations, evidenceRefs: ['invented-evidence-1', 'invented-evidence-2', 'invented-evidence-3'] },
      { id: 'discussion', title: renewal ? 'Confirm the renewal priorities' : 'Choose a useful starting point', bullets: renewal ? ['Confirm the renewal timing before including a date.', 'Ask what the team needs from its support setup.', 'Validate options without assuming product entitlement.'] : account.priorities, evidenceRefs: [] },
      { id: 'next_steps', title: 'Agree on the next steps', bullets: ['Validate the observations with the customer.', 'Choose one action, an owner, and a success measure.', 'Review progress at a time agreed with the team.'], evidenceRefs: [] }
    ]
  };
}
export function validateDraft(profileId, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PrototypeError('DRAFT_INVALID', 'A structured draft is required.');
  const proposal = buildProposal(profileId, input.accountId, input.workflow);
  if (!Array.isArray(input.slides) || input.slides.length !== proposal.slides.length) throw new PrototypeError('SLIDE_COUNT_INVALID', 'Keep all four prototype slides. Nothing is silently omitted.', 422);
  const boundedText = (value, limit, label) => {
    if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\u0000-\u001f]/.test(value)) throw new PrototypeError('TEXT_FIT_REQUIRED', `${label} must contain 1–${limit} characters without line breaks. Shorten or revise it; it will not be truncated.`, 422);
    return value.trim();
  };
  proposal.slides = input.slides.map((slide, i) => {
    const original = proposal.slides[i];
    if (slide?.id !== original.id || !Array.isArray(slide.bullets) || slide.bullets.length !== 3) throw new PrototypeError('SLIDE_STRUCTURE_INVALID', 'Preserve each slide ID and all three text points.', 422);
    return { ...original, title: boundedText(slide.title, 64, 'Slide title'), bullets: slide.bullets.map(x => boundedText(x, 120, 'Slide point')) };
  });
  return proposal;
}
