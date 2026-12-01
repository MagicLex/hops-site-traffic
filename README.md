<p><img src=".github/hopsable.svg" alt="Hopsable" height="28"></p>

# Site traffic

A small two-view website (Traffic and About) showing the Google Analytics traffic of a property, with a dark-mode switch and a public-domain header photo.

Hopsworks project: [magiclex](https://eu.hopsable.com/p/7302)

## What it shows

- Sessions, active users, conversions and countries for a chosen period (all time, last 365, 90 or 30 days).
- Sessions over time (daily up to 90 days, monthly beyond), a channel table and the top ten countries.
- An About view that explains the figures, the data path and how fresh the data is.
- A Dark switch, saved in the browser.

## How it works

1. The `google_analytics` data source in Hopsworks loads a daily traffic report, one CSV per day.
2. The external feature group `ga_google_analytics_traffic` (v1, over the data source `ga_google_analytics_files`) reads those files in place.
3. The app `site-traffic` reads the feature group with the Hopsworks SDK, keeps it in memory for 10 minutes (refreshed in the background) and serves it as `/api/stats`.
4. The page is static HTML and JavaScript with Chart.js and no CDN.

Data is as fresh as the daily load, not live.

## Files

- `apps/site/app.py`: FastAPI server, `/health`, `/api/stats` and the page.
- `apps/site/static/index.html`: the Traffic and About views.
- `apps/site/static/app.js`: fetching, charts, view and theme switching.
- `apps/site/static/app.css`, `chart-theme.js`: the Hopsworks look, light and dark.
- `apps/site/static/hero.jpg`: header photo, Market Street Bridge, Chattanooga, public domain ([openchattanooga/pic-cha](https://github.com/openchattanooga/pic-cha)).

## Run and deploy

```bash
uvicorn app:app --app-dir apps/site --port 8080     # needs a Hopsworks login
hops app deploy site-traffic apps/site --check /api/stats
```

Connect the Google Analytics data source and mount the feature group first:

```bash
hops datasource create hopsfs ga_google_analytics_files --dataset ga_google_analytics
hops fg create-external ga_google_analytics_traffic --connector ga_google_analytics_files \
  --path traffic --data-format csv --primary-key date,sessiondefaultchannelgroup,country --no-statistics
```
