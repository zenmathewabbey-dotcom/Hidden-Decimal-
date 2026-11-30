# Deploy Hidden Decimal to Fly.io

This deploys the valuation dashboard and its API as one Fly app. The dashboard
and API share one origin, so the browser can call `/api/*` without Replit's
preview proxy.

## Before you deploy

- Install `flyctl` and sign in with `fly auth login`.
- In `fly.toml`, replace `hidden-decimal-change-me` with a globally unique Fly
  app name. The default region is Chicago (`ord`); change `primary_region` if
  you want another region.
- Provide a real contact identity for SEC requests as a Fly secret. Do not put
  it in source code or in a `VITE_*` variable:

  ```sh
  fly secrets set SEC_USER_AGENT="Your App Name your-real-email@example.com"
  ```

  SEC requests fail if this setting is missing. Use a contact address you
  control and follow the SEC's fair-access guidance.
- `FMP_API_KEY` is optional. Without it, the app continues using its available
  Yahoo Finance and SEC sources; configured FMP access adds estimate and price
  fallback data.

  ```sh
  fly secrets set FMP_API_KEY="your-key"
  ```

## Deploy

From the repository root, after setting the app name in `fly.toml`:

```sh
fly apps create YOUR_UNIQUE_APP_NAME
fly secrets set SEC_USER_AGENT="Your App Name your-real-email@example.com"
# Optional:
# fly secrets set FMP_API_KEY="your-key"
fly deploy
```

Open the app:

```sh
fly open
```

Check status and logs:

```sh
fly status
fly logs
```

The Fly health check calls `/api/healthz`. The Docker build runs the workspace
typecheck, builds the Vite dashboard, and bundles the API server. The runtime
image contains the built dashboard and server only.

## Data and operating notes

- Tracked stocks and saved research are stored in each browser's local storage;
  this deployment does not sync them between browsers or devices.
- The API's SEC response cache is in memory and is rebuilt after a machine
  restart. No database or Fly volume is required for the current app.
- The Fly config keeps one small machine running for availability. Fly may
  charge for machine time, bandwidth, and any optional API provider usage;
  review current Fly pricing before deploying.
- To change machine size, edit the `[[vm]]` section in `fly.toml`.
