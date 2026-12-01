// No build step and no CDN. Every URL is relative so the Hopsworks proxy mount works.
// Charts are Chart.js (static/vendor/), styled once by static/chart-theme.js.

const { Chart } = window;
const count = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const percent = (value) => `${(value * 100).toFixed(value < 0.01 && value > 0 ? 2 : 1)}%`;
const dayFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const monthFmt = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric", timeZone: "UTC" });

async function getJSON(path) {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || `${response.status} ${response.statusText}`);
  }
  return response.json();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setStat(id, value) {
  const node = document.getElementById(id);
  node.textContent = count.format(value);
  node.title = count.format(value);
}

function shareBar(share) {
  const fill = el("div", "fill");
  fill.style.width = `${Math.max(share * 100, share > 0 ? 1 : 0)}%`;
  const track = el("div", "track");
  track.append(fill);
  const bar = el("div", "bar");
  bar.append(track, el("span", "num", percent(share)));
  return bar;
}

function fillTable(id, key, rows) {
  const body = document.querySelector(`#${id} tbody`);
  if (!rows.length) {
    const td = el("td", "empty", "No traffic in this period.");
    td.colSpan = 4;
    const tr = el("tr");
    tr.append(td);
    body.replaceChildren(tr);
    return;
  }
  body.replaceChildren(
    ...rows.map((r) => {
      const tr = el("tr");
      const share = el("td");
      share.append(shareBar(r.share));
      tr.append(
        el("td", "id", r[key]),
        share,
        el("td", "num", count.format(r.sessions)),
        el("td", "num", count.format(r.conversions)),
      );
      return tr;
    }),
  );
}

let chart;
let lastData;
function drawSeries(data) {
  lastData = data;
  const canvas = document.getElementById("series");
  const fmt = data.step === "day" ? dayFmt : monthFmt;
  const labels = data.series.map((p) => fmt.format(new Date(p.period)));
  const values = data.series.map((p) => p.sessions);
  const type = data.step === "day" ? "line" : "bar";
  if (chart && chart.config.type !== type) {
    chart.destroy();
    chart = null;
  }
  const dataset = { label: "Sessions", data: values, fill: true };
  if (chart) {
    chart.data = { labels, datasets: [dataset] };
    chart.update();
  } else {
    chart = new Chart(canvas, {
      type,
      data: { labels, datasets: [dataset] },
      options: {
        scales: {
          y: {
            beginAtZero: true,
            title: { display: true, text: "Sessions" },
            ticks: { callback: (v) => compact.format(v) },
          },
        },
        plugins: { tooltip: { callbacks: { label: (c) => `${count.format(c.parsed.y)} sessions` } } },
      },
    });
  }
}

const select = document.getElementById("range");
const results = new Map();
async function fetchStats(range) {
  if (!results.has(range)) results.set(range, getJSON(`api/stats?range=${encodeURIComponent(range)}`));
  try {
    return await results.get(range);
  } catch (error) {
    results.delete(range);
    throw error;
  }
}
async function load() {
  const busy = document.querySelectorAll("#view-traffic, #period");
  busy.forEach((n) => n.setAttribute("aria-busy", "true"));
  try {
    const data = await fetchStats(select.value);
    document.querySelector("#view-traffic .error")?.remove();
    if (data.empty) throw new Error("The property has no traffic yet.");
    document.getElementById("period").textContent =
      `Google Analytics, ${dayFmt.format(new Date(data.from))} to ${dayFmt.format(new Date(data.to))} ${new Date(data.to).getUTCFullYear()}`;
    setStat("sessions", data.totals.sessions);
    setStat("users", data.totals.users);
    setStat("conversions", data.totals.conversions);
    setStat("countries", data.totals.countries);
    drawSeries(data);
    fillTable("channels", "channel", data.channels);
    fillTable("countries-table", "country", data.countries);
  } catch (error) {
    const main = document.getElementById("view-traffic");
    main.querySelector(".error")?.remove();
    main.prepend(el("div", "error", `Could not load: ${error.message}`));
  } finally {
    busy.forEach((n) => n.removeAttribute("aria-busy"));
  }
}

select.addEventListener("change", load);
document.getElementById("filter").addEventListener("submit", (e) => e.preventDefault());
load();

// Two views in one page: switching is a hash change, so nothing reloads.
const views = {
  traffic: { main: document.getElementById("view-traffic"), nav: document.getElementById("nav-traffic") },
  about: { main: document.getElementById("view-about"), nav: document.getElementById("nav-about") },
};
function show() {
  const name = location.hash === "#about" ? "about" : "traffic";
  for (const [key, view] of Object.entries(views)) {
    view.main.hidden = key !== name;
    if (key === name) view.nav.setAttribute("aria-current", "page");
    else view.nav.removeAttribute("aria-current");
  }
  document.getElementById("filter").hidden = name === "about";
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", show);
show();
// Warm the other periods once the first one has drawn, so changing the period is instant.
window.addEventListener("load", () => {
  setTimeout(() => ["365", "90", "30"].forEach((r) => fetchStats(r).catch(() => {})), 500);
});

// Dark mode switch: the choice is saved in the browser; charts are redrawn in the new colours.
const themeButton = document.getElementById("theme");
function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  themeButton.setAttribute("aria-checked", String(dark));
  window.hopsChart.setTheme(dark);
  if (chart) {
    chart.destroy();
    chart = null;
    if (lastData) drawSeries(lastData);
  }
}
themeButton.addEventListener("click", () => {
  const dark = themeButton.getAttribute("aria-checked") !== "true";
  localStorage.setItem("theme", dark ? "dark" : "light");
  applyTheme(dark);
});
applyTheme(document.documentElement.dataset.theme === "dark");
