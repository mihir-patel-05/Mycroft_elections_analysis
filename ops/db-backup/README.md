# Database backup job (issue #190)

A Railway cron service that takes a logical backup of the main database (`Testing_database` today; the one
`Backend`'s `DATABASE_URL` points at) and keeps it only if a restore of it checks out.

Each run (`backup.sh`):

1. Opens a read-only transaction on the source, exports its snapshot, and counts every table's rows in it.
2. Runs `pg_dump` on that same snapshot, so the counts describe exactly what the dump holds even while the
   results ingestor and the Kalshi snapshots keep writing.
3. Restores the dump into a throwaway Postgres inside the container and counts every table again.
4. Encrypts the dump when `BACKUP_AGE_RECIPIENT` is set (see below).
5. Uploads `main.dump` (`main.dump.age` when encrypted), `source-counts.tsv` and `manifest.json` (size, SHA-256, row totals) to
   `db-backups/main/<UTC time>/` in the bucket, only if every count matched. Any failure exits non-zero and
   uploads nothing.

For the main database, the log ends with the row counts of the election-night tables (`result_snapshots`, `race_calls`,
`candidate_votes`, `market_snapshots`), including how many fall between 6 PM ET on Nov 3 and 6 AM ET on Nov 4.

## Railway service

| Setting | Value |
|---|---|
| Source | this repo, root directory `/ops/db-backup` (built from its `Dockerfile`) |
| Cron | `30 8 * * *` (08:30 UTC: 3:30 AM ET in winter, 4:30 AM in summer), restart policy `NEVER`, rebuilds only on changes under `/ops/db-backup/**` |
| `DATABASE_URL` | `${{Testing_database.DATABASE_URL}}` (a reference, never pasted) |
| `BUCKET`, `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY`, `ENDPOINT`, `REGION` | references to the bucket's variables |

### Encrypting the dumps

A dump holds password hashes, session hashes, and account emails and names. Without a key it is stored as it is, protected
only by the bucket's own access. To encrypt it before it leaves the container, with [age](https://age-encryption.org):

1. On your own computer, run `age-keygen -o mycroft-backup.key`. It prints the public key (`age1...`).
2. Keep `mycroft-backup.key` in the password manager, and a second copy offline. **Never put it on Railway or in this
   repository. Without it, no encrypted backup can be read.**
3. Set `BACKUP_AGE_RECIPIENT` to the public key on each backup service, run the job once, and restore that backup
   (below) before relying on it.

Backups made before that stay unencrypted. Delete them once the encrypted ones cover the period you need.

### How long backups are kept

By default the job never deletes anything, so old password hashes and the details of deleted accounts stay in the bucket.
The suggested rule is 30 days of daily backups, then the first backup of each month for a year:

| Variable | Value |
|---|---|
| `BACKUP_KEEP_DAYS` | `30` (7 or more; unset means keep everything) |
| `BACKUP_KEEP_MONTHS` | `12` (the default) |

With `BACKUP_KEEP_DAYS` set, each run deletes the older folders under its own `BACKUP_PREFIX`, after the new backup is
uploaded and checked. **The first run deletes every folder outside the rule, and that cannot be undone.** Before setting
it, copy anything to keep for good, such as the backups from election week, to another prefix. The seven newest backups
are always kept. `expired-backups.sh` holds the rule and `test-expired-backups.sh` checks it.

### Knowing when a backup stops

A failed run only writes to its own log. To be told, create a check in an uptime monitor that alerts when it is *not*
called (Healthchecks.io, Better Stack heartbeats and similar), expecting one call a day with a few hours of grace, and set
`BACKUP_HEARTBEAT_URL` to its address on the service. The job calls it only after the upload is checked. Use one check per
backup service. The address is a secret: anyone who has it can report a backup that did not happen.

### The polls database

Polls, and the admins' review decisions about them, are in a second database (`POLLS_DATABASE_URL`). To back it up, create
a second service from the same directory with the same settings, except:

| Setting | Value |
|---|---|
| `DATABASE_URL` | a reference to the polls database's URL |
| `BACKUP_PREFIX` | `db-backups/polls` |
| Cron | `50 8 * * *`, so the two jobs don't overlap |

The image is `postgres:18`, because `pg_dump` must be at least the server's major version (Railway's
`postgres-ssl:18`).

## Restoring

```bash
age --decrypt --identity mycroft-backup.key --output main.dump main.dump.age   # encrypted backups only
sha256sum main.dump                                                            # must equal dump_sha256 in manifest.json
pg_restore --no-owner --no-privileges --dbname "$TARGET_DATABASE_URL" main.dump
```

Then compare the target's row counts with `source-counts.tsv`.

## Testing locally

`BACKUP_SKIP_UPLOAD=true` skips the upload, and `BACKUP_KEEP_DIR=<dir>` keeps the dump (encrypted if a key is set),
counts and manifest there. The container runs as `postgres`, so that folder must be writable by it.
`BACKUP_S3_ADDRESSING=path` is for S3 emulators that don't support virtual-hosted URLs.
