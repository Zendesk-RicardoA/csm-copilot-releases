// Transient owner-bound orchestration for native Gainsight Timeline dates and types.
import { randomUUID } from "node:crypto";

import { BetaError } from "./core.mjs";
import {
  GAINSIGHT_RESULT_TTL_MS,
  acceptRenewalGainsightResult,
  createRenewalGainsightPilot,
  recheckRenewalGainsightTimeline,
  renewalGainsightPilotStatus,
} from "./renewal-native-gainsight.mjs";
import {
  acceptRenewalBeaconResult,
  accountBeaconOffer,
  renewalBeaconStatus,
  startRenewalBeaconCheck,
} from "./renewal-native-beacon.mjs";

const SELECTION_GAP = "The selected account could not be verified for Gainsight Timeline.";

function scopedError() {
  return new BetaError("ACCOUNT_TIMELINE_SCOPE_CHANGED", "Use the current verified account selection for Gainsight Timeline.");
}

function scopedPilot(selection, startedAt) {
  return createRenewalGainsightPilot({
    accountId: selection?.accountId,
    accountName: selection?.accountName,
    timelineOnly: true,
    startedAt,
  });
}

function isCurrent(read) {
  try {
    return read.isCurrent === null || read.isCurrent() === true;
  } catch {
    return false;
  }
}

function project(read, native, includeRequests) {
  const timeline = native?.timeline ?? (read.resolving
    ? { state: "pending", rows: [] }
    : { state: "unavailable", rows: [], reason: SELECTION_GAP });
  const { state, rows, reason } = timeline;
  return {
    account_timeline_ref: read.ref,
    status: read.resolving ? "resolving_account" : state,
    timeline: { state, rows, ...(reason ? { reason } : {}) },
    ...(includeRequests ? { native_requests: native?.native_requests ?? [] } : {}),
  };
}

export class AccountTimelineReads {
  #reads = new Map();

  constructor({ now = Date.now } = {}) {
    this.now = now;
  }

