# bestskills

[Leia em português](README.md)

Gets Claude Code, Codex and Antigravity ready for software engineering. You pick skills, plugins and a working framework from an explained list, and the tool calls each one's official installer.

## Usage

Requires Node.js 22.20 or newer. The `update` command also needs Git, and Spec Kit needs [uv](https://docs.astral.sh/uv/).

```bash
# Once the package is published to npm
npx bestskills

# From source
npm install
node bin/bestskills.js
```

| Command | What it does |
|---|---|
| `bestskills` | Wizard: agents, scope, working method and resources. Shows every command before running it |
| `bestskills list` | Lists everything, with an explanation, context cost, license and link |
| `bestskills update` | Revisits the source repositories and updates what is in this project and in the global scope |
| `bestskills update --check` | Only shows what changed |

| Option | Effect |
|---|---|
| `--dry-run` | Shows the commands without running them |
| `--yes` | Asks nothing. Install uses the default items in this project (Codex and Antigravity plugins are always global); `update` applies only what has no alert |

## What you can install

**Working method** (one or none; nothing is preselected)

| Option | Good for |
|---|---|
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) | Large features, 3 or more files, vague requirements |
| [Spec Kit](https://github.com/github/spec-kit) | Teams that want explicit phases and templates |
| [BMAD](https://github.com/bmad-code-org/BMAD-METHOD) | Products planned from scratch, with several roles |
| [cc-sdd](https://github.com/gotalab/cc-sdd) | People used to Kiro's workflow |
| [Superpowers](https://github.com/obra/superpowers) | Long autonomous sessions, test-first |
| [Matt Pocock](https://github.com/mattpocock/skills) | Step-by-step control |
| None | Bug fixes, refactors and small tasks |

Spec frameworks cost tokens and pay off mostly in large or ambiguous work. In a [50-ticket test](https://uvik.net/blog/spec-driven-development-benchmark/), they helped with features and changes to 6 or more files, but not with bug fixes or refactors.

**Resources** (✓ is preselected)

| Group | Items |
|---|---|
| Code quality | [Ponytail](https://github.com/DietrichGebert/ponytail) ✓, [source-driven-development](https://github.com/addyosmani/agent-skills) ✓, [Karpathy](https://github.com/multica-ai/andrej-karpathy-skills) (plugin, or rules in `CLAUDE.md`), [find-bugs](https://github.com/getsentry/skills) |
| Security | [security-and-hardening](https://github.com/addyosmani/agent-skills) ✓ |
| Testing | [property-based-testing](https://github.com/trailofbits/skills), [playwright-cli](https://github.com/microsoft/playwright-cli) |
| PRs and context | [iterate-pr](https://github.com/getsentry/skills), [context-engineering](https://github.com/addyosmani/agent-skills) |
| Extra tools | [Context7](https://github.com/upstash/context7), [ccusage](https://github.com/ccusage/ccusage), [RTK](https://github.com/rtk-ai/rtk), [context-mode](https://github.com/mksglu/context-mode) |

Not every item exists for every agent. When there is no official path, the tool shows "not available" or the manual step instead of improvising.

## Safety

- **Skills** are installed at a fixed commit, listed in the [catalog](src/catalog.json). **Plugins** come in their current version, because their installers cannot pin one.
- **`update` compares files with the source Git repository** and warns about new or changed scripts and hooks, license changes and archived repositories. A check that cannot run is also reported as an alert.
- **Skills you edited** are not updated unless you select them.
- **Your `CLAUDE.md` and `AGENTS.md`** are never replaced. The cc-sdd installer would do that, so if either file exists the tool only shows the command.
- **One failure does not stop the rest.** Failed items appear at the end with the command to retry.
- Installer telemetry is turned off during the run, for those that honour `DO_NOT_TRACK`, `DISABLE_TELEMETRY` or an option of their own.

Skills and plugins run with your agent's permissions. Read what you install.

## Limits

- Developed and tested on Linux. Not tested on macOS yet; on Windows, use WSL.
- Claude Code plugins only change when their authors release a new version; if there are only new commits, `update` says nothing changed.
- Codex and Antigravity do not record a plugin's commit, so `update` can only tell whether it equals the latest version.
- `update` does not track Context7, ccusage and RTK, or the Karpathy text appended to `CLAUDE.md`.
- To remove something, use the official tool: `npx skills remove`, `claude plugin uninstall`, `codex plugin remove` or `agy plugin uninstall`.

## Development

```bash
npm test                            # offline tests
npm run refresh-catalog             # shows what changed upstream since the last review
npm run refresh-catalog -- --write  # moves the catalog to the latest commits and versions
```

Read the listed changes before publishing a new catalog.

## License

[MIT](LICENSE). Each catalog item has its own license, shown by `bestskills list`.
