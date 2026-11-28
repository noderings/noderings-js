# NodeRings on Vercel

`app/api/servers/route.ts` is a Next.js route handler that lists and orders NodeRings servers. Copy
it into a Next.js app, then:

```sh
npm install noderings
vercel env add NODERINGS_TOKEN   # a service account token
vercel deploy
```

`GET /api/servers` returns your servers. It runs on Vercel's Edge runtime (`export const runtime =
"edge"`); without that line it runs as a Node.js serverless function. The SDK works the same in both.

Keep the token on the server: never use it in client components, where the browser would see it.
Protect `POST /api/servers` (for example with your app's sign-in) before deploying, since it orders
billed servers.
