# SAC COMMUNITY

## Development

```powershell
npm install
npm run dev
```

The local development gateway serves SAC at `http://localhost:8080/` and Appthon under the same address at `http://localhost:8080/appthon/`.
Vite hot-reload WebSockets use this gateway port too, including when opening the site from another device on the LAN.

From the workspace root, run these commands to create the combined static `dist` folder:

```powershell
npm run install:all
npm run build
```

The output contains SAC at `dist/index.html` and Appthon at `dist/appthon/index.html`, plus prerendered static routes and assets. The Appthon pages that load live event settings need the shared PHP API available while building; set `PHP_API_ORIGIN` before `npm run build` if it is not at `http://127.0.0.1:8090`.

This is a static frontend export only. The PHP/MySQL API and Appthon server functions are not bundled, so login, registration, submissions, admin actions, and live data still require a separately hosted backend and host rules for `/api/*` and client-side route fallbacks. For full server-backed functionality, use `npm start` with the combined server after `npm run build:apps`.

The production frontend defaults to `https://api.saccommunity.com/v1`. Set `VITE_API_BASE_URL` at build time to override it. The API must allow the exact frontend origin with credentialed CORS; the deployed API currently allows `https://saccommunity.com`, not `https://www.saccommunity.com`. Set the backend `API_BASE_URL` to the same API base so uploaded-media links point to the API host.

### Continue with Google

Create a Google OAuth **Web application** client in Google Cloud Console. Add `https://saccommunity.com` and `http://localhost:8080` as authorized JavaScript origins. For phone testing, use a public HTTPS hostname or tunnel; Google does not accept private LAN IP addresses as authorized origins. Set the client ID as `VITE_GOOGLE_CLIENT_ID` when building the frontend and set the same value as `GOOGLE_CLIENT_ID` in the PHP API environment. The frontend client ID is public; do not put a client secret in the frontend. The backend verifies each Google ID token before signing in or creating a member account. Accounts with an existing, verified matching email are signed into that account.
