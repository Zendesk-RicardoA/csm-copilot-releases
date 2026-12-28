---
name: setup
description: Complete or repair first-run ISMA setup, audit installed and missing dependencies, carry approved supported installations through verification, and resume setup without repeating approvals.
---

# ISMA first-run setup

Installation adds the plugin. It does not approve customer access, authenticate a
person, verify a Slides builder or complete any customer workflow.

## Check before changing anything

For a fresh install or upgrade, inspect the supported Codex marketplace listing
and the installed package version first. The normal distribution is the
GitHub marketplace. Public repositories require no GitHub account, invitation,
GitHub CLI or GitHub sign-in. Use the exact HTTPS repository clone URL supplied by the owner or
verified from Git metadata; never invent it. If only a downloaded/local folder
is registered, explain that Git upgrades will not follow that folder. With the
existing installation authorization, replace only this plugin's marketplace
registration with the supplied Git source and install the same plugin. Preserve
all private state. If the source URL is unavailable, ask for that one missing
repository link; do not silently choose local installation or request a setup
attachment. A local/offline installation remains available when explicitly
chosen. A newer version's setup file must never be applied to an older plugin.

Resolve the plugin root from this installed skill's directory (`../..`). Use the
desktop's existing Node runtime to run the packaged helper
`mcp/marketplace-setup.mjs inspect`. Do not fetch or install another Node runtime.
The helper returns only setup status; never print the private files.
Prefer a standalone child process for all helper commands. The host JavaScript
REPL can orchestrate that process; do not import and execute the helper in the
REPL's module context. Resolve the existing desktop Node executable once and
reuse it. Do not install another Node runtime to work around an invocation error.

- If `configured`, continue the normal native setup wizard. Do not import again.
- If `private_setup_required`, run the same bundled helper with `download`.
  It discovers this plugin's registered GitHub marketplace and reads public
  repositories anonymously. Only a private repository reuses the user's existing
  GitHub access. It downloads the exact installed version's
  published setup asset. It checks GitHub's size and SHA-256 digest and the
  existing frozen release proof, complete plugin inventory and private controls.
  A valid owner-only local cache is reused when setup resumes. Do not ask the
  user to attach or send a setup file, install another download tool, or paste
  a token. Do not create, edit or guess release controls.
- For `downloaded` or `cached`, use only the returned verified `setup_file` path
  in the apply step below. For `configured`, continue the native setup wizard.
- For a private-repository GitHub sign-in error, give the one returned GitHub sign-in step and
  resume after the user completes it. Access, SSO, unavailable-release and
  connectivity errors have different next actions; follow the returned code.
  Public release availability and rate-limit errors do not need a GitHub account.
  Do not loop through reinstallations or repeated sign-in attempts. If the
  user explicitly chooses offline setup, the existing matching-file apply path
  remains available; it is not the normal installation route.
- If blocked, show the returned code and next action. Do not modify a manifest,
  retry a sign-in to repair release configuration, or bypass company restrictions.

## Apply only the selected release setup

Use the user's existing setup authorization; ask once only if saving bounded
local release setup has not already been authorized. Collect any missing
authorization and own company sign-in name in one question. Retain the supplied
values when resuming; do not ask again after a command-input error. This is
only an SSO login hint; identity and permissions come from actual authentication.
Never ask for a password, token or sign-in code.

After that authorization, invoke `mcp/marketplace-setup.mjs apply` using the
existing Node runtime. Supply this JSON through the process's standard input,
not command-line arguments, shell interpolation, a repository file or a log:

```json
{
  "setup_file": "/absolute/path/to/selected/private-setup.json",
  "local_configuration_authorized": true,
  "login_hint": "operator@example.invalid"
}
```

When the shell tool cannot pipe structured input safely, use the host JavaScript
tool to launch a child with `spawn` from `node:child_process`, arguments
`[helperPath, 'apply']` and `stdio:['pipe','pipe','pipe']`. Here `helperPath` is the
installed helper's absolute path and the executable is the resolved desktop
Node binary. Write `JSON.stringify(request)` with `child.stdin.end(...)` before
awaiting the child's completion. Capture its bounded status and exit code.
Never run a bare `apply` command and wait for input from the user. If the helper
returns `MARKETPLACE_SETUP_INPUT_REQUIRED`, repair the invocation once using
the authorization and login hint already provided; do not repeat empty calls.

Replace the example with only the verified download path and the user's supplied login
hint. The helper verifies the exact plugin, frozen release proof, controls and
renderer contracts before saving anything. It preserves credentials, personal
settings and cases; it does not install software, sign in, query sources, update
builders or create drafts. Do not run customer workflows during this step.

If `restart_required`, tell the user to restart the desktop app and open a fresh
chat. Do not claim the current process has reloaded the configuration.
When newly installed tools are not exposed in the current chat, complete these
available local release-setup steps first. Then request the one required restart
and fresh chat, with the installed version and remaining company sign-in and
dependency checks stated plainly. Do not stop at "installed" or repeatedly
request fresh chats before finishing the local helper steps. Never claim manager
research, source verification or full onboarding from release setup alone.

