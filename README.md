# CodeAtlas AI

CodeAtlas combines snippet reviews with a source-linked repository wiki. Paste a public GitHub URL or drop a ZIP under Repositories. ZIPs are private to your account. Only selected files are saved. Uploaded projects use local analysis and search, even when AI sharing is enabled.

[Release notes](FINAL_PROJECT_REPORT.md) · [Deployment](DEPLOYMENT.md) · [Verification](TESTING.md) · [Acknowledgements](THIRD_PARTY_NOTICES.md)

## Reading a repository

Begin with Overview and Reading Guide. Getting Started lists commands found in manifests or documentation. Core Components groups files by inferred responsibility. Architecture maps imports. Data Flow follows a possible path from input to output. Workflows shows decision branches. Use the chat panel to ask questions while reading. An omitted page means the parser found insufficient evidence.

[Architecture](docs/examples/architecture.png) · [Data flow](docs/examples/data-flow.png) · [Workflow](docs/examples/workflow.png)

For production use Node 24, install both lockfiles with npm ci in their respective folders, build with npm --prefix frontend run build and run npm --prefix backend start. Express serves the compiled site. Configure HTTPS and the replica set as described in DEPLOYMENT.md.

## Earlier project notes

[Stabilization report](FINAL_STABILIZATION_REPORT.md) · [Manual checks](FINAL_MANUAL_TESTING.md) · [Release gates](PRODUCTION_READINESS.md)

## Repository search

Ask CodeAtlas ranks source excerpts locally with BM25. For partial imports, a weak match may trigger one manifest lookup for topics such as authentication or routing. If it fails, available indexed evidence remains searchable. Include an exact repository-relative path such as `src/server.ts` to check a known file skipped for budget limits. A temporary lookup does not change the indexed count or architecture graph. Unsupported questions can still return incidental matches.

New imports prioritize implementation files under pressure with a mixed order for small libraries, weighted workspace ordering and bounded direct import promotion. Use `REPO_ON_DEMAND=false` to disable supplemental reads. Lower `REPO_DEMAND_FILES` (1–3 per snapshot) and `REPO_DEMAND_BYTES` (1–65536 per file) to reduce the five-minute cache budget. See the [retrieval report](CODEATLAS_RETRIEVAL_OPTIMIZATION_REPORT.md) for measured coverage regressions and limits. Earlier results below describe their respective checkpoints.

A review and repository reading workspace for developers who need to understand unfamiliar code. Start with a pasted snippet or a public GitHub URL. Follow imports, inspect request handlers, ask a question and open the original lines behind an answer.

## What you can do

- Save a snippet as a draft or request a review. Reopen results, inspect issues by severity and jump to source lines.
- Import a public GitHub repository. Overview uses the project’s own documentation, manifests and source to explain its purpose, features, technologies, reading order and available setup commands. Files includes search, symbols, references and explanations. Review untrusted commands before copying them.
- Select a group in Simple Architecture to see its files and imports. Technical Dependencies includes search, impact and circular groups. Workflows opens a partial source trace with clickable line references when a supported route, function or startup sequence is found.
- The guide and diagrams use a four-snapshot memory cache scoped to the owner and repository. AI explanations are optional. Refresh public repositories to index the latest default branch. Static roles are estimates and partial imports may miss dependencies. Tracing focuses on JavaScript and TypeScript, including React startup. Other languages have more limited evidence.
- Ask CodeAtlas combines lexical retrieval, selected context and persistent conversations. Source matches remain available during AI outages.
- Code Health shows deterministic maintenance observations. Request a focused AI review of one to five complete files. Reports links to saved analyses and current health, with Markdown and print exports.

### Controlled browser examples

![Light home](docs/examples/home1440.png)

[Repository health and controlled multi-file review](docs/examples/health1440.png) · [Mobile architecture](docs/examples/day3-architecture390.png) · [Dark theme](docs/examples/dark390.png) · [Controlled outage](docs/examples/search390.png)

These curated Edge captures use synthetic accounts and source. The browser suite writes its full output to the ignored screenshots directory. All displayed AI responses in these examples use controlled fixtures.

## Setup

Use a recent Node.js release compatible with Vite and the installed Gemini client. Development was checked with Node 24 on Windows. From the project root run

```powershell
npm.cmd ci --prefix backend
npm.cmd ci --prefix frontend
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
```

