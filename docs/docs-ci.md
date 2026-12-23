# Documentation Checks in CI

The **Docs Check** workflow (`.github/workflows/docs-check.yml`) runs `scripts/docs/check-docs.js` to keep documentation honest: links must resolve and documented commands must exist. It never executes anything copied from a document.

## What is checked

| Check | Rule | Blocking? |
|---|---|---|
| Internal links | Every relative Markdown link (`[text](path)`, `![alt](path)`, reference definitions, autolinks to files) points to an existing file or directory | Yes, for Markdown files changed in a PR |
| Anchors | `path.md#heading` and `#heading` must match a heading in the target file (GitHub slug rules, duplicate headings get `-1`, `-2`, ...), or an explicit `<a name>` / `id` | Yes, same scope |
| Documented commands | In fenced shell blocks (` ```bash `, `sh`, `shell`, `console`, `zsh`, or no language): `make <target>` must exist in a Makefile; `npm run <script>` must exist in a `package.json`; `node`/`bash`/`sh`/`python` script paths and `./script` must exist (after following `cd` lines in the same block) | Yes, same scope |
| External links | `http(s)` links are requested (HEAD, falling back to GET). **Only HTTP 404/410 are errors.** Timeouts, network errors, 429, 5xx and other 4xx are warnings | No (`continue-on-error`) |

Ignored on purpose: links inside code spans or fenced blocks, anything containing a placeholder (`<`, `>`, `{`, `}`, `$`), `mailto:`/`tel:` links, `localhost` and `example.*` hosts, and the directories `node_modules`, `.git`, `coverage`, `target`, `dist`, `build`.

The command check is **static**: it reads Makefiles and `package.json` files and tests that files exist. It does not run `make`, `npm`, `soroban` or any other documented command, so a document can never trigger a deploy, a secret read or a network call. Only the first command on a line is inspected (pipes and `&&` chains are not parsed).

## When it runs

| Trigger | What is checked |
|---|---|
| Pull request touching `*.md`, `scripts/docs/**` or the workflow | The Markdown files changed in the PR (internal links, anchors, commands), **blocking**; plus the bounded external check (non-blocking) |
| Push to `main` | Every Markdown file, reported as warnings (`--warn-only`) until the existing backlog is fixed |
| Weekly (Monday 03:00 UTC) and manual dispatch | Every Markdown file for internal findings (warnings) and the external check |

Once the full-repository scan is clean, remove `--warn-only` from the *Check all Markdown files* step to make it blocking everywhere.

### Keeping external checks non-flaky

- At most **40** unique URLs per run (`--max-external`), duplicates removed.
- **10 s** timeout per request, **4** requests at a time, **one** retry after 1 s for network errors, 429 and 5xx.
- Only a definite 404/410 is an error; everything else is a warning.
- The job has a 10-minute limit and is allowed to fail without failing the workflow run.

## Run it locally

```bash
node scripts/docs/check-docs.js
```

Check just the files you edited (one path per line in the list file):

```bash
git diff --name-only -- '*.md' > /tmp/changed-docs.txt
node scripts/docs/check-docs.js --files /tmp/changed-docs.txt
```

Include the bounded external check:

```bash
node scripts/docs/check-docs.js --external --max-external 40
```

Report findings without failing the exit code:

```bash
node scripts/docs/check-docs.js --warn-only
```

Requires Node.js 18 or newer (global `fetch`, Unicode property escapes).

## Writing docs that pass

1. Use relative links (`../contracts/MIGRATION.md`) and make sure headings you link to exist.
2. Put commands in fenced blocks with a language, and use `<PLACEHOLDER>` for values the reader must fill in.
3. When you document `make` targets or `npm` scripts, add them first. The command is verified against the repository.
4. Do not document commands that need to be pasted from chat or a ticket; link to the script instead.
5. If an external URL is likely to disappear, link to an archive or the project's stable landing page.
