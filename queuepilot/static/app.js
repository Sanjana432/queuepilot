const byId = id => document.getElementById(id);
const form = byId("settings");
const status = byId("status");
const chart = byId("chart");
const context = chart.getContext("2d");
let report;

const display = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const metricRows = [
  ["served", "Tickets served", "", 1],
  ["sla_rate", "Within wait target", "%", 1],
  ["p90_wait", "P90 wait", " min", -1],
  ["mean_wait", "Mean wait", " min", -1],
  ["left", "Left before service", "", -1],
  ["closed", "Waiting at closing", "", -1],
  ["staff_hours", "Scheduled staff-hours", "", 0],
  ["cost", "Scheduled labor cost", "", 0],
];

function create(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

function formatted(key, value, unit, delta = false) {
  if (value === null) return "—";
  if (key === "cost") return (delta && value > 0 ? "+" : "") + money.format(value);
  const suffix = delta && unit === "%" ? " pp" : unit;
  return (delta && value > 0 ? "+" : "") + display.format(value) + suffix;
}

function render() {
  byId("arrival-count").textContent = report.baseline.arrivals + " ARRIVALS";
  const table = byId("metrics");
  table.replaceChildren();
  for (const [key, label, unit, direction] of metricRows) {
    const row = create("tr", "");
    const title = create("th", label);
    title.scope = "row";
    const change = report.delta[key];
    const delta = create("td", formatted(key, change, unit, true));
    delta.className = "change";
    if (change && direction) delta.dataset.direction = change * direction > 0 ? "better" : "worse";
    row.append(title, create("td", formatted(key, report.baseline[key], unit)),
      create("td", formatted(key, report.candidate[key], unit)), delta);
    table.append(row);
  }

  const slots = byId("buckets");
  slots.replaceChildren();
  report.baseline.slots.forEach((slot, i) => {
    const row = create("tr", "");
    const title = create("th", slot.time);
    title.scope = "row";
    row.append(title, create("td", slot.arrivals), create("td", formatted("p90_wait", slot.p90_wait, "")),
      create("td", formatted("p90_wait", report.candidate.slots[i].p90_wait, "")));
    slots.append(row);
  });
  byId("outcomes").hidden = false;
  byId("data").hidden = false;
  byId("download").disabled = false;
  draw();
}

function draw() {
  if (!report || !context) return;
  const width = chart.clientWidth;
  const height = chart.clientHeight;
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  chart.width = Math.round(width * scale);
  chart.height = Math.round(height * scale);
  context.scale(scale, scale);

  const before = report.baseline.slots;
  const after = report.candidate.slots;
  const left = width < 365 ? 32 : 40;
  const right = width - 12;
  const top = 27;
  const bottom = height - 72;
  const span = (right - left) / before.length;
  const limit = Math.ceil(Math.max(report.sla_minutes, ...before.map(s => s.p90_wait ?? 0),
    ...after.map(s => s.p90_wait ?? 0)) / 10) * 10;

  const x = i => left + (i + .5) * span;
  const y = value => bottom - value * (bottom - top) / limit;
  const stroke = (color, fromX, fromY, toX, toY) => {
    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(fromX, fromY);
    context.lineTo(toX, toY);
    context.stroke();
  };

  context.font = "11px monospace";
  context.textBaseline = "middle";
  context.fillStyle = "#c4cdbb";
  context.textAlign = "left";
  context.fillText("min", 0, 13);
  context.textAlign = "right";
  const step = limit > 50 ? 20 : 10;
  for (let value = 0; value <= limit; value += step) {
    const tickY = y(value);
    stroke("#486559", left, tickY, right, tickY);
    context.fillText(value, left - 7, tickY);
  }

  context.setLineDash([4, 4]);
  stroke("#bdc7b1", left, y(report.sla_minutes), right, y(report.sla_minutes));
  context.setLineDash([]);
  for (const [series, color] of [[before, "#ffd370"], [after, "#77dfc7"]]) {
    let last = null;
    context.lineWidth = 2.5;
    series.forEach((slot, i) => {
      const wait = slot.p90_wait;
      if (wait === null) {
        last = null;
        return;
      }
      const point = [x(i), y(wait)];
      if (last) stroke(color, ...last, ...point);
      context.fillStyle = color;
      context.beginPath();
      context.arc(...point, 2.8, 0, 2 * Math.PI);
      context.fill();
      last = point;
    });
  }
  context.lineWidth = 1;
  const highest = Math.max(1, ...before.map(s => s.arrivals));
  context.textAlign = "left";
  context.fillStyle = "#c4cdbb";
  context.fillText("Half-hour arrivals", left, bottom + 12);
  const bars = bottom + 55;
  before.forEach((slot, i) => {
    const barHeight = slot.arrivals * 32 / highest;
    const barWidth = Math.max(1, span - 4);
    context.fillStyle = "#668b72";
    context.fillRect(x(i) - barWidth / 2, bars - barHeight, barWidth, barHeight);
    const interval = width < 480 ? 4 : 2;
    if (i % interval === 0) {
      context.fillStyle = "#c4cdbb";
      context.textAlign = "center";
      context.fillText(slot.time.slice(0, 2) + "h", x(i), bars + 10);
    }
  });
}

async function compare(event) {
  event?.preventDefault();
  const run = byId("run");
  run.disabled = true;
  status.textContent = "Replaying the same walk-ins…";
  status.dataset.error = false;
  const plan = side => Array.from(document.querySelectorAll("." + side), node => node.valueAsNumber);
  const config = {
    scenario: byId("scenario").value,
    seed: byId("seed").valueAsNumber,
    sla_minutes: byId("sla").valueAsNumber,
    baseline: plan("baseline"),
    candidate: plan("candidate"),
  };
  try {
    const response = await fetch("/api/compare", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(config),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Comparison failed.");
    report = data;
    render();
    status.textContent = "Paired replay complete · seed " + report.seed;
  } catch (error) {
    status.textContent = error.message;
    status.dataset.error = true;
  } finally {
    run.disabled = false;
  }
}

byId("download").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const link = create("a", "");
  link.href = url;
  link.download = "queuepilot-comparison.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

form.addEventListener("submit", compare);
new ResizeObserver(draw).observe(chart);
compare();
