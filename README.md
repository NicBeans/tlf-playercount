# tlf-playercount

EU and Singapore player counts over time for the servers listed at https://hq.john-doe.xyz/servers,
shown at https://tlf-playercount.nicholas-bosman.com.

A Cloudflare Worker reads `https://hq.john-doe.xyz/Status` every 10 minutes (cron), stores
every region in D1, and rebuilds the JSON that the page in `public/` draws. A failed check is
logged in `checks` and shows as a gap, never as 0 players.

The Refresh button checks both regions immediately. D1 enforces a shared 60-second cooldown.
Only scheduled checks feed the charts and historical statistics.

- `npm run dev`: run locally on port 8790. Trigger a check with
  `curl "http://localhost:8790/__scheduled?cron=*/10+*+*+*+*"`.
- `npm test`: tests for reading the status response.
- `npm run deploy`: apply migrations and deploy.
- `npm run checks`: the last 20 checks, with errors.

The areas on the dashboard, and the regions in each, are listed in `AREAS` in `worker/index.js`.
