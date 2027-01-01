# Run an app on your own machine

<!-- asked as: own server, self-host, run it myself, my own hosting -->

A Smithable app is an ordinary TypeScript project with a Dockerfile, and it depends on nothing from Smithable, so you can run it anywhere Docker runs. This page puts an app into a container, says what it needs, where its data lives, how to back it up and bring it back, and how to update it. Every command was run for real; the output is what it printed (a CRM made with `smithable new my-crm --starter crm`). `smithable deploy` deploys to Docker on this machine unless `--target` says otherwise, and names the image, its container and its volume after the app (`name` in its `package.json`, here `acme-crm`).

## Deploy to Docker

From the project:

```console
$ smithable deploy --port 8410
Release checks first:
Building the image acme-crm…
Security check (release):
  ✓ Type check (pnpm typecheck)
  ✓ Tests (pnpm test)
  ✓ Dependencies (OSV-Scanner (image v2.6.0))
  ✓ Dependencies, at their source (the packages' advisory lists)
      Accepted, since it is in Better Auth's organization plugin, which a generated app does not use: better-auth@1.7.7: GHSA-fmh4-wcc4-5jm3 (high) better-auth: Organization invitations can be accepted by an unverified account
  ✓ Secrets (Gitleaks (image v8.30.1))
  ✓ Code (Semgrep (image 1.178.0))
      Smithable's own rules look for text put on a page as HTML, text run as code, … other faults, and these written another way, are not seen.
  ✓ Smoke tests (pnpm test:smoke)
  ✓ Container image (Trivy (image 0.74.0))
  ✓ Running app (OWASP ZAP (image 2.16.1))

All checks passed. Each looks only for what it knows, so this is no proof that the app has no faults.
Deploying acme-crm to Docker on this machine…
Deployed: http://localhost:8410 (data in the Docker volume acme-crm-data).
```

It took three minutes, most of it the security scans. A failed check stops the deploy; findings are never suppressed. "Dependencies, at their source" reads each package's own advisory list on GitHub, where a vulnerability is published days before the scanners' databases list it. An "Accepted" line is an advisory that names an installed version and does not reach a generated app, with the reason; it is shown every time. The lists are kept a day on your machine, so repeated checks ask GitHub nothing; without a network, or past GitHub's sixty reads an hour from your address (set `GITHUB_TOKEN` to any token to lift that, or wait for the time the message names), the check fails rather than passing unchecked. The default port is 3000. `--target ssh://user@host` deploys to Docker on another machine over SSH, and `--url https://crm.example.com` gives the app its public address.

A deploy that replaces a running version keeps the data volume. If the new version does not start or does not answer `/health`, the previous one runs again; and when the new version had a migration to apply, it first kept a copy of the database as it was (`db/before-migration.db`, beside the database file itself where `app.db` is a link), which the deploy puts back before the previous version starts, so old code never runs on a changed schema. The copy from the migration before that is kept for 30 days as `db/before-migration-older.db`, in case a fault is noticed late; the app removes it by itself. A host of your own must do the same only with a copy that start wrote, so note which files are there before it (`before-migration.db` and any with a number after it, each by its time and a hash of its content together: a clock can be set back, a start that was cut off puts the numbered one back, and an inode number can differ between containers): a version that stops before it changes anything leaves an earlier copy in place, and putting that one back would lose what was saved since.

A version that deletes a table or a column that people have saved something in does not start by itself, however you publish it, when its start of the database (`src/db/index.ts`) is one that asks. A version made before Smithable had that question does not ask: `smithable deploy` then stops before it builds anything and names what goes, and any change made with a current Smithable gives the app a start that asks. Its log names what goes and how many records hold it, and nothing has changed at that point. To go on, start it with the `MIGRATION_DELETES` it shows, which agrees to exactly that: another version, another table or column, or other records or values in it than the log counted, asks again. The same goes for a version that changes a field's type or its choices, where that would clear or change what people saved: the log names the field and how many records. A value that a required field cannot do without has to be corrected in the version before. It counts once: put an older backup back afterwards, and the app asks again before it deletes the values in it. To keep the values, start the version before, or bring the field back and publish that. `smithable deploy` says what may go before it builds anything; when the new version stops to ask, the one before runs again, and the deploy shows the question and takes the same `MIGRATION_DELETES` before the command.

