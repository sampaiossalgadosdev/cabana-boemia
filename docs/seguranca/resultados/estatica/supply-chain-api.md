# Supply Chain Risk Report — `api`

**Scanned:** `api`  
**Manifests read:** `package.json`  
**Scanned at:** 2026-12-14T14:33:05+00:00  
**Direct dependencies:** 16 (npm 16)

## Summary

- Advisory status was established for 15 of 16 dependencies; the rest could not be checked.
- Transitive dependencies were **not examined**: no lockfile resolves the transitive tree (package-lock.json, uv.lock, or a go 1.17+ go.mod).
- 5 of 16 dependencies carry at least one finding, 4 of which reach production.
- Weakest coverage: **Publisher concentration**, established for 5 of 16; the Coverage section lists every criterion.

## Production dependencies

15 dependencies are declared as runtime dependencies and ship in the built artifact. Advisory status is given for every one, clean or not.

| Dependency | Version | Advisories | Other findings |
|---|---|---|---|
| `@fontsource/montserrat` | 5.3.1 (latest, not the project's pin) | none known | — |
| `@fontsource/poppins` | 5.3.1 (latest, not the project's pin) | none known | — |
| `@prisma/client` | 7.10.1 (latest, not the project's pin) | none known | — |
| `@restaurante/shared` | unresolved | not established — OSV recorded no advisories, but this package was not confirmed to exist in its registry, and an empty answer cannot distinguish 'no advisories' from 'unknown package' | — |
| `bcryptjs` | 3.0.3 (latest, not the project's pin) | none known | Publisher concentration |
| `cors` | 2.8.6 (latest, not the project's pin) | none known | — |
| `express` | 5.3.0 (latest, not the project's pin) | none known | — |
| `express-rate-limit` | 8.7.6 (latest, not the project's pin) | none known | — |
| `google-auth-library` | 11.3.2 | none known | Publisher concentration |
| `helmet` | 9.0.0 (latest, not the project's pin) | none known | — |
| `jsonwebtoken` | 9.0.3 (latest, not the project's pin) | none known | Publisher concentration |
| `morgan` | 1.12.1 (latest, not the project's pin) | none known | — |
| `prisma` | 8.0.0-rc.43 (latest, not the project's pin) | none known | — |
| `socket.io` | 4.8.4 | none known | — |
| `zod` | 4.6.7 (latest, not the project's pin) | none known | — |

## Findings

### Reaches production

| Dependency | Version | Weekly downloads | Findings |
|---|---|---|---|
| `bcryptjs` | 3.0.3 (latest, not the project's pin) | 21,212,775/wk | single human publisher (dcode) of 1 listed |
| `google-auth-library` | 11.3.2 | 162,386,941/wk | single human publisher (google-wombot) of 1 listed |
| `jsonwebtoken` | 9.0.3 (latest, not the project's pin) | 90,904,291/wk | single human publisher (bsmith-auth0) of 1 listed |

## Upstream repository and CI hygiene — OpenSSF Scorecard

These criteria describe each dependency's own repository, not the audited
project. Remediation, where any exists, is upstream.

### Reaches production

| Dependency | Version | Weekly downloads | Findings |
|---|---|---|---|
| `socket.io` | 4.8.4 | 27,703,731/wk | Binary-Artifacts scores 9/10 (below 10) |

### Build-time only

Declared as development dependencies. A compromise here reaches build and CI hosts rather than users of the shipped artifact.

| Dependency | Version | Weekly downloads | Findings |
|---|---|---|---|
| `socket.io-client` | 4.8.4 | 24,122,688/wk | Binary-Artifacts scores 9/10 (below 10) |

## Transitive advisories

Not examined: no lockfile resolves the transitive tree (package-lock.json, uv.lock, or a go 1.17+ go.mod). Commit a lockfile to close this gap.

## Informational

Measured, not flagged.

- **CI token permissions**: median 10/10 across 10 scored dependencies; 3 score below 6. Not flagged — this measures whether CI workflows declare least-privilege tokens, which tracks project maturity rather than the likelihood of malicious code being published.
- **Changes reviewed by a second person**: median 4/10 across 10 scored dependencies; 6 score below 6. Not flagged — this measures the share of recent commits reviewed by a second person, which is low for most small single-maintainer projects and largely restates publisher concentration.
- **Publish provenance**: 10 of 15 publish with build provenance.
  Without: `bcryptjs`, `cors`, `google-auth-library`, `helmet`, `jsonwebtoken`
- **Security policy published**: 11 of 15 publish a security policy.
  Without: `@fontsource/montserrat`, `@fontsource/poppins`, `bcryptjs`, `express-rate-limit`
- **Download volume**: established for 15 of 16; median 27,068,656/week. Lowest: `@fontsource/montserrat` (1,939,524/wk), `@fontsource/poppins` (2,496,766/wk), `morgan` (20,082,091/wk).

## Coverage

What was and was not measured, per criterion.

| Criterion | Tier | Assessed | Flagged | Not assessable |
|---|---|---|---|---|
| Known advisories | A | 15/16 | 0 | 1 |
| Deprecated or yanked | A | 15/16 | 0 | 1 |
| Repository archived | A | 15/16 | 0 | 1 |
| Maintenance activity | A | 15/16 | 0 | 1 |
| Publisher concentration | B | 5/16 | 3 | 11 |
| Install-time script execution | B | 15/16 | 0 | 1 |
| Dangerous CI workflow | scorecard | 10/16 | 0 | 6 |
| CI token permissions | scorecard | 10/16 | 0 | 6 |
| Checked-in binaries | scorecard | 10/16 | 2 | 6 |
| Changes reviewed by a second person | scorecard | 10/16 | 0 | 6 |
| Publish provenance | info | 15/16 | 0 | 1 |
| Security policy published | info | 15/16 | 0 | 1 |
| Download volume | info | 15/16 | 0 | 1 |

## Not assessable

**Known advisories**

- 1 dependency — OSV recorded no advisories, but this package was not confirmed to exist in its registry, and an empty answer cannot distinguish 'no advisories' from 'unknown package': `@restaurante/shared`

**Repository archived**

- 1 dependency — no source repository could be resolved for this package: `@restaurante/shared`

**Checked-in binaries**

- 5 dependencies — OpenSSF Scorecard has no report for this repository: `@fontsource/montserrat`, `@fontsource/poppins`, `@prisma/client`, `express-rate-limit`, `prisma`
- 1 dependency — no source repository to score: `@restaurante/shared`

**Changes reviewed by a second person**

- 5 dependencies — OpenSSF Scorecard has no report for this repository: `@fontsource/montserrat`, `@fontsource/poppins`, `@prisma/client`, `express-rate-limit`, `prisma`
- 1 dependency — no source repository to score: `@restaurante/shared`

**Dangerous CI workflow**

- 5 dependencies — OpenSSF Scorecard has no report for this repository: `@fontsource/montserrat`, `@fontsource/poppins`, `@prisma/client`, `express-rate-limit`, `prisma`
- 1 dependency — no source repository to score: `@restaurante/shared`

**Deprecated or yanked**

- 1 dependency — not published in the npm registry: `@restaurante/shared`

**Download volume**

- 1 dependency — not published in the npm download API: `@restaurante/shared`

**Install-time script execution**

- 1 dependency — not published in the npm registry: `@restaurante/shared`

**Publish provenance**

- 1 dependency — not published in the npm registry: `@restaurante/shared`

**Publisher concentration**

- 10 dependencies — publishes from CI with provenance, so the effective publisher set is whoever can merge to the release branch — not externally observable: `@fontsource/montserrat`, `@fontsource/poppins`, `@prisma/client`, `express`, `express-rate-limit`, `morgan` and 4 more
- 1 dependency — not published in the npm registry: `@restaurante/shared`

**Security policy published**

- 1 dependency — no source repository could be resolved for this package: `@restaurante/shared`

**Maintenance activity**

- 1 dependency — no source repository could be resolved for this package: `@restaurante/shared`

**CI token permissions**

- 5 dependencies — OpenSSF Scorecard has no report for this repository: `@fontsource/montserrat`, `@fontsource/poppins`, `@prisma/client`, `express-rate-limit`, `prisma`
- 1 dependency — no source repository to score: `@restaurante/shared`

## Method and caveats

- cache directory ownership was not verified: os.getuid is POSIX-only, so a cache at C:\Users\sampa\AppData\Local\Temp\supply-chain-risk-auditor-cache owned by another user would not be detected on this platform. Keep the cache under your own user profile, or pass --cache with a private path.
- gh is not authenticated. GitHub allows 60 requests/hour unauthenticated against 5000 authenticated, so repository signals may be unassessable.
- 12 dependencies are specified as a version range with no lockfile, so their advisories were matched against the current latest release rather than against what this project installs — commit a lockfile for an exact answer: @fontsource/montserrat, @fontsource/poppins, @prisma/client, bcryptjs, cors, express, express-rate-limit, helmet ...
- 1 dependencies had no resolvable version, so their advisory results are historical for the package rather than version-matched: @restaurante/shared
- Repository-level criteria (archived, maintenance activity, security policy, and the Scorecard checks) describe the source repository rather than the package. 15 dependencies resolve to 13 distinct repositories, so one repository can appear as several findings. Shared: github.com/fontsource/font-files, github.com/socketio/socket.io
- Optional tooling detected: npm. Not installed, so not used: bundler-audit, cargo-audit, osv-scanner, pip-audit.
- Direct dependencies only. Advisories attach to the package that ships the affected code, so an umbrella package can look clean while its components are not — rails 5.0.0 reports 0 advisories where actionpack 5.0.0 reports 10. Transitive dependencies were not examined: no lockfile resolves the transitive tree (package-lock.json, uv.lock, or a go 1.17+ go.mod).
- HTTP sources: 61 fetched, 28 served from cache (oldest 0.0h old), 0 refetched as stale, 0 unavailable offline, 0 errors.
