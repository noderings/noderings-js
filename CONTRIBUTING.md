# Contributing

Thanks for helping improve noderings-js.

1. Open an issue before large changes.
2. Do not edit `src/models.ts`, `src/services.ts` or `test/operations.ts` by hand. Change the
   generator in `scripts/generate.mjs` (or update `api/openapi.json`) and run `npm run generate`.
   CI fails when the generated code is stale.
3. `npm test`, `npm run lint`, `npm run typecheck` and `npm run build` must pass. The unit tests
   need no token; they include a run of the built SDK inside Vercel's Edge runtime VM.
4. For changes that affect requests, also run the live tests against your own organization:

   ```sh
   NODERINGS_TOKEN=... npm run test:live
   ```

   They create and delete throwaway resources. `NODERINGS_TEST_BILLED=1` (with
   `NODERINGS_TEST_PLAN_ID` and `NODERINGS_TEST_REGION_ID`) also creates a virtual machine,
   which is billed for the minutes it exists.
5. Use [Conventional Commits](https://www.conventionalcommits.org/) and sign off your commits
   (`git commit -s`) for the [Developer Certificate of Origin](https://developercertificate.org/).

Report security problems privately as described in [SECURITY.md](SECURITY.md).