The container serves plain HTTP. In front of it, put a proxy that handles HTTPS for your domain (Caddy, nginx or Traefik), and deploy with `--url` set to the address people use. Set `TRUST_PROXY=1` (on the container: `smithable deploy` does not pass it, nor `SCAN_URL` below) only when such a proxy is in front: the app then takes the visitor's address from the proxy's `X-Forwarded-For` (for its limits) and its `X-Forwarded-Proto` (to send `Strict-Transport-Security`, so browsers keep to HTTPS); without it the app believes neither header, since anyone can send them, and its proxy may send HSTS itself. With `SMTP_HOST` on any port but 465, mail is sent only after the connection turns to TLS (STARTTLS); an `SMTP_URL` is used as written, and `?requireTLS=true` asks for the same. When `SCAN_URL` is set, every uploaded file is sent to it before it is stored (a virus scanner behind a small HTTP front, such as ClamAV), and any answer but OK refuses the upload; without it nothing is scanned.

## What it needs

`smithable deploy` passes the container its environment:

- `BETTER_AUTH_SECRET`: the key that signs sessions. Made once and kept in the project's `data/.smithable/auth-secret` (never committed), so sign-ins survive a redeploy.
- `BETTER_AUTH_URL`: the app's public address, from `--url`.
- `DATA_DIR=/data` and `PORT=3000`, set in the image.
- From your shell, when they are set there: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, `FACEBOOK_CLIENT_ID` and `FACEBOOK_CLIENT_SECRET`, the mail settings `SMTP_URL` (or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`) with `MAIL_FROM`, the settings for push (`PUSH_…`), texts (`SMS_…`) and Ask (`ASSISTANT_…`), and for payments `PAYMENTS_SECRET_KEY`, `PAYMENTS_WEBHOOK_SECRET` and `PAYMENTS_HOLD_MINUTES`.
- From your shell too, for each connection the app's spec names: `OUTGOING_<TARGET>_…` and `INCOMING_<NAME>_…`. Before it builds, deploy names an outgoing target without its address or secret and an incoming entry without its secret.

It passes no other setting of the tables below. To give the app one of those, write `compose.yaml` with `--target compose` and put the setting on a line of its own in `.env` ([below](#with-docker-compose)). A container keeps the settings it was started with, so after a change deploy again, or run `docker compose up -d` again; a restart alone does not bring it in.

**Signing in.** A production build signs people in with a code by email, so a self-hosted app needs mail settings (`SMTP_URL` and `MAIL_FROM`); without them its sign-in page says it cannot send mail, and other mail is written to `/data/mail/outbox` instead of sent. An app that also offers Google or Facebook needs an OAuth client of its own for each: the app's README says how to make one, with the redirect address for your domain. The development sign-in (any role, one click) is left out of production builds.

**Pictures an AI made.** Most pictures from the Smithable image library are made with an AI, and the app marks them with the EU's common icon for AI-generated content (on a picture across the page its worded label, "AI GENERATED" in English, or the icon with the app's own words in another language) where they could pass for photographs. Some are real photographs, released under CC0 or in the public domain: they carry no badge, and `public/images/CREDITS.md` lists each one with its source ([where the pictures come from](pictures.md)). By default a picture that looks real carries the badge and a drawn one does not; `smithable op setAiBadge on` badges every picture an AI made and `setAiBadge off --acknowledged` none (`aiBadge` in `smithable.ux.yml`); switching it off, or where the app is hosted, does not take away what the law asks of you or of Smithable.

## An app that sleeps

If your host stops the app when nobody uses it, its [timers](timers.md) and daily jobs wait until it starts again. To have them run on time, start the app shortly before the time in `/data/next-due.json`:

```json
{ "v": 1, "next": "2027-01-02T06:00:00.000Z" }
```

`next` is in UTC, and `null` when nothing is due. The app writes the file within about a minute of its start, and again when the time changes. Leave the app running for a few minutes after that time, so that the mail it queued goes out.

## Every setting

The app reads these from its environment. Only `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` are needed, and `smithable deploy` sets both; each of the others turns something on or changes a default. A setting not set is the default. Names with `<NAME>` come from the app's own spec: an entry named `statusFeed` reads `OUTGOING_STATUSFEED_URL`.

**Address, data and the server**

| Setting | Default | What it is for |
|---|---|---|
| `BETTER_AUTH_URL` | none | The app's public address (`https://…`): in links in mail, sign-in, push and payment returns. |
| `BETTER_AUTH_SECRET` | none | The key that signs sessions. Keep it: a new one signs everyone out. |
| `PORT` | `3000` | The port the server listens on. |
| `DATA_DIR` | `data` | The folder with the database, uploads and outboxes (`/data` in the image). |
| `MIGRATION_DELETES` | none | Agrees to what a new version deletes or changes in saved records, as its log shows it when it stops for that. It counts once, for that version on that database. |
| `APP_CHANGE_MIGRATIONS` | none | Set by the CLI during development changes so the app can verify that the pending migrations still match the approved plan. |
| `TRUST_PROXY` | off | `1` behind a proxy you run: the visitor's address and host are read from its `X-Forwarded-For` (last hop) and `X-Forwarded-Host`. Leave it off when the app is reached directly, or anyone could claim any address. |
| `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` | none | An egress proxy for the app's outgoing calls (connections, SMS, payments, the assistant). Without one, the app checks each address itself and refuses its own machine and private networks. |
| `SMITHABLE_TESTED_FOR_BUILD` | unset | A publisher sets this to `1` for one build immediately after the full test suite passed on the same files. Leave it unset for normal builds. |
| `VITEST`, `VITEST_POOL_ID` | unset | Vitest sets these while running a test. A build called from a test skips starting the same suite again. |
| `NODE_ENV` | `production` in the image | In production, each mail kept in the outbox for want of mail settings is also logged as a warning. |

**Sign-in**

| Setting | Default | What it is for |
|---|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | none | Google sign-in, for an app that offers it ([how to make the client](google-sign-in.md)). |
| `FACEBOOK_CLIENT_ID`, `FACEBOOK_CLIENT_SECRET` | none | Facebook sign-in, for an app that offers it. |
| `DEMO_SIGN_IN` | off | `1`: the sign-in page offers every role with one click, as in development. For a demo only, never for an app with real people in it. |
| `DEV_DOOR_SECRET` | none | The secret the development sign-in's door asks for, for tools that sign in by themselves (tests, sample users). Without it the door stays shut. |

**Mail, SMS and push**

| Setting | Default | What it is for |
|---|---|---|
| `SMTP_URL` | none | Where mail is sent (`smtp://user:password@host:587`); or the four below. Without either, mail is written to `DATA_DIR/mail/outbox`, and in production sign-in by a code in the mail is off: the sign-in page says the app cannot send mail. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | none | The same, one part each. |
| `MAIL_FROM` | none | The sender of the app's mail (`Acme <hello@acme.example>`). |
| `MAIL_MODE` | none | Set by a host that holds or limits a copy's mail: `outbox` (or any value but the two below, an empty one too) keeps every mail in `DATA_DIR/mail/outbox` even with mail settings; `testers` (the mail server lets only testers through) and `all` send as usual. Import then says which, beside the rows it will add. |
| `SMS_PROVIDER` | none | The SMS provider (`46elks`). Without it, texts are written to `DATA_DIR/sms/outbox`. |
| `SMS_KEY`, `SMS_SECRET`, `SMS_FROM` | none | The provider's account and the sender name or number. |
| `SMS_MAX_PER_DAY` | `50` | The most texts the app sends in a day (and at most ten to one number); a text over it is not sent and is marked failed. |
| `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY` | made once | The app's keys for notifications to browsers and phones. Without them the app makes a pair once and keeps it in its database; set them to keep the same pair across a new database. |
| `PUSH_VAPID_SUBJECT` | `MAIL_FROM`'s address | Who the push services may write to about the app (`mailto:` or `https:`). |

**Payments**

| Setting | Default | What it is for |
|---|---|---|
| `PAYMENTS_SECRET_KEY` | none | The provider's secret key (the provider is named in `smithable.context.yml`). |
| `PAYMENTS_WEBHOOK_SECRET` | none | The provider's signing secret for its calls to the app (Stripe's `whsec_…`). |
| `PAYMENTS_HOLD_MINUTES` | `30` | How long a record waiting for its payment holds its place before it is released. |
| `PAYMENTS_HOLD_CHECK_SECONDS` | `60` | How often the app looks for holds to release. |
| `PAYMENTS_FAKE` | off | `on`: the fake provider, which takes no money, outside development. For a preview or a test; **never in a live app**. |
| `PAYMENTS_FAKE_REFUSE_REFUNDS` | off | `on`: the fake provider refuses refunds, for testing what the app says then. |