Set a random JWT_SECRET in backend/.env. Set FRONTEND_URL to the Vite origin (normally http://localhost:5173), PORT to 5000 and NODE_ENV to development. Choose a MongoDB replica set URI in MONGODB_URI or use USE_MEMORY_DB=true for a disposable local database. Memory mode ignores the URI and loses data at shutdown. The first run may need a MongoDB binary download. Optionally set VITE_API_URL in frontend/.env to the backend origin. Keep credentials out of Vite variables.

Run `npm.cmd --prefix backend run dev` and `npm.cmd --prefix frontend run dev` in separate terminals. Open the Vite address, register and sign in. Static analysis needs no AI key. GitHub imports need network access. See [AI provider setup](AI_PROVIDER_SETUP.md) before enabling real generation.

## Design

React, React Router, Tailwind and CSS render the browser workspace. Express accepts JSON REST requests. JWT middleware establishes identity. Mongoose stores owner-scoped documents in MongoDB. Background workers share the API process. No separate queue service is needed.

| Documents | Purpose |
| --- | --- |
| User, Review, AnalysisJob | Password hashes, saved snippets and results, durable recovery |
| Repository, RepositoryFile, RepositoryJob | Owner, commit, snapshot, indexed text, skip reasons and leased import |
| Explanation, Conversation, Report | Validated explanations, revision-bound turns, multi-file results and processing state |

The GitHub client accepts public github.com repository URLs, resolves the default branch through the GitHub API and reads one pinned codeload archive. Supplemental reads check Git blob hashes. It skips sensitive, binary, generated, unsupported and oversized entries. Defaults include 10 repositories per owner, 200 files, 128 KiB per file and 2 MiB per import. See backend/.env.example for REPO_* settings and optional GITHUB_TOKEN. Imports never execute or install downloaded code. A successful transaction publishes a new snapshot.

Babel parses JS and TS syntax into trees. Directed edges connect importers to targets. Impact follows incoming edges for at most five hops and 50 files. Health detects mutually reachable files, unresolved relative imports, frequently imported files and size bands. Results describe indexed evidence. Missing files, aliases and unsupported language features limit completeness.

BM25 scores matching chunks using word rarity, frequency and chunk length. Paths, symbols, explicit context and direct neighbors refine ranking. Retrieval-augmented generation (RAG) supplies selected excerpts and up to two recent questions. The server maps evidence IDs back to the indexed paths and ranges. See [retrieval design](CODEATLAS_DAY_3_REPORT.md) for budgets and formulas. Single-file pasted reviews use their original line-based result format.

The shared AI gateway tries the configured Gemini models. A configured Groq backup requires a per-request opt-in. Every provider must pass the task validator. Recovery uses persisted jobs. Static tools and health work independently.

## API overview

Prefix all routes with /api. Use Authorization with a Bearer JWT except for health, register and login. The browser sets X-Allow-Groq only after a user opts in. Supply the current snapshot when requesting snapshot-bound work.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | /health | Process health |
| POST | /auth/register, /auth/login | Account and session |
| GET, POST | /reviews | Paginated history or save a draft |
| GET, DELETE | /reviews/:id | Open or remove a submission |
| GET | /reviews/stats, /reviews/:id/analysis-status | Home statistics and job status |
| POST | /reviews/:id/analyze | Analyze existing submission |
| GET, POST | /repositories | List or import by url |
| GET, DELETE | /repositories/:id | Open or delete owned repository |
| POST | /repositories/:id/refresh | Queue a fresh snapshot |

Under /repositories/:id use the following suffixes.

| Method | Suffix | Purpose |
| --- | --- | --- |
| GET | /status, /tree, /files/:fileId | Import progress, paths and indexed content |
| GET | /intelligence, /dependencies | Overview, graph, health and impact by path and snapshot |
| GET, POST | /explanation | Read or request by kind, target and snapshot |
| POST | /search | Search by question, snapshot and optional context |
| GET, POST | /conversations | List or start a snapshot-bound chat |
| GET, DELETE | /conversations/:conversationId | Read messages or delete |
| POST | /conversations/:conversationId/messages | Submit question with requestId or retry |
| GET, POST | /reports | List saved results or submit paths, focus and snapshot |
| DELETE | /reports/:reportId | Remove an owned multi-file report |

## Verification and limits

Run `npm.cmd --prefix backend test`, `npm.cmd --prefix backend run test:browser`, `npm.cmd --prefix frontend run lint` and `npm.cmd --prefix frontend run build`. [Testing notes](TESTING.md) include separate mobile, deployment and network checks.

Across 19 supported questions on three pinned public repository subsets the expected file ranked in the top three 15 times (78.9%) and top five 18 times (94.7%). MRR was 0.668. Only one of three unsupported questions produced no matches. Search relevance and factual accuracy need human review.

Passwords are hashed using bcryptjs. Browser sessions use HTTP-only cookies. Use the same hostname for both local services. Reloading checks the signed session and current account. Code, questions and reports are stored in MongoDB. Avoid sensitive data. Filtering cannot guarantee removal of every credential. Verify exports before sharing. No test proves security, correctness or production readiness.

[Deployment](DEPLOYMENT.md) covers hosted configuration, static routing and sleeping workers. [Final report](CODEATLAS_FINAL_REPORT.md) and [interview preparation](INTERVIEW_PREPARATION.md) cover remaining gaps and future work, including stronger session isolation, more varied retrieval benchmarks and monitoring provider quality.