## Continue the existing setup controls

Start with `beta_get_dependency_checklist` and `beta_start_setup_wizard` for setup.
Choose the requested workflow, or `all` for a complete installation checklist.
Use `beta_setup_status` with `connect_snowflake_if_needed: true` when starting a task.
It verifies the configured Snowflake connection and opens company sign-in if needed.
After verification, continue the task in the same turn. Gmail and Drive checks apply
when saving a draft or reading an approved renewal guide.

Use the native profile or connection check first when the provider's tools are
available. For Gmail or Drive, run its `get_profile` and pass a successful result
as an observation with `dependency_id: "gmail"` or `"drive"`,
`tools_available: true`, `connection_state: "verified"`, and
`evidence_source: "native_probe"`. Pass only these bounded fields to
`beta_get_dependency_checklist` or the wizard status or resume control. The
checklist already uses ISMA's recorded Snowflake verification.

Use Plugin Management to inspect an unclear installation or to resolve a
specific install or connection action. Use the host's enabled tool inventory for
Converge and Zendesk Help Center.
Check the local Cerebro plugin with the supported Codex plugin list, without
requiring a separate Cerebro MCP. It is optional for service ownership work.
Use `beta_prepare_snowflake_setup` for local Snowflake prerequisites when needed.
Report a provider's actual sign-in requirement, missing installation or access
failure using its specific check. If a probe is unavailable, state which check
is missing. Use harmless profile and connection probes for onboarding.

Show every checklist row, including optional dependencies, with one of: ready,
installed but not checked, missing, sign-in needed, blocked, optional or not
needed for this workflow. Include the next concrete action for each non-ready
required dependency. A failure or missing result is not proof of absence.

After explicit authorization to install a named missing component, execute the
returned `beta_install_setup_dependency` request with
`installation_authorized:true`. Use `beta_continue_setup_installation` while
the same job runs; never launch a duplicate or ask for the same approval again.
The fixed Snowflake recipe installs a private, versioned Python and Snowflake
CLI environment for Apple Silicon or Intel Macs. It downloads only the pinned
runtime archive, verifies its size and SHA-256, and installs the hash-locked
binary packages. Homebrew and a preinstalled Python are not prerequisites.
The approval must name both Python and Snowflake CLI. Use the native installer;
do not improvise a download, shell script or package-manager installation.
It checks free space and folder access, preserves existing files, reports
progress, resumes verified downloads and activates the new environment only
after its local checks pass. Existing working software is reused. A broken
installation can be repaired through a separate private environment after
approval; existing connection profiles remain intact.
A known interrupted worker is reconciled before an explicit same-scope retry.
An uncertain or still-running worker must not be duplicated. Cerebro uses its
existing company marketplace. Do not use sudo or change security settings.
If an approved recipe fails, show its specific safe failure and remedial step.
Retry that same recipe only when requested, with `retry_failed:true`; the
control reuses the prior same-scope approval. A restart with uncertain progress
requires reconciliation, not another installation. Exit success is not enough:
the control verifies the supported local runtime or installed enabled plugin.

For host plugins, resolve the exact provider through Plugin Management and use
its supported install/connect UI, then verify and resume this same checklist.
For Converge and Help Center, use the existing approved company MCP setup and
each person's own sign-in. If no host install/connect action is exposed, show
the one missing company setup or IT step. Do not invent a tool or endpoint,
copy another person's configuration/credentials, or loop through unavailable
actions. Local installation, company authorization and source access remain
separate. Keep optional dependencies from blocking a ready workflow.

Continue `beta_configure_snowflake_zdp`, `beta_connect_snowflake_zdp` and
`beta_resume_setup_wizard` as needed. Profile creation and installation have
separate scopes; existing authorization persists. Browser sign-in belongs to
the individual and is never delegated or imported.

After source identity verification, use `beta_get_account_access_mode` and save
the user's chosen mode through `beta_set_account_access_mode`. CSM mode uses
the assigned book. Manager mode enables bounded name search followed by exact
account selection under actual source permissions; it grants no role, inherits
no CSM book and changes no owned-CTA or portfolio scope. Do not infer a manager's
permissions from their title or the selected mode.

Keep connection readiness separate from workflow verification. ISMA has no Gmail
signature capture or signature-test setup step. Save approved unsent drafts
through Gmail, then ask the user to open the draft and use Gmail's Insert
signature control to apply their saved signature before reviewing/sending it.
Do not claim it was applied automatically. Preserve legacy private signature
files without reading, refreshing or deleting them. Slides setup must not
prevent book analysis or account preparation.
If setup was part of an already requested task, resume that task once its
preflight allows it. For a setup-only request, finish by reporting the setup
result and any actual manual action.
