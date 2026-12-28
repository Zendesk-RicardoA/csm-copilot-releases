# ISMA

**ISMA is the Customer Success package for Codex at Zendesk.** Use it to decide which accounts need attention, prepare for customer conversations, and follow through on commitments. You review the work and approve actions that reach customers or update records.

[Set up ISMA](https://zendesk-ricardoa.github.io/csm-copilot-releases/#install) · [Browse the skills directory](https://zendesk-ricardoa.github.io/csm-copilot-releases/skills/)

You need the Codex desktop app on your Mac and your company sign-in for the tools you use. Setup does not require a GitHub account or invitation.

## Principles

1. **Keep it clear.** Lead with the answer and the next step. Use plain language.
2. **Verify before you act.** Check the account, source, and date. Say what’s missing or uncertain.
3. **Keep the CSM in control.** Show the draft or proposed change. Get approval before sending, sharing, or updating a record.
4. **Keep guidance current.** Verify changes against the source and fix outdated instructions where they live.

## Prompts to try

- **After a customer call.** “Review yesterday’s customer calls. Show me what we promised, check what’s already done, and prepare the replies and Gainsight logs I need to review.” *Requires the Customer Meeting Follow-up skill.*
- **Prioritize open work.** “Show my open Gainsight calls to action. Tell me which accounts need a first contact and which have an outcome due soon.”
- **Prepare for renewal.** “Help me prepare for a renewal conversation. Show recent progress, opportunities, and what I should validate with the customer.”

## Setup and support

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

Current package: **0.3.7-isma.live.codex.20261218153116**. The exact versioned setup is published before the installation branch is updated. Setup verifies the release digest, complete installed-file inventory and frozen release proof before importing settings. Shared release policy and non-credential connection settings are public; each person's credentials, profiles, cases and approvals stay local. Company authentication and source permissions determine data access.

The dependency checklist covers Snowflake, Gmail, Google Calendar, Google Drive, Converge, Zendesk Help Center, optional Slack and Cerebro, and private deck components. Supported additional installations need the user's approval and are verified before setup continues. Open an approved email draft in Gmail and use Insert signature to add your saved signature.

This public candidate fixes the startup check that could hide ISMA’s tools in Codex. The frozen package passed the technical checks. Independent colleague setup and live workflow acceptance are still pending.
