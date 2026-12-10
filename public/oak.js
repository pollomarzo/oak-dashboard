// Names copied from the oak engine (Open-Scholar-Nexus/oaktree-sapling). Keep in step with:
// LABEL_ZENODO_FAILED in src/preview.ts, DOI_BRANCH, PAPER_VERSION_TAG, ENGINE_VERSION,
// ENGINE_ID_SENTINEL, parseLocation and Pins in src/schema.ts, UPGRADE_BRANCH_PREFIX in
// src/upgrade.ts, RELEASE_MIN_VERSION in src/pinned.ts, DEPOSITED_ASSET in src/release.ts,
// releaseCommitComment in src/messages.ts, doiPrStatus in src/gh.ts, and
// templates/*/.github/workflows.

export const LABEL_ZENODO_FAILED = 'zenodo-publish-failed';
export const DOI_BRANCH = 'zenodo-doi';
export const UPGRADE_BRANCH_PREFIX = 'oak/upgrade-';
// `oak/upgrade` is the weekly bump of older oak.
export const isUpgradeBranch = (ref) => ref === 'oak/upgrade' || ref.startsWith(UPGRADE_BRANCH_PREFIX);
export const ENGINE_ID_SENTINEL = 'CHANGE-ME-template-placeholder';

export const PINS_PATH = '.github/actions/engine/pins.yml';
export const REGISTRY_PATH = 'registry/papers.yml';
export const JOURNAL_CONFIG_PATH = 'journal.yml';

// A registry `location`: `owner/name` is a paper repo, `./x` or `../x` a folder in the journal repo.
const GITHUB_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
export function parseLocation(value) {
  if (typeof value !== 'string') return null;
  if (/^\.\.?\//.test(value)) return { path: value };
  if (GITHUB_REPO.test(value)) return { repo: value };
  return null;
}

// Paper workflow files, current name first, then older oak's.
export const WORKFLOW = {
  deposit: ['deposit-version.yml', 'publish.yml'],
  reserveDoi: ['reserve-doi.yml', 'prepare.yml'],
  postChecks: 'post-checks.yml',
  site: 'site.yml',
};

// The tag's GitHub release holds this file once the version is deposited.
export const DEPOSITED_ASSET = 'publication-provenance.json';
// The deposit's comment on the tagged commit.
export const DRAFT_COMMENT = /Zenodo draft populated: (\S+)/;

export const PAPER_VERSION_TAG = /^v[0-9]+\.[0-9]+\.[0-9]+$/;
export const ENGINE_VERSION = /^v([0-9]+)\.([0-9]+)\.([0-9]+)(?:-dev\.([0-9]+))?$/;
// The oldest oak `oak release` runs its steps with.
export const RELEASE_MIN_VERSION = 'v0.4.0-dev.6';

// Used when a paper repo has no readable CODEOWNERS (templates/paper/CODEOWNERS).
export const GATED_PATHS_DEFAULT = ['/.github/', '/CODEOWNERS', '/paper-environment.yml', '/node_modules/', '/.engine/'];

export const ZENODO_HOSTS = [
  ['10.5281/zenodo.', 'https://zenodo.org'],
  ['10.5072/zenodo.', 'https://sandbox.zenodo.org'],
];
export const SANDBOX_DOI_PREFIX = '10.5072/';

// The status the protect-main ruleset requires (src/bootstrap.ts): a check run and a commit status
// from src/checks.ts, or only a commit status on a DOI PR.
export const REQUIRED_CHECK = 'Journal checks';

// As compareEngineVersions in src/schema.ts: negative when a is older, null when either is no version.
export function compareEngineVersions(a, b) {
  const key = (v) => {
    const m = ENGINE_VERSION.exec(v);
    if (!m) return null;
    const [x, y, z] = m.slice(1, 4).map(Number);
    return m[4] === undefined ? [x, y, z, 1, 0] : [x, y, z, 0, Number(m[4])];
  };
  const ka = key(a);
  const kb = key(b);
  if (!ka || !kb) return null;
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  return 0;
}