  #remove(read) {
    clearTimeout(read.expiryTimer);
    this.#reads.delete(read.ref);
  }

  #prune() {
    const now = this.now();
    for (const read of this.#reads.values()) if (read.expiresAt <= now) this.#remove(read);
  }

  #owned(ownerRef, ref) {
    this.#prune();
    const read = this.#reads.get(ref);
    if (!read || read.ownerRef !== ownerRef) {
      throw new BetaError("ACCOUNT_TIMELINE_READ_UNAVAILABLE", "Use the current Gainsight Timeline reference for this account.");
    }
    if (!isCurrent(read)) {
      this.#remove(read);
      throw scopedError();
    }
    return read;
  }

  #stillActive(read) {
    if (this.#reads.get(read.ref) !== read) return false;
    if (read.expiresAt <= this.now() || !isCurrent(read)) {
      this.#remove(read);
      return false;
    }
    return true;
  }

  start({ ownerRef, selection, readSelection, scopeKey = null, isCurrent: scopeCheck = null }) {
    const direct = selection != null;
    const asyncResolver = typeof readSelection === "function";
    if (typeof ownerRef !== "string" || !ownerRef.trim() || direct === asyncResolver
        || (readSelection != null && !asyncResolver)
        || (scopeKey !== null && (typeof scopeKey !== "string" || !scopeKey.trim()))
        || (scopeCheck !== null && typeof scopeCheck !== "function")) {
      throw new BetaError("ACCOUNT_TIMELINE_SELECTION_REQUIRED", "Use one verified account selection for Gainsight Timeline.");
    }
    const startedAt = this.now();
    const read = {
      ref: randomUUID(), ownerRef, scopeKey, isCurrent: scopeCheck,
      expiresAt: startedAt + GAINSIGHT_RESULT_TTL_MS, resolving: asyncResolver,
    };
    if (!isCurrent(read)) throw scopedError();

    this.#prune();
    if (scopeKey !== null) {
      const existing = [...this.#reads.values()].find(item => item.ownerRef === ownerRef && item.scopeKey === scopeKey);
      if (existing && this.#stillActive(existing)) {
        // A failed resolver has no identity or evidence to reuse. Replace it
        // only with a fresh, verified selection for this owner and scope.
        if (direct && !existing.resolving && !existing.pilot) {
          this.#remove(existing);
        } else {
          if (direct && existing.pilot?.accountId !== selection.accountId) throw scopedError();
          return this.status({ ownerRef, ref: existing.ref });
        }
      }
    }

    if (direct) {
      try {
        read.pilot = scopedPilot(selection, startedAt);
      } catch {
        throw new BetaError("ACCOUNT_TIMELINE_SELECTION_REQUIRED", "Use one verified account selection for Gainsight Timeline.");
      }
    }
    this.#reads.set(read.ref, read);
    read.expiryTimer = setTimeout(() => this.#remove(read), GAINSIGHT_RESULT_TTL_MS);
    read.expiryTimer.unref();
    if (asyncResolver) void this.#resolve(read, readSelection, startedAt);
    return this.status({ ownerRef, ref: read.ref });
  }

  async #resolve(read, readSelection, startedAt) {
    try {
      // Return the request reference before running the authorized identity resolver.
      await Promise.resolve();
      if (!this.#stillActive(read)) return;
      const selection = await readSelection();
      if (this.#stillActive(read)) read.pilot = scopedPilot(selection, startedAt);
    } catch {
      // Source errors can carry identity or raw rows. The display has a fixed gap.
    } finally {
      read.resolving = false;
    }
  }

  status({ ownerRef, ref, includeRequests = true }) {
    const read = this.#owned(ownerRef, ref);
    const native = read.pilot ? renewalGainsightPilotStatus(read.pilot, this.now()) : null;
    return project(read, native, includeRequests);
  }

  accept({ ownerRef, ref, request_ref, source_status, result }) {
    const read = this.#owned(ownerRef, ref);
    if (!read.pilot) {
      throw new BetaError("ACCOUNT_TIMELINE_RECEIPT_INVALID", "Use a current native Gainsight Timeline request for this account.");
    }
    let native;
    try {
      native = acceptRenewalGainsightResult(read.pilot, {
        request_ref,
        source_status: source_status === "failed" ? "unavailable" : source_status,
        result,
      }, this.now());
    } catch (error) {
      if (!(error instanceof BetaError)) throw error;
      throw new BetaError("ACCOUNT_TIMELINE_RECEIPT_INVALID", "Use the actual result for the current, unused Gainsight Timeline request.");
    }
    return project(read, native, true);
  }

  recheck({ ownerRef, ref }) {
    const read = this.#owned(ownerRef, ref);
    const native = read.pilot ? recheckRenewalGainsightTimeline(read.pilot, this.now()) : null;
    return project(read, native, true);
  }

  beaconOffer({ ownerRef, ref }) {
    const read = this.#owned(ownerRef, ref);
    const { native_request, suggested_question, ...status } = renewalBeaconStatus(read.pilot);
    if (status.status !== "not_started") return { account_timeline_ref: ref, ...status };
    if (read.resolving) return { account_timeline_ref: ref, status: "resolving_account" };
    const offer = accountBeaconOffer(read.pilot?.accountName);
    if (!offer) return { account_timeline_ref: ref, status: "unavailable", gap: "The selected account could not be verified for Beacon." };
    read.beaconOffer = offer;
    return { account_timeline_ref: ref, ...status, beacon_offer: { ...offer } };
  }

  startBeacon({ ownerRef, ref, question }) {
    const read = this.#owned(ownerRef, ref);
    const status = startRenewalBeaconCheck(read.pilot, { question, offer: read.beaconOffer }, this.now());
    delete read.beaconOffer;
    return { account_timeline_ref: ref, ...status };
  }

  acceptBeacon({ ownerRef, ref, request_ref, source_status, result }) {
    const read = this.#owned(ownerRef, ref);
    const { suggested_question, ...status } = acceptRenewalBeaconResult(read.pilot, { request_ref, source_status, result }, this.now());
    return { account_timeline_ref: ref, ...status };
  }
}
