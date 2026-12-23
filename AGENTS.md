# Agent instructions

noderings-js is the official JavaScript and TypeScript SDK for the NodeRings API
(npm package `noderings`), generated from `api/openapi.json` plus a hand-written core.

## Commands

Use Node.js 20 or later and run `npm ci` once. Biome is pinned to 2.6.9.

| Task | Command |
| --- | --- |
| Full check (Biome, type check, unit tests) | `npm run check` |
| Lint only (Biome: lint, format and import order) | `npm run lint` |
| Lint one file | `npx biome check src/client.ts` |
| Auto-fix lint and format | `npm run lint:fix` |
| Type check | `npm run typecheck` |
| One test file | `npx vitest run test/client.test.ts` |
| Enable the pre-push hook | `npm run hooks` |

Run `npm run check` before you finish; it must pass and changes no files. CI also runs
`npm run build`, `npx publint --strict`, coverage and the generated-code check below.

## Generated code

`src/models.ts`, `src/services.ts` and `test/operations.ts` are written by
`scripts/generate.mjs` from `api/openapi.json`. Never edit them by hand: change the
generator (or the spec), run `npm run generate` and commit the result. CI fails when
`npm run generate` changes anything. Biome does not lint these three files.

## Rules

- Never silence a check (nolint, eslint-disable, noqa, type: ignore, `as any`,
  rubocop:disable) to get green. Fix the cause. A suppression needs the specific rule
  name and a reason, for example
  `// biome-ignore lint/suspicious/noExplicitAny: the response shape is caller-defined`.
  `any` is an error, and unused suppressions fail the lint.
- Do not loosen `tsconfig.json` (`strict`, `noUncheckedIndexedAccess`) or `biome.json`.
- The SDK must run without Node.js APIs (Edge, Workers, Deno, Bun): no `node:` imports,
  `require` or `Buffer` in `src/`.
- Conventional Commits; see `CONTRIBUTING.md`.
