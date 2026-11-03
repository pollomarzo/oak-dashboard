# Design notes

Why the dashboard is built the way it is. What it does and how to deploy it are in `README.md`.

## Editor actions it tracks

Each row is something an oak journal's editors do, and how the page detects that it is waiting. Names in backticks are in the engine (`Open-Scholar-Nexus/oaktree-sapling`) unless they are API paths. Where `oak` can do the action from the terminal, the page prints the command beside the link; `{next}` is the patch after the highest version among the tags and the Zenodo versions, or `v1.0.0`.

| Action | Detected by | Links to | Command printed |
|---|---|---|---|
| Approve a first-time contributor's runs | `actions/runs?status=action_required` | the run (Approve) | |
| Review and merge an author PR | open PRs: checks, review decision, files on gated paths (CODEOWNERS) | the PR | |
| Reserve a DOI | no `project.doi` in `myst.yml` on `main`, no open `zenodo-doi` PR; shown as a state, since acceptance is the editor's call | `reserve-doi.yml` (Run workflow) | `oak release --repo {repo} {next}`, or `oak release reserve-doi` in a clone |
| Merge the DOI PR | open PR from `zenodo-doi` | the PR | `oak release --repo {repo} {next}` |
| Tag a version | DOI on `main`, no `v*` tag on the `main` commit; once a version is published, also "click New version on Zenodo first" | repo tags, and the Zenodo record | `oak release --repo {repo} {next}`, or `git tag` and `git push` |
| Approve the deposit run | `zenodo-publish` has a required reviewer (repos bootstrapped before the engine dropped it): `actions/runs?status=waiting` | the run (Review deployments) | |
| Deposit from the terminal | Deposit version run succeeded, no Zenodo version equal to the tag, and the tag's GitHub release holds no `publication-provenance.json` (`DEPOSITED_ASSET`) and the commit has no "Zenodo draft populated" comment: the Zenodo token is kept off GitHub | the run | `oak release --repo {repo} {tag}`; when the tag pins an oak older than `DEPOSIT_MIN_VERSION`, that tag cannot be deposited from the terminal, so `{next}` after an upgrade |
| Click Publish on the Zenodo draft | as above, but the release holds the file or the commit has the comment | the draft | `oak release status` in a clone, which needs the Zenodo token |
| Click New version on Zenodo before the next tag | PR labelled `editor-action-needed`, on papers pinning oak older than `v0.4.0-dev.2`, which added the label | the record and the PR | |
| Handle a failed deposit | issue labelled `zenodo-publish-failed`, failed Deposit version run | the issue, the run | `oak release --repo {repo} {tag}` once the cause is fixed, unless the tag pins an oak older than `DEPOSIT_MIN_VERSION` |
| Upgrade oak | `myst.yml` on `main` pins an oak older than `DEPOSIT_MIN_VERSION`, which `oak release` refuses | the upgrade PR if open, else `myst.yml` | `oak upgrade --repo {repo}` |
| Add the paper to the registry | published paper missing from `registry/papers.yml`, or its entry has no DOI | the registry file | |
| Merge an engine upgrade PR | open PR from `oak/upgrade-<tag>` (or `oak/upgrade`, the weekly bump of older oak) | the PR | |
| Unblock a bot PR with no checks | a `GITHUB_TOKEN` PR (DOI, upgrade) with no Journal checks result | the PR, with "close and reopen" | |
| Move off the sandbox DOI | `project.doi` starts `10.5072/` | badge only | |
| Fix the journal site build | latest `site.yml` run failed | the run | |
| Finish a new paper's setup | `project.id` is the placeholder | `myst.yml` | |
| Fix "published but unlinked" | `v*` tag present, no `project.doi` | `myst.yml` | |

Commands use `--repo` and so are printed only for a paper at the root of its repo, where `oak release` reads `myst.yml`. Workflow files are matched under their current names (`deposit-version.yml`, `reserve-doi.yml`) and the names older oak used (`publish.yml`, `prepare.yml`), so a paper that has not run `oak upgrade` still shows its runs.

Left out: environment secrets (reading them needs a token that can write), retired workflow files (the upgrade PR body lists them), and Zenodo drafts, which only the Zenodo token can read; the GitHub release file and the commit comment stand in for them.

## Which papers

The union of the journal's `registry/papers.yml` and the repos under the journal's owner whose `pins.yml` names the journal as `instance_repo`. It needs no bootstrap change and works for organisations and personal accounts. A bootstrap-set topic would be faster but needs a backfill, and anyone can set a topic. Code search has its own low rate limit, indexes slowly and reads only the default branch. An unregistered paper under another owner is not found; an `extra_repos` list could cover that later.

## Login

Everything the page reads is public, so a token only raises the rate limit (60 to 5000 calls per hour). An OAuth App with no scopes gets read access to public data only, the least GitHub offers. Its web flow needs the client secret, and `github.com/login/oauth/access_token` (like the device flow endpoint) sends no CORS headers, so one small function swaps the code for a token. That function never sees API traffic. Pasting a token was rejected because it is easy to over-grant; a GitHub App because it needs installing on each journal's owner, which only pays off if the dashboard ever writes or reads private repos.

The token lives in `sessionStorage`: it survives a reload and is gone with the tab. `localStorage` would keep a non-expiring token indefinitely. The page loads no third-party scripts. It never writes: a step the terminal can take is printed as an `oak` command for the editor to run.

## Where it lives

A separate repo hosted once, with the journal picked by `?journal=owner/repo`. One OAuth App and one function serve every journal, and fixes reach all of them at once. A page in the journal's website template would never get fixes, since those files are written once and `oak upgrade` never touches them. The engine repo releases tagged bundles for paper CI, which does not fit a continuously deployed page. The cost is that names (labels, branches, workflow files, the deposit file, the oldest oak `oak release` accepts) are copied from the engine into `public/oak.js` and must be kept in step by hand.
