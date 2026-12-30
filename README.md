# Linz Compass Analytics

Privacy-friendly analytics for [linz-compass.at](https://linz-compass.at): a cookieless visit & click tracker, a Supabase backend (EU region, Ireland), and a dashboard.

| Part | File | What it does |
|---|---|---|
| Dashboard | `index.html`, `lc-analytics.js` | Visitors, page views, clicks, top pages, referrers, devices, countries, languages, busiest hours, click maps |
| Tracker | `tracker/lc-track.js` | Records page views, time on page, clicks, click positions. ~4 KB, no dependencies |
| Backend | `supabase/schema.sql` | Table + functions in Supabase (Postgres). Stores only anonymous data |
| Test pages | `demo/` | Two fake Linz Compass pages with the tracker, for trying everything end to end |
| Settings | `config.js` | Supabase URL + public key, site URL |

Without settings, the dashboard shows **sample data** (marked with a "Sample data" badge).

## Privacy (DSGVO / GDPR)

- **No cookies, no localStorage/sessionStorage, no fingerprinting** on visitors' devices → no cookie banner needed for this tracker.
- **IP addresses are never stored.** Inside the database function, IP + browser string are mixed with a random salt that changes every day (`sha256(salt + ip + user_agent)`); yesterday's salt is deleted, so visitors can't be followed across days or identified.
- Stored: page path, page title, referrer domain (first page only), device class, 2-letter language, approximate country (from the browser time zone), click label/target/position, time on page.
- Respects **Do Not Track** and **Global Privacy Control**. Bots and headless browsers are ignored.
- Data older than **13 months** is deleted automatically.
- Hosted in **Supabase, EU region Ireland (eu-west-1)**. Supabase offers a Data Processing Agreement (DPA): request/sign it via [supabase.com/legal/dpa](https://supabase.com/legal/dpa).
- Visitors' browsers can only *send* events. Reading statistics needs a secret **read key**.

Mention it in the site's privacy policy. Suggested text (have it checked before publishing):

> **Webanalyse:** Wir verwenden eine eigene, cookielose Reichweitenmessung. Dabei werden keine Cookies gesetzt und keine Daten auf Ihrem Gerät gespeichert. Ihre IP-Adresse wird nicht gespeichert; sie wird nur kurzzeitig verwendet, um eine täglich wechselnde, anonyme Kennung zu bilden, die nach 24 Stunden nicht mehr zugeordnet werden kann. Erfasst werden aufgerufene Seiten, Verweildauer, Klicks auf Links und Schaltflächen, Gerätetyp, Browsersprache und ungefähres Land (aus der Zeitzone). Die Daten werden bei Supabase in Irland (EU) gespeichert und nach 13 Monaten gelöscht. Rechtsgrundlage ist unser berechtigtes Interesse an der Verbesserung unseres Angebots (Art. 6 Abs. 1 lit. f DSGVO). „Do Not Track“ und „Global Privacy Control“ werden respektiert.

*Not legal advice — have whoever is responsible for the site check the final setup.*

## Setup (about 10 minutes)

1. **Create a Supabase project** at [supabase.com](https://supabase.com) (free plan). Region: an **EU** region (Ireland, Frankfurt or Paris — not London or Zurich, which are outside the EU). This project uses Ireland.
2. Open **SQL Editor → New query**, paste all of `supabase/schema.sql`, click **Run**. The last row shows `your_read_key` — copy it somewhere safe.
3. In **Project Settings → API keys**, copy the **Project URL** and the **publishable key** (or the legacy *anon* key).
4. Put both into `config.js` (they are public by design), commit, push.
5. Open the dashboard → paste the read key once (it's remembered in your browser only).
6. Visit the test pages under `/demo/` and click around — the numbers appear in the dashboard within a minute.

## Add the tracker to a real site

Before `</body>` on every page (or once in the site template):

```html
<script src="https://dezaki1.github.io/linz-compass-analytics/tracker/lc-track.js"
        data-supabase-url="https://YOUR-PROJECT.supabase.co"
        data-supabase-key="YOUR-PUBLISHABLE-KEY" defer></script>
```

- Works with plain HTML, WordPress (header/footer plugin or theme), and React/Next.js single-page apps (route changes are detected).
- Give important elements a readable name: `<a href="/checklist.pdf" data-track="Download housing checklist">`.
- Exclude elements: `data-track-ignore`.
- Links to other sites are recorded as `Outbound: domain`, file links as `Download: file`.
- Nothing is tracked on `localhost`.

## Click maps

Dashboard → **Click maps** → click a page. It opens the live page with a heat overlay of where people clicked in the last 30 days, using only clicks from the same kind of screen (phone / tablet / desktop) you're viewing on. Works by adding `#lc-heatmap=READ_KEY` to the page URL. Set `siteUrl` in `config.js` to the site's address (e.g. `https://linz-compass.at`).

## Dashboard in another site

```html
<script>window.LC_CONFIG = { supabaseUrl: '…', supabaseKey: '…', siteUrl: 'https://linz-compass.at' };</script>
<script src="lc-analytics.js"></script>
<lc-analytics site="linz-compass.at"></lc-analytics>
```

## Known limits

- Visitors are counted **per day** (the daily hash can't link days), so "Visitors" for 30 days is the sum of daily visitors.
- Country comes from the time zone, so it's approximate (e.g. VPN users show their real time zone, not the VPN country).
- The public key can be used by anyone to send fake events. Fine for a student site; add rate limiting in front if it ever matters.
- Supabase free projects pause after a week without any requests. Normal site traffic keeps the project active.
