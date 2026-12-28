# Install ISMA

**App Foundry candidate testers:** follow the [0.3.12 candidate update guide](CANDIDATE.md)
before using the setup page below. The existing setup links follow `main`.

ISMA brings customer information and recent interactions together to prepare outreach, meetings, plans and presentations. One plugin serves CSMs and managers.

Ask factual data questions directly. When a built-in report does not cover your question, ISMA can use your existing verified Snowflake connection within the requested scope. A read-only analysis does not need a case or repeated approval prompts.

**No GitHub account or invitation is needed.** You need the Codex desktop app and your own company access to the connected tools.

## 1. Start setup

Open the [ISMA setup page](https://zendesk-ricardoa.github.io/csm-copilot-releases/#install) on your Mac and select **1. Open ISMA setup in Codex**. Review the request and select **Send**. If Codex asks for a folder, create or select an empty folder for setup.

Codex downloads the plugin and its matching setup. Follow the approval prompts. If Codex cannot reach GitHub, approve the one-time network request if Codex shows it.

## 2. Resume setup and connect required tools

After Codex reports that ISMA is installed, open the [ISMA setup page](https://zendesk-ricardoa.github.io/csm-copilot-releases/#finish), select **2. Resume or finish ISMA setup in Codex**, and select **Send**. This step can update the affected public ISMA installation, then check the installed version and complete its matching setup. If Codex asks you to restart, quit and reopen the desktop app, then use the same link again.

Codex runs ISMA’s dependency checklist for the workflows you choose. Follow the **Install** and **Connect** prompts for the plugins you need, such as Gmail, Google Calendar, and Google Drive (including Docs and Slides). Sign in with your own company accounts.

If Snowflake software is missing or incompatible, approve installation of Python and Snowflake CLI when asked. ISMA installs them in a dedicated folder. Converge for Gong and Zendesk Help Center use company-approved connections when required.

Setup shows what is ready for each workflow and gives you the next step for anything still needed.

If setup stops, share the error message with the release owner. Keep passwords and sign-in codes private.

## Existing installations

Ask Codex to update ISMA from this repository while preserving your settings. For a Git-registered installation, the commands are `codex plugin marketplace upgrade isma` and `codex plugin add isma@isma`. Then complete the matching setup and restart into a new chat. A local-folder registration needs to be replaced with this exact HTTPS Git source first.

## Release information

This branch carries **0.3.12-isma.live.codex.20261228153530** for candidate testing.
See the [matching setup asset](https://github.com/Zendesk-RicardoA/csm-copilot-releases/releases/tag/isma-setup-v0.3.12-isma.live.codex.20261228153530) and the
[acceptance checklist](RELEASE-CHECKLIST.md).
