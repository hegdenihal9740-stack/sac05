# Shared SAC and Appthon PHP backend

This PHP 8.1+ and MySQL/MariaDB API stores accounts, SAC event listings and bookings, and Appthon registrations, uploads, submissions, judging, and content. Both applications use `/api/v1` on the same origin so PHP session cookies work without third-party cookies. SAC and Appthon use separate browser-session login cookies, so signing into one does not sign into the other.

## Local XAMPP setup

1. Start Apache and MySQL from the XAMPP control panel.
2. In phpMyAdmin, create a database named `sac_suite` with the `utf8mb4_unicode_ci` collation, select it, then import `schema.sql`. The schema seeds the app's built-in SAC events.
   The import includes both delivery and moderation-note columns. For an existing database, inspect its columns and run only missing scripts in `migrations/`, once each and in numeric order.
3. Copy `config.example.php` to `config.php` if you need to change the database, allowed origins, or private upload directory. Keep `config.php` out of source control. The default local settings expect MySQL at `127.0.0.1`, database `sac_suite`, and XAMPP's default `root` account with no password. For phone testing over the LAN, allow the computer's exact browser origin (the current development address is `http://192.168.1.12:8080`); update it in `config.php` or `ALLOWED_ORIGINS` if the LAN IP changes. If you override `ALLOWED_ORIGINS`, include `http://sac.localhost:8080` for the local gateway and `http://appthon.sac.localhost` when using Appthon's local XAMPP virtual host.
4. Start the sites from the SAC project with `npm run dev`. The gateway starts both frontends and PHP:
   - SAC: `http://localhost:8080/`
   - Appthon: `http://localhost:8080/appthon/`
   - SAC event moderation: `http://localhost:8080/appthon/admin/events`
   - API: `http://localhost:8080/api/v1/`
   - With the local gateway: SAC is also available at `http://sac.localhost:8080/` and Appthon at `http://sac.localhost:8080/appthon/`.
   - With the optional XAMPP Apache proxy vhost configured locally: `http://sac.localhost/`, `http://sac.localhost/appthon/`, and Appthon's `http://appthon.sac.localhost/`.
   - On Windows, the local gateway uses a Git for Windows CA bundle for PHP TLS verification when available. Otherwise, set `PHP_CURL_CAINFO` to a trusted CA bundle path before starting it; TLS certificate verification remains enabled.
5. To add the first Appthon administrator, open PowerShell in this directory and run:

   ```powershell
   $env:ADMIN_INITIAL_PASSWORD = Read-Host "New administrator password"
   php .\provision-admin.php admin@example.com "Site Administrator"
   Remove-Item Env:\ADMIN_INITIAL_PASSWORD
   ```

   Use a unique password with at least 12 characters. For an existing account, the script adds the admin role without changing its password.

## Deployment

- Deploy this directory under PHP 8.1+ with PDO MySQL, Fileinfo, GD, `mbstring`, and cURL enabled. Import `schema.sql`, create a least-privilege database account, and use environment variables or a private `config.php` for production settings.
- Set `PRIVATE_STORAGE_PATH` to a directory outside the web root and writable by PHP. Do not expose uploaded identity documents or project files as public static files.
- Set `ALLOWED_ORIGINS` to the exact browser origin(s). Configure the front-end host or web server to proxy `/api/` to this PHP API on the same origin. Do not rely on third-party session cookies between the two site domains.
- Use HTTPS in production. Set `SESSION_COOKIE_DOMAIN` only when both applications and the API share the same parent domain; keep the default empty for a same-origin reverse proxy.
- For the SAC COMMUNITY deployment with a separate API host, set `API_BASE_URL=https://api.saccommunity.com/v1` and `ALLOWED_ORIGINS=https://saccommunity.com`. The frontend defaults to this API base in production and can be overridden with `VITE_API_BASE_URL` when building. If Appthon server functions need to forward browser sessions, set `SESSION_COOKIE_DOMAIN=.saccommunity.com`; use this only when all subdomains sharing that cookie are trusted. `www.saccommunity.com` is not currently an allowed API origin.
- To enable SAC's **Continue with Google** button, set `GOOGLE_CLIENT_ID` on the PHP API to the same Web OAuth client ID used for the frontend's `VITE_GOOGLE_CLIENT_ID`. Add `https://saccommunity.com` and `http://localhost:8080` as authorized JavaScript origins in Google Cloud Console. Google does not allow private LAN IP addresses as authorized origins; use a public HTTPS hostname or tunnel for phone testing. No Google client secret is needed for this ID-token flow. The backend requires PHP cURL, OpenSSL, and a trusted CA bundle to verify Google's signed ID tokens.
- Do not deploy the example database credentials. Do not put database passwords or the initial admin password into source control.

## Operational notes

- Event bookings are requests with a pending status; this backend does not collect online payments.
- Appthon registration and project statuses are pending, approved, or rejected; migration `008` moves former shortlisted records to pending.
- SAC event submissions are published immediately and appear publicly after submission. Administrators can manage published listings from Appthon's **SAC events** panel.
- Event-page likes are stored once per signed-in account.
- For existing databases, apply migrations in `migrations/` once when their changes are absent. Migration `009` adds event-reference foreign keys for saved events, likes, and bookings while preserving built-in and submitted events. Review and correct any orphan event slugs reported by the migration before adding the constraints. Migration `010` creates the `api_rate_limits` table required by registration and login endpoints. The updated `schema.sql` is the canonical schema: importing it creates missing tables and adds the Appthon workflow fields while preserving existing rows. SAC administrators can verify organizers from the moderation panel; public event filters use this server-managed status.
- Registration confirmation and approval emails are placed in `appthon_email_queue`; queueing alone does not send them. Delivery supports server-side Resend or Gmail SMTP using `MAIL_PROVIDER`. For Resend, verify the sender domain and set `RESEND_API_KEY`; for Gmail, set `GMAIL_SMTP_USERNAME` and a Google App Password in `GMAIL_SMTP_APP_PASSWORD`, with `MAIL_FROM` matching the Gmail account. Set `MAIL_REPLY_TO` as needed, and keep `MAIL_ENABLED=false` until credentials and queued recipients are reviewed. Store credentials in a private `config.php` or server secret manager/environment variables; never put them in browser code or source control. Gmail delivery requires PHP cURL with SMTP support.
- Run `php .\deliver-emails.php --dry-run` to check the database queue; it does not contact Resend or send messages. Before enabling the worker, review queued recipients because existing queued messages will be sent. For Windows Task Scheduler, use the PHP CLI executable as the program (for example `C:\xampp\php\php.exe`), set arguments to `"<path-to-backend>\deliver-emails.php" --limit=20`, set **Start in** to this backend directory, and repeat the task every minute. The scheduled account must read the same private config and access the database. On Linux, schedule the equivalent `php /path/to/shared-php-backend/deliver-emails.php --limit=20` from cron. The worker uses a database advisory lock, records failed attempts, and marks abandoned `sending` messages failed after 30 minutes so they can be reviewed and retried.
- SAC saved events and follows, and organizer event drafts, migrate from this browser's localStorage after the visitor signs in. Migrated event submissions are saved as private drafts and must be submitted and approved again. Apply numbered migrations for existing databases; migration `005` creates the event likes table.
- Account/community profile records and existing Appthon records from external databases are not automatically imported. Before replacing a live database, export those records, review them, and plan an explicit import; users must set new PHP-backend passwords. Never import client-provided roles or password hashes.
- Configure production database credentials, allowed origins, HTTPS, private storage, Resend, cron, and the final site domains before deployment. Keep the example local configuration out of production.
