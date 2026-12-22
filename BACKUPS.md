# Backups

Once a day the bot copies its database and settings files into `BACKUP_DIR`
(default `src/data/backups`), one folder per date, and keeps the last 14.

Under Docker, send them to a folder on the PC, so they survive losing the data
volume. In `compose.yaml`, under the `banadabot` service:

```yaml
    volumes:
      - ./backups:/app/backups
    environment:
      - BACKUP_DIR=/app/backups
```

## Restore

From the folder with `compose.yaml`, with `YYYY-MM-DD` as the day you want:

```bash
docker compose stop
docker compose run --rm --no-deps banadabot sh -c "cp backups/YYYY-MM-DD/* data/ && rm -f data/bot.db-wal data/bot.db-shm"
docker compose up -d
```

Copy the backup folder somewhere else now and then: a disk failure takes both.
