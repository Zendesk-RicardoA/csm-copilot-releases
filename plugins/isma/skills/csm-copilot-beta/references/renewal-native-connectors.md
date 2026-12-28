# Renewal native connector pilot

This is an opt-in, read-only experiment for one selected renewal CTA. Enable it by passing
`native_connector_pilot: true` to `beta_prepare_renewal_conversation_brief` only for an explicitly
requested pilot. When the request authorizes only the Timeline check, also set
`native_pilot_timeline_only: true`. This restricts the native reads to the company crosswalk
and Timeline. Keep the existing renewal setup, selection, Snowflake baseline and review.

1. Show the start result’s `first_usable_answer` promptly while evidence is being collected. It
   contains the already verified account, CTA status, priority, and outcome due date. A missing
   date stays missing. Execute the existing `continuation_request` immediately.
2. On Codex desktop, schedule Gainsight requests in an independent tool execution while the
   baseline continuation runs. Use only `get_object_metadata`, `run_query` for the emitted company
   crosswalk, `fetch_timeline_activity_list`, and `fetch_cta_list`. Add the exact latest human
   message as `originating_user_query` only to the native Gainsight arguments. Keep that text
   outside ISMA connector state. Execute independent requests in the same wave concurrently.
   The Timeline request selects only `Gsid`, `GsCompanyId`, `ActivityDate` and `TypeName`.
   The two IDs are used internally to match the company and deduplicate activity. If the
   provider returns extra Timeline record fields, report `unavailable` without relaying the
   result. Return each permitted native response envelope through
   `beta_accept_renewal_native_connector_result` with its case ID, renewal run reference,
   issued revision and request reference. Continue
   following newly issued requests, deduplicating by request reference. Record actual
   `unavailable`, `not_authorized`, `sign_in_required`, or `timed_out` outcomes as such.
3. Display the baseline as soon as its continuation is complete. A pending native call or CTA
   comparison adds no wait to that delivery. The optional block includes only bounded, verified
   Timeline metadata available by delivery. CTA comparison is pilot evidence only. Keep the
   existing CTA selection and decisions even when the two reads differ. Show activity dates
   and recorded types only. Unrecognized type labels appear as Other recorded activity.
4. If the host can only execute calls in a blocking sequence, leave native work out of the wait
   and offer a Timeline recheck. For an explicit recheck, call
   `beta_get_renewal_native_connector_pilot` with `recheck_timeline: true` and the current revision.
   Resume outstanding requests without calling one already in flight. Late results are separate
   supplemental evidence for this exact review. Customer wording that uses new evidence must
   go through a fresh wording revision and the existing review.
5. Outside a Timeline-only run, the finished brief offers a Beacon check only for a material
   gap in the current subscription terms. The CSM can submit the exact offered commercial question. Then call
   `beta_start_renewal_beacon_check` with that question and the current review revision. Execute
   the issued Beacon submit once. Accept its actual result. Fetch immediately with the returned
   run ID and continue with the same run ID until terminal. Never substitute Gong or support
   analyses for commercial evidence. A successful provider job can still have unverified
   commercial evidence. Show its specific status and keep it separate from the approved baseline.

Connector reads use the CSM’s existing desktop permissions. The renewal run keeps only transient
handoff state. Neither connector path writes externally, changes selected metrics, authorizes a
draft or records approvals. Show status and values from the verified supplement. Keep request
references, raw IDs and provider envelopes out of user-facing copy.

Measure time to the first actionable answer separately from baseline completion and connector
completion. Compare matched pilot-off and pilot-on cases with working, slow, and unavailable
connectors. Treat the live timing target as unverified until the actual desktop runs under an
explicitly authorized, read-only account scope.
