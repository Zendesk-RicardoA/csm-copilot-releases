# Install ISMA

ISMA brings customer information and recent interactions together to prepare outreach, meetings, plans and presentations. One plugin serves CSMs and managers.

Ask factual data questions directly. When a built-in report does not cover your question, ISMA can use your existing verified Snowflake connection within the requested scope. A read-only analysis does not need a case or repeated approval prompts.

**No GitHub account or invitation is needed.** You need the Codex desktop app and your own company access to the connected tools.

## 1. Start setup

Open the [ISMA setup page](https://zendesk-ricardoa.github.io/csm-copilot-releases/#install) on your Mac and select **1. Open ISMA setup in Codex**. Review the request and select **Send**. If Codex asks for a folder, create or select an empty folder for setup.

Codex downloads the plugin and its matching setup. Follow the approval prompts. If Codex cannot reach GitHub, approve the one-time network request if Codex shows it.

## 2. Resume setup and connect required tools

After Codex reports that ISMA is installed, open the [ISMA setup page](https://zendesk-ricardoa.github.io/csm-copilot-releases/#finish), select **2. Resume or finish ISMA setup in Codex**, and select **Send**. This step checks the installation and completes the matching release setup. If Codex asks you to restart, quit and reopen the desktop app, then use the same link again.

Codex runs ISMA’s dependency checklist for the workflows you choose. Follow the **Install** and **Connect** prompts for the plugins you need, such as Gmail, Google Calendar, and Google Drive (including Docs and Slides). Sign in with your own company accounts.

If Snowflake software is missing or incompatible, approve installation of Python and Snowflake CLI when asked. ISMA installs them in a dedicated folder. Converge for Gong and Zendesk Help Center use company-approved connections when required.

Setup shows what is ready for each workflow and gives you the next step for anything still needed.

If setup stops, share the error message with the release owner. Keep passwords and sign-in codes private.

## Existing installations

Ask Codex to update ISMA from this repository while preserving your settings. For a Git-registered installation, the commands are `codex plugin marketplace upgrade isma` and `codex plugin add isma@isma`. Then complete the matching setup and restart into a new chat. A local-folder registration needs to be replaced with this exact HTTPS Git source first.

## Release information

Current package: **0.3.7-isma.live.codex.20261104161057**. The exact versioned setup is published before the installation branch is updated. Setup verifies the release digest, complete installed-file inventory and frozen release proof before importing settings. Shared release policy and non-credential connection settings are public; each person's credentials, profiles, cases and approvals stay local. Company authentication and source permissions determine data access.

The dependency checklist covers Snowflake, Gmail, Google Calendar, Google Drive, Converge, Zendesk Help Center, optional Slack and Cerebro, and private deck components. Supported additional installations need the user's approval and are verified before setup continues. Open an approved email draft in Gmail and use Insert signature to add your saved signature.

This owner-authorized public candidate update retains the existing no-expiry policy and private draft protections. All automated checks passed for the frozen package. Independent colleague installation, live customer workflows and human rendered-output acceptance are separate from these technical checks.
