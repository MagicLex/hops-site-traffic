# ruff: noqa: INP001
"""Site traffic.

A small public site of one page with two views, Traffic and About (switched in the
browser with no reload). The Traffic view shows the traffic of a Google Analytics 4 property: sessions,
active users and conversions, sessions over time, sessions by channel and the top
countries. A range selector (all time, last 365, 90 or 30 days, counted back from the
latest day with data) filters every figure. Reads the external feature group
ga_google_analytics_traffic (the property's daily traffic report, loaded by the
google_analytics data source) through the SDK, caches it in memory for CACHE_SECONDS and
aggregates it with pandas. One route, /api/stats, returns every figure for a range. The about page
(the About view of index.html) explains the metrics, the data path and its freshness.

A custom Hopsworks app: one process serving a JSON API under /api and a static
JavaScript UI, bound to 0.0.0.0:$APP_PORT, with /health for the readiness probe.
The UI calls the API with relative URLs, so the Hopsworks proxy mount works.
"""

from __future__ import annotations

import os
import threading
import time
from pathlib import Path

import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

STATIC = Path(__file__).resolve().parent / "static"
FEATURE_GROUP = {"name": "ga_google_analytics_traffic", "version": 1}
CACHE_SECONDS = 600
RANGES = {"all": None, "365": 365, "90": 90, "30": 30}
TOP_COUNTRIES = 10
DAILY_UP_TO_DAYS = 90

app = FastAPI(title="Site traffic", docs_url=None, redoc_url=None)
app.mount("/static", StaticFiles(directory=STATIC), name="static")
_cache: dict = {"until": 0.0, "df": None, "loading": False}
_lock = threading.Lock()


def _load() -> pd.DataFrame:
    # Deferred so the app starts and answers /health before the SDK connects.
    import hopsworks

    fs = hopsworks.login().get_feature_store()
    fg = fs.get_external_feature_group(FEATURE_GROUP["name"], FEATURE_GROUP["version"])
    df = fg.read()
    df["date"] = pd.to_datetime(df["date"])
    return df.rename(
        columns={"sessiondefaultchannelgroup": "channel", "activeusers": "users"}
    )


def _refresh() -> None:
    try:
        df = _load()
        with _lock:
            _cache["df"], _cache["until"] = df, time.monotonic() + CACHE_SECONDS
    finally:
        with _lock:
            _cache["loading"] = False


def _start_refresh() -> None:
    with _lock:
        if _cache["loading"]:
            return
        _cache["loading"] = True
    threading.Thread(target=_refresh, daemon=True).start()


def _traffic() -> pd.DataFrame:
    """The cached table. A stale copy is served while a background thread rereads it."""
    with _lock:
        df, fresh = _cache["df"], _cache["until"] > time.monotonic()
    if df is None:
        _refresh_blocking()
        return _cache["df"]
    if not fresh:
        _start_refresh()
    return df


def _refresh_blocking() -> None:
    with _lock:
        if _cache["df"] is not None:
            return
    _refresh()


@app.on_event("startup")
def warm() -> None:
    """Read the table at start, so the first visitor does not wait for it."""
    _start_refresh()


@app.get("/health")
def health() -> dict:
    """Readiness: the process serves; the data is read by the API route."""
    return {"status": "ok"}


@app.get("/")
def index() -> FileResponse:
    """The UI."""
    return FileResponse(STATIC / "index.html")


@app.get("/api/stats")
def stats(range: str = Query("all")) -> dict:  # noqa: A002
    """Totals, sessions over time, channels and top countries for a range."""
    if range not in RANGES:
        raise HTTPException(
            status_code=400, detail=f"range must be one of {', '.join(RANGES)}"
        )
    df = _traffic()
    if df.empty:
        return {"empty": True}
    last = df["date"].max()
    days = RANGES[range]
    if days:
        df = df[df["date"] > last - pd.Timedelta(days=days)]
    first = df["date"].min()
    step = "D" if days and days <= DAILY_UP_TO_DAYS else "M"
    series = df.groupby(df["date"].dt.to_period(step))[
        ["sessions", "users", "conversions"]
    ].sum()
    total = int(df["sessions"].sum())
    channels = (
        df.groupby("channel")[["sessions", "conversions"]]
        .sum()
        .sort_values("sessions", ascending=False)
    )
    countries = (
        df.groupby("country")[["sessions", "conversions"]]
        .sum()
        .sort_values("sessions", ascending=False)
        .head(TOP_COUNTRIES)
    )
    return {
        "empty": False,
        "from": str(first.date()),
        "to": str(last.date()),
        "step": "day" if step == "D" else "month",
        "totals": {
            "sessions": total,
            "users": int(df["users"].sum()),
            "conversions": int(df["conversions"].sum()),
            "countries": int(df["country"].nunique()),
        },
        "series": [
            {"period": str(p.start_time.date()), "sessions": int(r.sessions)}
            for p, r in series.iterrows()
        ],
        "channels": [
            {
                "channel": c,
                "sessions": int(r.sessions),
                "conversions": int(r.conversions),
                "share": r.sessions / total if total else 0,
            }
            for c, r in channels.iterrows()
        ],
        "countries": [
            {
                "country": c,
                "sessions": int(r.sessions),
                "conversions": int(r.conversions),
                "share": r.sessions / total if total else 0,
            }
            for c, r in countries.iterrows()
        ],
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("APP_PORT", "8080")))
