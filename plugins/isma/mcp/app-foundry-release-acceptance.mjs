import {createHash} from 'node:crypto';

const root = 'marketplace/plugins/isma/';
const marker = root + 'mcp/app-foundry-release-acceptance.mjs';
const reviews = ['meeting_prep', 'renewal_preparation'];
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function appFoundryBundleFingerprint(files = {}) {
  if (!Object.hasOwn(files, marker)) return null;
  const prefix = root + 'shared-presentations/';
  const names = Object.keys(files).filter(name => name.startsWith(prefix)).sort();
  if (!['src/host-shared-execution.mjs', 'src/renewal-template-assembly.mjs']
      .every(name => hash(files[prefix + name])) || !names.every(name => hash(files[name]))) {
    throw new Error('The frozen App Foundry implementation is incomplete.');
  }
  return createHash('sha256').update(names.map(name => name + '\0' + files[name] + '\n').join('')).digest('hex');
}

export function acceptsLiveWorkflow(descriptor, workflow, bundle) {
  const acceptance = descriptor.acceptance || {};
  const outcome = acceptance.live_workflows?.[workflow];
  if (outcome === 'passed') return true;
  if (!bundle || workflow !== 'outreach' || outcome !== 'read_only_passed_saved_draft_check_waived') return false;
  const waiver = acceptance.outreach_saved_draft_waiver;
  return waiver?.check === 'outreach_saved_unsent_gmail_draft' && waiver.decision === 'owner_waived'
    && waiver.package_sha256 === descriptor.package_sha256 && hash(waiver.package_sha256)
    && waiver.verified_account === true && waiver.verified_contact === true
    && waiver.native_evidence_attached === true && waiver.gmail_write_invoked === false;
}

export function acceptsAppFoundryReviews(descriptor, bundle) {
  const acceptance = descriptor.acceptance || {};
  const outcomes = acceptance.app_foundry_reviews;
  if (!bundle || acceptance.app_foundry_bundle_sha256 !== bundle
      || !outcomes || Object.keys(outcomes).length !== reviews.length) return false;
  return reviews.every(workflow => {
    const item = outcomes[workflow];
    return item?.owner_only === true && item.verified === true
      && ['native_deck_sha256', 'native_revision_sha256', 'compiled_plan_sha256', 'slide_order_sha256']
        .every(field => hash(item[field]))
      && (workflow !== 'renewal_preparation' || hash(item.shared_source_sha256)
        && hash(item.shared_source_version_sha256));
  });
}
