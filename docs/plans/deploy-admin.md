# Deploying `admin` to Railway

`admin` (`admin-dashboard/`) is where an editor records certifications, reviews entries and runs the syncs. It's a static
page served by nginx that talks to the `api` service. It goes in the Railway project **Mycroft**, beside `api` and the web
app. Add nothing to the two legacy projects.

Deploy the branch `Mycroft_post_election_branch`, after the certification work is merged into it. `api` must be deployed
from the same commit or later, because `admin` calls endpoints that older builds don't have.

## 1. Create the service

In the Mycroft project: **Create → GitHub Repo → this repository**, then in the service's **Settings**:

| Setting | Value |
|---|---|
| Service name | `admin` |
| Branch | `Mycroft_post_election_branch` |
| Root directory | `/admin-dashboard` |
| Builder | Dockerfile (found in the root directory) |
| Custom build and start command | Leave empty |
| Healthcheck path | `/healthz` |
| Replicas | 1 |
| Watch paths | `/admin-dashboard/**` |

## 2. Variables

**On `admin`:**

| Variable | Value | Notes |
|---|---|---|
| `VITE_API_URL` | `https://${{api.RAILWAY_PUBLIC_DOMAIN}}` | The public address of `api`. Read when the image is built, so changing it needs a new deploy, not a restart. The build stops when it's empty. It's published in the page, so it's the only `VITE_` variable here and never a secret |

Railway sets `PORT` itself. Put no database address, key or password on this service: it needs none.

**On `api`:**

| Variable | Value | Notes |
|---|---|---|
| `ADMIN_URL` | `https://` and `admin`'s domain, no path | The address the API accepts admin requests from (CORS). It must include `https://`, or `api` refuses to start |
| `CIVICAPI_FINALS_UNTIL` | `2027-01-31T00:00:00Z` | Keeps the results job checking after Jan 6, 2027. If the variable is set today, its value wins over the code's default, so change it or remove it |

`api` also accepts the `RAILWAY_SERVICE_<NAME>_URL` address of every service in its environment, but it reads those only
when it starts, and they don't cover a custom domain. Setting `ADMIN_URL` avoids both problems.

Two more variables on `api` should already be there. `RESEARCHER_JWT_SECRET` must have at least 32 characters or `api` won't
start, and the `RESULTS_ARTIFACT_BUCKET` group keeps a copy of each certification entry. Without the bucket the copies go to
the container's disk and are lost on the next deploy; the entries themselves are always in the database.

## 3. Order of steps

1. Create the service with the settings above, and add `VITE_API_URL`.
2. **Settings → Networking → Generate Domain.** When it asks for the port, use the one nginx logs at start (Railway's `PORT`).
3. Set `ADMIN_URL` on `api` to that address, and `CIVICAPI_FINALS_UNTIL` as above. `api` redeploys.
4. Create the first admin user (next section).
5. Check it (section 5).

## 4. The first admin user

There's no sign-up page. A script in `api` creates the user and stores only a bcrypt hash of the password. Make a random
password of 20 or more characters in a password manager first. The script refuses fewer than 16 characters, more than 72 bytes,
and the example value from `.env.example`.

With the Railway CLI, linked to the Mycroft project:

```bash
railway ssh --service api
# now inside the api container:
bash                                # `read -s` needs bash
read -r ADMIN_USERNAME              # type the username, press Enter
read -rs ADMIN_PASSWORD             # paste the password, press Enter; nothing is shown
export ADMIN_USERNAME ADMIN_PASSWORD
node dist/scripts/create-admin.js
exit
```

Don't put the password in a Railway variable or on the command line: variables stay visible to everyone in the project, and
commands stay in the shell's history. Use one username per editor, because each entry records who made it.

Running the script again for the same username changes that user's password and ends their open sessions. Sign in within 15
minutes of it if you are at a new address and someone is guessing at your username (see section 5). It refuses an account
that was disabled, unless you add `--reactivate`. To remove someone, which also ends their access at the next request:

```sql
UPDATE admin_users SET is_active = false WHERE username = '<username>';
```

## 5. Check it

1. `https://<admin domain>/healthz` answers `ok`.
2. `curl -sI https://<admin domain>/` shows `Content-Security-Policy` with the `api` address after `connect-src`, and
   `Strict-Transport-Security`.
3. Sign in. The Certification panel lists 50 states.
4. Open a state, enter a date and link, and press **Preview**. Preview writes nothing.
5. Record one state for real. Within a minute, its races on the public site read "Certified" with the date and the state's link.

| If | Then |
|---|---|
| "Cannot connect to server" at sign-in | `ADMIN_URL` on `api` doesn't match the address in the browser (look for `[CORS] Rejected origin` in `api`'s log), or `VITE_API_URL` is wrong. The image does not build when it is missing, and nginx does not start when it is not a plain `https://` address |
| "Too many login attempts" | Either 10 failed sign-ins from this address in 15 minutes, or wrong passwords for this username from 10 or more addresses within an hour. The second wait is at most 5 minutes at a time and never applies at an address where you signed in during the last 180 days. If it keeps you out at a new address, run the script in section 4 for your username: for 15 minutes after it, that wait applies nowhere. A few addresses guessing at your username never make you wait |
| The health check fails | Look at `admin`'s deploy log. nginx prints the line of the config it refused |

