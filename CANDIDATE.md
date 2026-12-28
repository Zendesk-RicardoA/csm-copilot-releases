# ISMA 0.3.12 App Foundry candidate

Use this release for authorized testing. The normal ISMA setup page follows the
existing `main` branch. It does not install this candidate.

- Version: `0.3.12-isma.live.codex.20261228153530`
- Git ref: `codex/isma-app-foundry-20261228153530`
- [Published candidate and matching setup asset](https://github.com/Zendesk-RicardoA/csm-copilot-releases/releases/tag/isma-setup-v0.3.12-isma.live.codex.20261228153530)

## Update an existing ISMA installation

Ask Codex desktop:

> Update my existing ISMA to `0.3.12-isma.live.codex.20261228153530` from
> `https://github.com/Zendesk-RicardoA/csm-copilot-releases.git` at ref `codex/isma-app-foundry-20261228153530`.
> Preserve my ISMA settings, sign-in and cases. Apply the matching setup and
> verify the installed version.

After setup reports that the exact version is installed, restart Codex and open
a fresh chat. Use your existing company sign-in if prompted. The setup workflow
locates the matching release asset automatically. Keep any existing local setup
and case data.

If using the Codex CLI, first run `codex plugin marketplace list`. If the
`isma` registration points to a different source or ref, remove that
**marketplace registration only** with `codex plugin marketplace remove isma`.
Then run:

```sh
codex plugin marketplace add https://github.com/Zendesk-RicardoA/csm-copilot-releases.git --ref codex/isma-app-foundry-20261228153530
codex plugin add isma@isma
```

Complete ISMA setup in Codex desktop and restart. A marketplace refresh of
`main` will keep the version published on that branch.

## What to check

- In a fresh chat, verify the loaded version above and that App Foundry is available.
- For Renewal Prep, use the approved shared renewal deck by exact file ID in the
  private run. A personal copy of a template is unnecessary.
- Verify that the private deck has 13 slides, with Peer comparison immediately
  after Progress, and review the rendered pages before accepting the build.
- Record independent first-run or upgrade results against this exact candidate.
  See [the acceptance checklist](RELEASE-CHECKLIST.md).
