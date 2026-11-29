# Changelog

All notable changes are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.1] - 2026-11-29

### Changed

- Switch release to npm trusted publishing (OIDC).

## [0.1.0]

### Added

- A typed client for the whole public NodeRings API: 485 operations in 69 services, generated from
  the API description. Zero dependencies; runs anywhere with `fetch` (Node.js 20+, Vercel
  serverless and edge functions, Cloudflare Workers, Deno, Bun). ESM and CommonJS builds.
- Retries for rate limits and, where safe, for gateway and availability errors; error classes by
  HTTP status; automatic idempotency keys on creates; `...All` async iterators for every paged
  list; wait helpers for virtual machines; timeouts and `AbortSignal` support; `client.request`
  for raw calls.

[Unreleased]: https://github.com/noderings/noderings-js/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/noderings/noderings-js/releases/tag/v0.1.1
[0.1.0]: https://github.com/noderings/noderings-js/releases/tag/v0.1.0
