import { monthlyTopGames, monthlyTopRivals, rivalYears } from "./game-stats.js";

const el = (id) => document.getElementById(id);
function node(tag, className = "", text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function svgNode(tag, attributes = {}, text) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

function drawGames(months) {
  const container = el("monthly-games-chart");
  const legend = el("monthly-games-legend");
  const detail = el("monthly-games-detail");
  container.replaceChildren(); legend.replaceChildren(); detail.replaceChildren();
  if (!months.length) {
    container.append(node("p", "subtle", "No dated tables from June 2025 onward are available yet."));
    return;
  }
  const names = [...new Set(months.flatMap((month) => month.games.map((game) => game.name)))]
    .sort((a, b) => a.localeCompare(b));
  const colors = new Map(names.map((name, index) => [name, `hsl(${(index * 137.508) % 360} 55% 40%)`]));
  const left = 44, top = 14, height = 220, bottom = top + height;
  const step = Math.max(68, (620 - left - 12) / months.length);
  const width = left + months.length * step + 12;
  const highest = Math.max(...months.map((month) => month.games.reduce((sum, game) => sum + game.count, 0)));
  const increment = Math.max(1, Math.ceil(highest / 4));
  const maximum = increment * 4;
  const svg = svgNode("svg", {
    viewBox: `0 0 ${width} ${bottom + 35}`, width, height: bottom + 35,
    role: "img", "aria-label": "Stacked bars showing the two most-played games in each month. The data table below provides exact counts.",
  });
  for (let tick = 0; tick <= maximum; tick += increment) {
    const y = bottom - tick / maximum * height;
    svg.append(svgNode("line", { x1: left, y1: y, x2: width - 8, y2: y, stroke: "#e5ded2" }));
    svg.append(svgNode("text", { x: left - 8, y: y + 4, "text-anchor": "end", class: "chart-text" }, String(tick)));
  }
  months.forEach((month, index) => {
    const x = left + index * step + (step - 38) / 2;
    let stacked = 0;
    for (const game of month.games) {
      const barHeight = game.count / maximum * height;
      const bar = svgNode("rect", {
        x, y: bottom - (stacked + game.count) / maximum * height,
        width: 38, height: barHeight, fill: colors.get(game.name),
      });
      bar.append(svgNode("title", {}, `${month.month} · ${game.name}: ${game.count} ${game.count === 1 ? "table" : "tables"}`));
      svg.append(bar);
      stacked += game.count;
    }
    svg.append(svgNode("text", { x: x + 19, y: bottom + 20, "text-anchor": "middle", class: "chart-text" }, month.month));
  });
  container.append(svg);
  for (const name of names) {
    const item = node("span", "chart-key");
    const swatch = node("span", "chart-swatch");
    swatch.style.backgroundColor = colors.get(name);
    item.append(swatch, node("span", "", name));
    legend.append(item);
  }
  const details = node("details");
  details.append(node("summary", "", "View exact monthly game counts"));
  const wrapper = node("div", "table-wrap");
  const table = node("table", "data-table");
  const head = node("thead"), header = node("tr");
  for (const label of ["Month", "First game", "Tables", "Second game", "Tables"]) header.append(node("th", "", label));
  head.append(header);
  const body = node("tbody");
  for (const month of months) {
    const row = node("tr");
    for (const value of [month.month, month.games[0]?.name || "—", month.games[0]?.count ?? "—", month.games[1]?.name || "—", month.games[1]?.count ?? "—"]) {
      row.append(node("td", "", String(value)));
    }
    body.append(row);
  }
  table.append(head, body); wrapper.append(table); details.append(wrapper); detail.append(details);
}

export function setupGameStats(getLibrary) {
  el("stats-page").innerHTML = `
    <h2>Game Stats</h2>
    <section class="card stats-section" aria-labelledby="monthly-games-heading">
      <h3 id="monthly-games-heading">Top two games by month</h3>
      <p class="subtle">Since June 2025. Each stacked bar shows only that month's top two games, not all games played. Ties are alphabetical; empty months have no bar.</p>
      <div class="chart-axis-label">Tables played</div>
      <div id="monthly-games-chart" class="chart-scroll"></div>
      <div id="monthly-games-legend" class="chart-legend" aria-label="Game colors"></div>
      <div id="monthly-games-detail"></div>
    </section>
    <section class="card stats-section" aria-labelledby="monthly-rivals-heading">
      <h3 id="monthly-rivals-heading">Top three rivals by month</h3>
      <p class="subtle">Shared recorded tables in each month. Ties are alphabetical; months without recorded rivals are shown.</p>
      <label for="rival-year">Year</label>
      <select id="rival-year"></select>
      <div id="monthly-rivals" class="rival-months"></div>
    </section>
    <p class="subtle">Both views use dated imported tables, not BGA lifetime totals. Undated tables are excluded.</p>`;
  let chosenYear = "";
  function drawRivals() {
    const year = el("rival-year").value;
    const container = el("monthly-rivals");
    container.replaceChildren();
    if (!year) {
      container.append(node("p", "subtle", "Import dated tables to see monthly rivals."));
      return;
    }
    for (const month of monthlyTopRivals(getLibrary(), year)) {
      const card = node("section", "rival-month");
      const label = new Date(Date.UTC(Number(year), Number(month.month.slice(5)) - 1, 1))
        .toLocaleString(undefined, { month: "long", timeZone: "UTC" });
      card.append(node("h4", "", label));
      if (!month.rivals.length) {
        card.append(node("p", "subtle", "No recorded rivals."));
      } else {
        const list = node("ol", "rival-list");
        for (const rival of month.rivals) {
          const item = node("li");
          item.append(node("span", "rival-name", rival.name), node("span", "rival-count", `${rival.count} ${rival.count === 1 ? "table" : "tables"}`));
          list.append(item);
        }
        card.append(list);
      }
      container.append(card);
    }
  }
  el("rival-year").addEventListener("change", (event) => {
    chosenYear = event.target.value;
    drawRivals();
  });
  function render() {
    const library = getLibrary();
    drawGames(monthlyTopGames(library));
    const select = el("rival-year");
    const years = rivalYears(library);
    select.replaceChildren();
    if (!years.length) {
      select.add(new Option("No dated tables", ""));
      select.disabled = true;
    } else {
      for (const year of years) select.add(new Option(year, year));
      select.disabled = false;
      select.value = years.includes(chosenYear) ? chosenYear : years[0];
    }
    drawRivals();
  }
  return { render };
}
