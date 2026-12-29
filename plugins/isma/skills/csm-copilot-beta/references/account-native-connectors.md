# Account Timeline and commercial checks

Use the narrow Gainsight Timeline handoff for one verified account at a time. It can add recorded
activity dates and types to a workflow. It runs under the CSM’s existing desktop permissions.

## Start in the existing workflow

- **Customer Planning and Meeting Prep.** Pass `include_account_timeline: true` to
  `beta_start_meeting_prep_account_brief` with the usual named account, selected CTA, manager
  selection, or case. Continue the same account brief. A recording selection remains a separate
  workflow step.
- **Account Prioritization and Outreach.** For one selected account, pass
  `include_account_timeline: true` to `beta_run_journey_a_contact_evidence`. If Meeting Prep returned
  `outreach_account_selection` for this exact account, pass its `account_brief_ref` and the exact
  `account_name` to `beta_register_selected_account` with the active Outreach case. Use the same
  current conversation. This reuses the verified in-book identity before the rest of the meeting
  brief finishes. Follow the returned continuation request and keep its issued references. Open CTA
  lists, multi-account research, and chat-only draft edits do not start Timeline.
- **Renewal Conversation Brief.** Pass `include_account_timeline: true` to
  `beta_prepare_renewal_conversation_brief` with the bound case and requested account or selected CTA. Start the existing
  baseline continuation immediately. Use the resulting `account_timeline` handoff.
- **Daily Focus and Book of Business Analysis.** Deliver the normal digest or book report without
  Timeline calls. If the CSM explicitly requests recent Timeline activity for one exact in-book
  account, use `beta_start_account_timeline({account_name})`. The same control can handle an explicit
  in-book follow-up when an account workflow has no usable handoff. An ambiguous account match
  requires a single exact selection. A list, rank, calendar event, or one-row report does not select
  the account.

## Reuse the selected account

- **Renewal Prep.** For an explicit request use `account_name` and `explicitly_requested: true`
  without requiring a task. Add `cta_request` when the CSM specifically requests a task.
  If a queue task is already selected, reuse its verified work reference instead of the name.
  For a named renewal, reuse the exact account's current verified Meeting Prep
  `account_brief_ref` or `named_account_ref` with `account_name`. A stale or
  mismatched reference needs a fresh verified selection. Pair a named-account
  reference for a queue task only with its matching selection.
  For coverage or an escalation use the direct named path with `allow_outside_book: true`.
- **Daily Focus and Book of Business.** Deliver the digest or report first. When the CSM explicitly
  selects one named account for Timeline or a Beacon follow-up, pass a current verified account
  reference to `beta_start_account_timeline` with that name. If there is no reference, use
  `beta_start_named_account_pilot` with `daily_focus` or `portfolio_analytics`, then pass the
  verified reference. For a selected Daily Focus work signal, pass that row's
  daily_focus_work_item_ref (its workItemId) and exact displayed account name to the pilot. This
  checks the Salesforce ID already associated with the row and uses the native Success Owner
  mapping. Ordinary explicitly named follow-ups can still verify by name. If that check is
  unavailable, the existing exact in-book Timeline lookup remains the fallback.
  Meeting Prep and Outreach can also reuse the returned reference.

## Run and display the Timeline handoff

1. Keep its `account_timeline_ref` in this conversation. Use `beta_get_account_timeline` with that
   reference to get the current state and issued `native_requests` without waiting. Use the same
   reference for later updates. For an explicit retry of a failed source, use
   `recheck_timeline: true` on that control. Keep the same verified account scope.
2. Follow every issued request until Timeline reaches a terminal state. Use
   `get_object_metadata` for the company and activity schemas, `run_query` for the
   exact company crosswalk and `fetch_timeline_activity_list` for the activity dates and types.
   Pass each permitted result unchanged. Metadata rows can omit trailing optional cells.
   Handle every new request returned by the acceptance tool once. Never route activities
   through the company query, skip the activity tool or treat a pending result as empty. For
   each official Gainsight call, add the latest human message verbatim as `originating_user_query`
   in the native tool arguments. Keep that text outside the ISMA evidence result. If the verbatim
   request includes contact details or other text outside the approved Timeline scope, omit the
   optional call and report the gap. Run independent requests together when the desktop host can
   continue the baseline independently.
3. The Timeline read has an exact verified company condition and a bounded date window. Its
   only record fields are `Gsid`, `GsCompanyId`, `ActivityDate`, and `TypeName`. Use the IDs for
   transient matching and deduplication. Subjects, notes, authors, participants, contact fields and
   native CTA reads are outside this handoff. If a Timeline provider record contains any extra
   field, stop that source and report `not_authorized` without passing along the result or its values.
4. Return each permitted actual native result to `beta_accept_account_timeline_result` with the
   issued `account_timeline_ref`, `request_ref`, and `source_status`. Record actual unavailability,
   sign-in, permission, and timeout outcomes. Run each request reference once. Follow only new
   requests returned for the same read.
5. Deliver the baseline when it is ready. Preserve the tool’s complete first text block and its
   status. Add the separate verified Timeline dates and safe activity types if available, once. Keep
   unknown types generic. A record shows that an activity was logged, and a complete successful read
   can show no returned activity. A pending, failed, or capped result must retain its visible limit.
   If a provider call is slow or the host can only wait in sequence, deliver the baseline and leave
   the optional source for an explicit recheck. A late result belongs to the same current account and
   can be shown separately. Review any customer wording that changes through the existing gates.

## Offer a Beacon commercial check when relevant

After delivering the baseline for the exact account, a CSM request for a commercial check or a
material gap in current subscription terms can justify `beta_get_account_beacon_offer` with the same
`account_timeline_ref`. The account must already be verified. An unavailable Timeline source does not
block a commercial check for that account. The same control returns the current safe Beacon status.
For a Beacon-only request from Daily Focus or Book of Business, use the same exact-account lookup
to establish scope and leave its issued Gainsight requests unused.

Show the exact offered question if present. Call `beta_start_account_beacon_check` with the same
reference, that exact question, and `explicit_submission_requested: true` only after the CSM
explicitly asks to submit it. An account preparation request or a generic “continue” does not
authorize the Beacon submit. The check is limited to the finance-adjusted Product Retention source.
Keep Gong, support analytics, broad portfolio searches and other sources outside this request.

Execute the returned native submit once. Accept its actual status and run ID through
`beta_accept_account_beacon_result`. Execute the returned fetch immediately with the same run ID
and continue the same-run fetch until terminal. Use the returned references and actual outcomes.
For a successful fetch, relay the original run ID and status plus only the one final text block,
unchanged. If the provider wraps it in `agent_response.message_payload`, provide a JSON string
with `content` containing just that original text block. Exclude thinking, tool-use, tool-result,
and suggested-query blocks. Use only separately verified commercial rows from ISMA’s result.
If scope or the result cannot be verified, keep that gap visible. Keep this check separate from the
baseline and existing review controls.
