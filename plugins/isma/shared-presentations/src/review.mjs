import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { PrototypeError, SOURCE_VERSION, DESIGN_VERSION, validateDraft } from './fixtures.mjs';

const canonical = value => value === null || typeof value !== 'object' ? JSON.stringify(value) : Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
export const digest = value => createHash('sha256').update(canonical(value)).digest('hex');

export function createReviewService({ secret = randomBytes(32), now = () => Date.now(), validate = validateDraft,
  sourceVersion = SOURCE_VERSION, designVersion = DESIGN_VERSION } = {}) {
  function sign(payload) {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
  }
  function verify(token, kind) {
    if (typeof token !== 'string' || token.length > 2500) throw new PrototypeError('RECEIPT_INVALID', 'The demo receipt is missing or invalid.', 403);
    const parts = token.split('.');
    if (parts.length !== 2) throw new PrototypeError('RECEIPT_INVALID', 'The demo receipt is invalid.', 403);
    const actual = Buffer.from(parts[1], 'base64url');
    const expected = createHmac('sha256', secret).update(parts[0]).digest();
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new PrototypeError('RECEIPT_INVALID', 'The demo receipt could not be verified.', 403);
    let payload;
    try { payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch { throw new PrototypeError('RECEIPT_INVALID', 'The demo receipt is invalid.', 403); }
    if (payload.kind !== kind || !Number.isFinite(payload.expiresAt) || payload.expiresAt <= now()) throw new PrototypeError('REVIEW_EXPIRED', 'This demo review expired. Review the current content again.', 409);
    return payload;
  }
  const session = profileId => sign({ kind: 'synthetic-session', profileId, nonce: randomBytes(18).toString('base64url'), expiresAt: now() + 60 * 60 * 1000 });
  const readSession = token => verify(token, 'synthetic-session');
  function approve(actor, input) {
    const proposal = validate(actor.profileId, input);
    const contentDigest = digest(proposal);
    const expiresAt = now() + 10 * 60 * 1000;
    return { reviewToken: sign({ kind: 'synthetic-review', actor: actor.nonce, profileId: actor.profileId, accountId: proposal.account?.id || proposal.accountId, contentDigest, sourceVersion, designVersion, expiresAt }), contentDigest, expiresAt, proposal };
  }
  function assertReviewed(actor, input, token) {
    const receipt = verify(token, 'synthetic-review');
    if (receipt.actor !== actor.nonce || receipt.profileId !== actor.profileId) throw new PrototypeError('REVIEW_OWNER_MISMATCH', 'Review this content in the current demo session.', 403);
    const proposal = validate(actor.profileId, input);
    if (receipt.contentDigest !== digest(proposal) || receipt.sourceVersion !== sourceVersion || receipt.designVersion !== designVersion) throw new PrototypeError('REVIEW_CHANGED', 'The content, account, source, or design changed. Review it again.', 409);
    return { proposal, receipt };
  }
  return { session, readSession, approve, assertReviewed };
}
