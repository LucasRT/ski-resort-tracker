# Ski Resort Tracker

Snow report, forecast, lift ticket prices, nearby Hyatt, Hilton, Marriott and IHG hotels, and recent Reddit or X posts for the mountains you pick.

The page is on GitHub Pages: https://lucasrt.github.io/ski-resort-tracker/

A GitHub Actions job (`.github/workflows/refresh.yml`) runs every 3 hours, writes `site/data/latest.json` and publishes the page. To refresh now, open **Actions > Refresh and publish > Run workflow**. If a source fails, the page keeps its last good data and says so.

## Where the data comes from

| Part | Source | Refreshed | Key |
|---|---|---|---|
| Snow report | OnTheSnow | every run | none |
| Forecast | Open-Meteo, or the National Weather Service if it refuses | every run | none |
| Weather alerts | National Weather Service | every run | none |
| Lift tickets | OnTheSnow list prices. The price for a date is only in the resort's shop | daily | none |
| Hotels and distance | Overture Maps, saved in `config/hotels.json` | when you rebuild it | none |
| Hotel prices | Google Hotels through SerpApi, for the 7 nights starting a week out | weekly | `SERPAPI_KEY` |
| Reddit posts | Google results for reddit.com, past month, through SerpApi | daily | `SERPAPI_KEY` |
| X posts | X API recent search | daily | `X_BEARER_TOKEN` (paid per post read) |

Add keys under **Settings > Secrets and variables > Actions**. Never commit them: this repository is public.

Three mountains use about 145 SerpApi searches a month; the free plan had 250 in December 2026. Each extra mountain adds about 50.

## Add a mountain

1. Add an entry to `config/mountains.json`. `onTheSnow` is the path of its page on onthesnow.com.
2. Run `pip install pyarrow && python3 scripts/build-hotels.py`.
3. Push. The job does the rest. The weather sources used here cover the United States.

## Run it locally

Needs Node 22 or later: `npm run collect`, then `npm run serve` and open http://localhost:8080. Tests: `npm test`.