**Uploads and the activity log**

| Setting | Default | What it is for |
|---|---|---|
| `UPLOADS_MAX_BYTES` | no cap | The most the uploads may take together, in bytes. When full, a new file is refused with a message. Without it the disk is the only limit. |
| `SCAN_URL` | none | A virus check: each file is sent there before it is stored, and anything but OK refuses it (no answer refuses it too). Without it files are not scanned. |
| `AUDIT_DAYS` | `365` | Whole days a line of the activity log is kept; a fraction is rounded up. |
| `ACCESS_LOG_DAYS` | none | How many whole days you keep the server's output. The privacy page says this number; the app does not remove that output. |
| `AUDIT_CLIENT_DAYS` | `90` | Whole days a line keeps the client's address and browser and the addresses it names, before they are blanked, and days a copy of what the app has sent is kept; a fraction is rounded up. The app's own privacy page says this number; say both in a notice of your own. |

**The assistant (Ask) and connections**

| Setting | Default | What it is for |
|---|---|---|
| `ASSISTANT_URL`, `ASSISTANT_KEY`, `ASSISTANT_MODEL` | none | The model Ask uses (an OpenAI-compatible address, its key, the model's name). Without them Ask answers from the records alone and sends nothing anywhere. |
| `ASSISTANT_PROVIDER`, `ASSISTANT_REGION` | none | Public names for Ask and the privacy page, for example `Acme AI` and `eu-west-1`. Use short plain names beginning with a letter (up to 80 characters), never private text. The app omits labels that look like credentials, URLs or long codes. It cannot tell a private name from a public one. |
| `ASSISTANT_EU` | none | `1` when every model of that service runs in the EU: Ask's notice then says the questions are processed in the EU. |
| `OUTGOING_<TARGET>_URL`, `OUTGOING_<TARGET>_SECRET` | none | Where an outgoing entry's calls go, and the secret they are signed with. Until both are set, the calls wait. |
| `OUTGOING_<TARGET>_ONLY`, `OUTGOING_<TARGET>_SINCE` | none | What that target may be sent: only entries with these marks, and nothing from before this time ([Limit what a target may be sent](outgoing.md#limit-what-a-target-may-be-sent)). Set and empty, they let nothing through. |
| `INCOMING_<NAME>_SECRET` | none | The secret an incoming entry's caller signs with. Without it the entry refuses every call. |
| `INCOMING_<NAME>_ADDRESS` | `MAIL_FROM` | For an incoming mail entry: the mailbox it is fed from, given as `Reply-To` on the app's mail in its threads. |

**Demos and hosting services**

| Setting | Default | What it is for |
|---|---|---|
| `DEMO_VISITORS` | off | `1`: each visitor works on a copy of the app's data of their own, for a public demo. |
| `DEMO_VISITORS_KEPT` | `500` | The most visitors' copies kept; the least recently seen go first. |
| `VISITOR_ROWS` | `10000` | The most records visitors without an account may add to a model they may create in (a contact form's messages), so a flood stops there. |
| `HOST_PAGE_URL`, `DATA_AS_OF`, `SMITHABLE_HOSTED_LEVEL` | none | Set by a hosting service that runs the app: its own page for the app's data, the time of a copy of the data being looked at, and its privacy level. Leave them unset. |
| `SMOKE_PORT` | `3100` | The port the app's own smoke tests run it on. |

## Where the data lives

Everything the app keeps is in the `/data` volume (here `acme-crm-data`): the SQLite database in `db/app.db`, uploaded pictures in `uploads/`, and the mail outbox. The image itself holds no data, so a container can be replaced at any time; the volume stays.

Run one process of the app on a data folder. What waits to be sent (mail and calls) is sent by one sender inside that process, which a second process on the same database knows nothing of: both could send the same mail.

## Back up and restore

To a folder:

```console
$ smithable backup --container acme-crm --to ../backups
Backed up to ../backups/acme-crm/20261003-094216 (1 file(s)).

$ smithable restore --container acme-crm --from ../backups
Restored acme-crm/20261003-094216 (1 file(s)).
The data from just before is in /data/db/app.db.before-20261003T094301507 in acme-crm.
```

To an S3-compatible bucket (AWS S3, Scaleway, Backblaze B2, MinIO, SeaweedFS…), with its credentials in the usual variables:

```console
$ export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… AWS_ENDPOINT_URL=https://s3.example.com
$ smithable backup --container acme-crm --to s3://backups
Backed up to s3://backups/acme-crm/20261003-094317 (1 file(s)).

$ smithable restore --container acme-crm --from s3://backups
Restored acme-crm/20261003-094317 (1 file(s)).
The data from just before is in /data/db/app.db.before-20261003T094502118 in acme-crm.
```

The app's name is added to the path, so one bucket holds several apps. A backup is a consistent copy taken while the app runs; `restore` brings back the newest one (or `--backup <time>`, a backup folder's name such as `20261003-094216`) and restarts the app. It replaces all data, not some kinds of record; the database from just before stays beside the new one, as `app.db.before-<time>`, and `restore` says where. Remove it when you no longer need it. Run the backup from cron for a nightly copy. Smithable does not encrypt the copies: a folder's permissions, or the bucket's own encryption at rest and its access policy, are what protect them, so keep the folder or the bucket private. For every change as it happens, `smithable backup --continuous` streams the database with [Litestream](https://litestream.io) (installed separately), and `smithable restore --at <time>` then reaches any second of the last 30 days: it shows what is new, changed and removed since, and with `--bring-back Order --yes` or `--undo-changes Order --yes` writes only those records back. An app whose data is not in the project's own `data/` is named with `--data <folder>`, for `backup` too.

## With Docker Compose

```console
$ smithable deploy --target compose --port 8411
Wrote compose.yaml and .env.compose.local. Set BETTER_AUTH_URL in .env.compose.local to the app's public address, then:

  docker compose up -d
```

It writes `compose.yaml` (the app, its port and its data volume) and `.env.compose.local` (the session secret and the address). The app gets every setting in that file and in `.env`, where your mail settings and Google keys go; where both name one, `.env.compose.local` wins. `smithable run` reads `.env` alone, so the public address and the session secret stay out of development. `.gitignore` keeps both files out of Git, and a value you have set in either is never replaced. Before it writes the secret into a `.env.compose.local` that other users of the machine can read, it makes the file yours alone. After setting `BETTER_AUTH_URL` in `.env.compose.local`:

```console
$ docker compose up -d
 Volume my-crm_data  Created
 Container my-crm-app-1  Created
 Container my-crm-app-1  Started
```

Compose names the volume and the container after the folder (`my-crm_data`, `my-crm-app-1`); back it up with `smithable backup --container my-crm-app-1 --to ../backups`.

## An Android app

Every app can be added to a phone's home screen from the browser's menu, where it opens like an app of its own. To have it in Google Play too, or as a file to install, write an Android project for the published app:

```console
$ smithable android --url https://crm.example.com
Wrote android/, an Android project named com.example.crm that opens https://crm.example.com. The name cannot change once the app is in Google Play.
```

It opens the app full screen in the phone's own browser (a Trusted Web Activity), so what people see is always the published app, and it needs a connection as the app does. `--package` gives it another name. It asks to show notifications only when the app sends push notifications at that time. The project is an ordinary one for Android Studio, written once and then yours; its `README.md` says how to build and sign it.

The phone shows an address bar until the site names the certificate the Android app is signed with. Write that file with the certificate's SHA-256 fingerprint, commit it and publish the app again:

```console
$ smithable android --fingerprint 14:6D:E9:83:…
Wrote public/.well-known/assetlinks.json for com.example.crm. Commit it and publish the app: the phone reads it there.
```

Google Play signs an app with a key of its own, so use the fingerprint Play Console shows; for a file you install yourself, your own key's. Several can be given, with a comma between. The Android project belongs to one address: if the app moves to another domain, change the address in `android/` too and send out a new version.

## Update

Two commands bring an app forward, and each keeps its change only when the type check and the tests pass:

```console
$ smithable update --security
…
All checks passed. Each looks only for what it knows, so this is no proof that the app has no faults.
Already up to date.

$ smithable upgrade
No schema changes, nothing to migrate 😴
Already up to date (stack profile 2026-09).
```

`update --security` brings in the security fixes your Smithable knows about (newer dependency versions). It scans the app before and after: something found only after the update refuses it, and so does a scan that could not run. A finding that was there before does not stop it; it is listed, since it still needs fixing. `upgrade` moves the app to your Smithable's spec version and stack profile. When your own code in `src/custom/` no longer fits, your app stays as it was, and the upgraded one is kept on a branch in a folder that `upgrade` names: mend the code there, commit it, and run `upgrade` again. With a newer Smithable installed they have something to do; then `smithable deploy` again replaces the container, and the data volume stays. An app you have [detached](start-local.md#running-it-elsewhere) is updated like any other TypeScript project instead.