## 6. Rolling back

- **`admin`:** Deployments → the last good one → **Redeploy** (or **Rollback**). It holds no data, so this is always safe.
  Deleting the service, or its domain, takes admin off the internet at once. The public site doesn't need it.
- **`api`:** the same steps, and there is no migration to undo. Roll back `admin` with it: the newer `admin` can't record
  entries against an older `api`, and an older build's "Undo latest entry" deletes rows. An older `api` should still serve the
  certified counts, but that hasn't been tested, so check a certified race after rolling back.
- **A wrong entry** isn't a reason to roll back. Use **Undo** in the state's list of entries: it publishes the earlier
  numbers again and keeps both entries in the history.

## 7. Security: what's there, and what's weak

**In place**

- Sign-in: bcrypt password hashes, and a random 256-bit session token stored only as a SHA-256 hash. Sessions end after 24 hours,
  after 1 hour without use, at sign-out, or when the password is reset. Typing, clicking or scrolling in the dashboard counts as
  use; the progress check it makes by itself during a sync doesn't.
- 10 failed sign-ins per address per 15 minutes, and 500 admin requests per address per 15 minutes. When 10 or more addresses
  send wrong passwords for one username within an hour, a growing wait per username (up to 5 minutes, counted in the database),
  except at addresses where its owner signed in before.
- Each sign-in attempt logs one line with the account's id and the address, never what was typed. Ten failures in a row on a
  real account raise an alert.
- Every change made here adds a row to `admin_audit`: who, when, from which address, what was sent, and what it replaced. To
  read the latest: `SELECT at, username, address, method, path, status, before, sent FROM admin_audit ORDER BY id DESC LIMIT 50;`
- Every admin endpoint checks the session. The API answers only the listed addresses, and the token travels in a header rather
  than a cookie, so another site can't use an editor's session.
- The page runs scripts only from its own files, can send data only to the API, can't be framed, is HTTPS-only, and asks search
  engines not to list it.

**Weak, in order of importance**

1. **No second factor.** Whoever has the password is in. A long random password is the protection today. Better: put both the
   site and the API's `/api/admin` behind Cloudflare Access, or add TOTP.
2. **The session token is in `sessionStorage`** (L1 in the security review). A script injected into the page could read it. The
   script policy now blocks injected scripts; an `HttpOnly` cookie would remove the risk, and needs `admin` and `api` on one domain.
3. **The per-address counters are in memory.** They start again when `api` restarts, and each replica counts separately. They are
   the only limit on guesses from fewer than 10 addresses. The wait per username is in the database.
4. **All admins have the same rights,** and creating or removing one needs database or shell access.
5. **Generate Elections** can remove links (L6). It asks first. Prefer the scheduled sync.
