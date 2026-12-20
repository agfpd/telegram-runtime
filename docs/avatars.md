# Local bot avatars

The Telegram process refreshes a private, optional file cache at start and every
15 minutes. It uses only bots in both the current peer directory and the
process's loaded credentials. As with polling, newly provisioned credentials
require the normal runtime restart. No new service, dependency or IPC API.

Reader contract:

- Resolve the **current** peer passport's `interfaces.telegram.bot_username`,
  trim, remove one leading @, lowercase and validate against
  `^[a-z][a-z0-9_]{3,30}[a-z0-9]$`. Never use a route parameter as a filename.
- Read `<IAPEER_ROOT>/state/telegram-runtime/avatars/<normalized>.jpg`
  (default root: ~/.iapeer). Private directory 0700, regular file 0600,
  JPEG up to 256 KiB, atomic replacement. Reject symlinks. Open anew for
  each read; do not retain negative lookups or an old inode.
- Fall back locally on no binding, missing/invalid file, age over 24 hours,
  or any read error. Never fetch Telegram from the web surface. Do not
  cache by personality alone: rebinds must immediately stop using the old key.
- Confirmed empty photo list removes the image. Each pass also removes
  unbound cache entries. A failed refresh preserves the last good file
  without extending its mtime. A single background pass runs at a time,
  one bot at a time, with a 15-second request budget per bot.
- Set `TELEGRAM_AVATARS=0` on the producer to disable refresh. Existing files
  still expire on the reader. The cache contains no tokens or Telegram URLs.

Source checkout verification: `bun test tests/avatars.test.ts tests/avatarsRun.test.ts`
uses no Telegram network. For an authorized, read-only sample run
`bun scripts/proof-avatars.ts <normalized>` with an existing bot credential.
It writes only to a new private temporary root, prints its path and the
outcome, and does not poll. Remove the temporary root after integration tests.
