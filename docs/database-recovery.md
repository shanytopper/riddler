# Encrypted recovery for the Riddles database

Use this administrator tool to recover an entire installation. The operator console's JSON files are for moving individual trails or restoring draft copies.

An encrypted `.rdb` snapshot contains all nine Riddles tables, including venues, drafts, every published version, maps and bundle bytes held in Postgres, sessions, device IDs, events and scores. It excludes hosting configuration, passwords, PostgreSQL roles, external storage and unsaved work on a phone. Treat every snapshot as private.

## Set up daily backups

Use a trusted computer outside the API host with Node 24+, this repository and its dependencies (`npm ci`). The job must be able to connect to Postgres. Use a dedicated private destination outside the repository and separate from the source database. Use a different directory for each installation.

Supply these two environment variables from a secret manager or a file readable only by the backup account. Keep the passphrase separately in a password manager. Losing it makes the snapshots unreadable.

- `DATABASE_URL` is the source database connection string. For a remote computer, use the external address and a role with read access to all application tables.
- `RIDDLES_BACKUP_PASSPHRASE` is a long random secret of at least 16 characters. Use the same value for recovery.

On Windows, place those two assignments in a private environment file outside the checkout, one per line. Quote values containing spaces or `#`. The installer and the commands below use `--credentials` to read both settings exclusively from that file each time they run. The job fails if either setting is missing.

### Schedule daily saves on Windows

From the repository root, preview the task. The preview checks the paths and time without accessing the database or installing anything.

```powershell
.\apps\api\scripts\install-daily-backup.ps1 -SourceFile "$HOME\RiddlesPrivate\source.env" -BackupDirectory "$HOME\RiddlesSnapshots" -At '20:00' -WhatIf
```

After checking the paths, run the same command without `-WhatIf`. The installer takes an initial encrypted backup before registering **Riddles database backup** in Windows Task Scheduler. It requires a Windows account allowed to register tasks. Choose a time when that account is signed in and the machine has network access. The task uses local time, requests missed runs and skips overlaps. Keep the checkout, Node installation and private file in place. Check the last run result and latest backup file regularly. Disable or remove the job in Task Scheduler when retiring it.

### Save once or use an existing scheduler

To save once outside the installer, use the following command from the repository root.

```powershell
node apps/api/src/backup/cli.ts save "$HOME\RiddlesSnapshots" --credentials "$HOME\RiddlesPrivate\source.env"
```

For another scheduler, run this command with absolute paths, prevent overlapping runs and monitor the exit status. Installing the console alone does not schedule a database job.

Each successful save takes one read-only, repeatable-read snapshot, compresses and encrypts it with AES-256-GCM using a fresh scrypt salt, and renames the completed file into place. Rotation keeps the latest 14 completed snapshots for this filename pattern. A source without trails or a failed read leaves the existing files alone. Make a separate copy outside the rotating directory before migrations.

## Test recovery and restore

1. Provision a separate empty Postgres database. Keep the app disconnected and skip the demo seed. Use the same application schema version as the backup.
2. Create a private `target.env` with the **new** database URL and the original passphrase. Confirm the target is the empty database. Pick the snapshot to recover.
3. From the repository root, run the restore command with the actual snapshot filename.

```powershell
node apps/api/src/backup/cli.ts restore "$HOME\RiddlesSnapshots\YOUR-SNAPSHOT.rdb" --credentials "$HOME\RiddlesPrivate\target.env"
```

The CLI initializes the normal application schema on the target. It locks the application tables and refuses to insert if any contains a row. Wrong keys, damaged files and insert errors roll back the entire data load. A nonzero exit indicates failure. Keep the original database and backup until you have checked a draft, a published trail download and a leaderboard against the restored installation. Only then switch the API to the replacement database. Repeat this drill periodically.

The tool covers the current small application database. Each compressed batch is limited to 128 MiB before compression. Bundle objects are read one at a time in PostgreSQL's JSON encoding, so each binary object must be under roughly 64 MiB. For larger deployments use managed database backups or PostgreSQL-native tooling.
