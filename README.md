# Install ISMA

ISMA brings customer information and recent interactions together to prepare outreach, meetings, plans and presentations. One plugin serves CSMs and managers.

Ask factual data questions directly. When a built-in report does not cover your question, ISMA can use your existing verified Snowflake connection within the requested scope. A read-only analysis does not need a case or repeated approval prompts.

**No GitHub account or invitation is needed.** You need the Codex desktop app and your own company access to the connected tools.

## 1. Start setup

Open the [ISMA setup page](https://zendesk-ricardoa.github.io/csm-copilot-releases/#install) on your Mac and select **Open ISMA setup in Codex**. Review the request and select **Send**. If Codex asks for a folder, create or select an empty folder for setup.

Codex downloads the plugin and its matching setup. Follow the approval prompts. If Codex cannot reach GitHub, approve the one-time network request if Codex shows it.

If Snowflake software is missing or incompatible, approve the Python and Snowflake CLI installation when asked. ISMA downloads and checks its own software in a dedicated folder. You do not need Homebrew, a preinstalled Python, or terminal commands.

## 2. Finish setup

When asked, quit and reopen the desktop app. Return to the [ISMA setup page](https://zendesk-ricardoa.github.io/csm-copilot-releases/#finish), select **Open the ISMA setup check in Codex**, and select **Send**.

Use your own company accounts for sign-in. Setup shows which connections are ready and which need attention. You are finished when the connections needed for your chosen task are ready.

If setup stops, share the error message with the release owner. Keep passwords and sign-in codes private.

## Existing installations

Ask Codex to update ISMA from this repository while preserving your settings. For a Git-registered installation, the commands are `codex plugin marketplace upgrade isma` and `codex plugin add isma@isma`. Then complete the matching setup and restart into a new chat. A local-folder registration needs to be replaced with this exact HTTPS Git source first.

## Release information

Current package: **0.3.7-isma.live.codex.20261104161057**. The exact versioned setup is published before the installation branch is updated. Setup verifies the release digest, complete installed-file inventory and frozen release proof before importing settings. Shared release policy and non-credential connection settings are public; each person's credentials, profiles, cases and approvals stay local. Company authentication and source permissions determine data access.

The dependency checklist covers Snowflake, Gmail, Google Calendar, Google Drive, Converge, Zendesk Help Center, optional Slack and Cerebro, and private deck components. Supported additional installations need the user's approval and are verified before setup continues. Open an approved email draft in Gmail and use Insert signature to add your saved signature.

This owner-authorized public candidate update retains the existing no-expiry policy and private draft protections. All automated checks passed for the frozen package. Independent colleague installation, live customer workflows and human rendered-output acceptance are separate from these technical checks.
