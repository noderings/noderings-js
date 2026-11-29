# Releasing noderings-js

How a release gets from this repository to [npm](https://www.npmjs.com/package/noderings). Part 1
is done once; part 2 is every release.

Publishing uses **npm trusted publishing**: the `release` workflow proves to npm that it runs in
this repository, npm accepts the upload without a stored token, and every version gets a signed
**provenance** statement linking it to the exact commit and workflow run.

One catch: npm sets up trusted publishing on a package's settings page, so the package has to
exist first. The very first release therefore uses a short-lived token (Part 1, step 5), and
every later one uses trusted publishing (step 6).

## Part 1: one-time setup

Do these in order. Steps 1–4 need an owner of the `noderings` GitHub organization; steps 5–6
need an npm account that is an owner of the `noderings` npm organization.

### 1. Make the repository public

**npm rejects provenance from private repositories**, so the release fails while this repository
is private. The npm page also links to the repository and its README.

GitHub → `noderings/noderings-js` → **Settings → General → Danger Zone → Change visibility → Make
public**.

Before you do: the repository holds no secrets (tokens are only read from the environment), and
`api/openapi.json` is the same public file served at `https://api.noderings.com/v1/openapi.json`.

### 2. Create the `noderings` environment

The release job runs in this environment, so it is where the approval gate goes. The name
must match the Environment field on the npm trusted publisher (`noderings`).

**Settings → Environments → New environment** → name `noderings` → **Configure environment**:

- **Required reviewers:** add yourself. Each release then waits for your click in the Actions tab
  before anything is published.
- **Deployment branches and tags:** choose **Selected branches and tags** → **Add deployment
  branch or tag rule** → type **Tag**, pattern `v*`.

### 3. Protect `main` and the release tags (recommended)

- **Settings → Rules → Rulesets → New branch ruleset**: target `main`; turn on **Require a pull
  request before merging** and **Require status checks to pass** (pick the `Test`, `Lint, types
  and package`, `Generated code is up to date` and `Deno, Bun and Cloudflare Workers` checks);
  turn on **Block force pushes**. Add the admin role to the bypass list if you push small fixes
  directly.
- **New tag ruleset**: target `v*`; turn on **Restrict creations**, **Restrict updates** and
  **Restrict deletions**, with the admin role in the bypass list.

### 4. Secrets for the nightly live tests (optional, recommended)

The `live` workflow runs the tests against the production API every night, in Node.js, in
Vercel's Edge runtime and in a Cloudflare Worker, and skips itself without a token. **Settings →
Secrets and variables → Actions**:

| Kind | Name | Value |
|---|---|---|
| Secret | `NODERINGS_TOKEN` | A service account token, ideally a dedicated account. It needs: SSH keys, DNS zones and records, firewall rulesets, cloud-init user data (create, read, delete); read on the organization, marketplace and metadata; and, for the billed run, virtual machines and snapshots. |
| Variable | `NODERINGS_TEST_ZONE_ID` | A DNS zone the tests may add and remove `sdk-*` records in (optional) |
| Variable | `NODERINGS_TEST_PLAN_ID` | For the billed VM test: a usage-billed (hourly) plan, for example `81dea236-1453-484c-aaf2-564a30aa353b` (SC-GC-1C-1G-20, Ashburn) |
| Variable | `NODERINGS_TEST_REGION_ID` | That plan's region, `506ab941-39ff-4dea-9869-b853284b39a5` (Ashburn) |

The nightly run never creates a virtual machine. To run the billed test, start **Actions → live
→ Run workflow** and tick **billed**.

### 5. First release only: a short-lived npm token

The package name `noderings` is free on npm (checked 2026-11-28). The first publish creates it.

1. Sign in at <https://www.npmjs.com> with an account that has two-factor authentication on.
2. Avatar → **Access Tokens → Generate New Token → Granular Access Token**:
   - **Token name:** `noderings-js first release`
   - **Expiration:** the shortest offered (for example 1 day)
   - **Packages and scopes:** **Read and write**, **All packages** (the package does not exist
     yet, so it cannot be selected by name)
   - **Organizations:** no access
   - If npm offers **Bypass two-factor authentication**, tick it: CI cannot answer a 2FA prompt.
3. **Generate token** and copy it (npm shows it once).
4. GitHub → **Settings → Secrets and variables → Actions → New repository secret**: name
   `NPM_TOKEN`, the token as value.
5. Release 0.1.0 as in Part 2 (skip its step 1: the version and changelog are already set).

That first publish can use a token. Later releases use OIDC trusted publishing only: the
workflow does not read `NPM_TOKEN`, and provenance still comes from the GitHub OIDC identity.

**Alternative without a token:** an npm org owner publishes 0.1.0 by hand from a clean checkout
of the tag (`git checkout v0.1.0 && npm ci && npm run build && npm publish --access public`).
That version then has no provenance; later ones do.

### 6. Right after the first release: switch to trusted publishing

1. On <https://www.npmjs.com/package/noderings> → **Settings**.
2. **Trusted Publisher → GitHub Actions**, fill in exactly:

   | Field | Value |
   |---|---|
   | Organization or user | `noderings` |
   | Repository | `noderings-js` |
   | Workflow filename | `release.yml` |
   | Environment name | `noderings` |

3. **Publishing access:** choose **Require two-factor authentication and disallow tokens**. From
   now on only this workflow, or a person with 2FA, can publish.
4. Delete the `NPM_TOKEN` secret on GitHub, and revoke the token on npm (**Access Tokens →
   Delete**).
5. Give the NodeRings npm organization access, so the package never depends on one account:
   **Settings → Collaborators/Maintainers**, or `npm owner add <npm-user> noderings` for each
   maintainer.

### Check the setup

- **Settings → Environments** lists `noderings` with your name as reviewer.
- After step 6: the package's **Settings** shows the trusted publisher, and the repository has no
  `NPM_TOKEN` secret.
- **Actions → ci** is green on `main`.

## Part 2: every release

### 1. Prepare the release in a pull request

1. Pick the version. While it is 0.x: a new minor (`0.2.0`) for new features or for renamed or
   removed fields; a patch (`0.1.1`) for fixes only.
2. Set it in two places, which must match:
   - `package.json`: `"version": "0.2.0"` (run `npm install` so `package-lock.json` follows)
   - `src/core.ts`: `export const VERSION = "0.2.0";` (sent in the User-Agent)
3. In `CHANGELOG.md`, move the **Unreleased** entries under `## [0.2.0] - YYYY-MM-DD` and update
   the compare links. Call out anything that breaks existing code.
4. Open the pull request, wait for CI, merge.

### 2. Tag

```sh
git checkout main && git pull
git tag -a v0.2.0 -m v0.2.0
git push origin v0.2.0
```

The tag must be `v` plus exactly the version in `package.json`; the workflow checks it.

### 3. Approve and watch

**Actions → release → Review deployments → noderings → Approve and deploy.** The job then runs the
tests, checks the tag, builds, publishes with provenance and creates the GitHub release.

### 4. Check it

```sh
mkdir /tmp/nr-js && cd /tmp/nr-js && npm init -y >/dev/null && npm install noderings@0.2.0
node -e "import('noderings').then(m => console.log(m.VERSION))"
node -e "console.log(require('noderings').VERSION)"
npm audit signatures   # checks the registry signature and provenance
```

On <https://www.npmjs.com/package/noderings>, the version shows a **Provenance** badge linking
to the commit and workflow run.

## If something goes wrong

| Problem | Fix |
|---|---|
| `E422 ... provenance ... private repository` | The repository is still private (Part 1, step 1). |
| `E404 Not Found - PUT https://registry.npmjs.org/noderings` or `ENEEDAUTH` | No way to authenticate: before the first release, the `NPM_TOKEN` secret is missing or expired; after it, the trusted publisher's fields do not match (they are case-sensitive; the workflow is the file name `release.yml`, the environment `noderings`). |
| `E403 ... two-factor authentication` | The token cannot bypass 2FA. Create it again with the bypass option, or publish the first version by hand. |
| `E403 You cannot publish over the previously published versions` | npm never accepts the same version twice. Release the next patch. |
| "The tag matches the package version" fails | Delete the tag (`git push --delete origin v0.2.0`, `git tag -d v0.2.0`), fix the version in a pull request, tag again. |
| The job waits forever | It is waiting for approval: **Review deployments** on the run page. |
| A bad release is out | `npm deprecate noderings@0.2.0 "use 0.2.1: <reason>"`, then release a fixed patch. Unpublishing is only allowed within 72 hours and blocks the version number for good; prefer deprecating. |

## How it fits together

| File | Role |
|---|---|
| `.github/workflows/release.yml` | Runs on `v*` tags: tests, build, `npm publish --provenance`, GitHub release |
| `.github/workflows/ci.yml` | Tests on Node.js 20/22/24, lint, types, `publint`, ESM/CJS load check, Deno, Bun and Workers, generated-code check |
| `.github/workflows/live.yml` | Nightly tests against the production API (Node.js, Edge runtime, Cloudflare Worker) |
| `.github/workflows/spec-update.yml` | Weekly: regenerates from the published API description and opens a pull request |
| `package.json`, `src/core.ts` | The version (both must match the tag) |
| `CHANGELOG.md` | What changed in each release |
