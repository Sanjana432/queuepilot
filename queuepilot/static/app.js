const byId = id => document.getElementById(id);
const form = byId("settings");
const status = byId("status");
const chart = byId("chart");
const context = chart.getContext("2d");
const period = byId("period");
const run = byId("run");
const download = byId("download");

const defaults = { baseline: [2, 2, 2, 2], candidate: [1, 3, 3, 1] };
const fixedPresets = { midday: defaults.candidate, extra: [2, 3, 3, 2] };
const shifts = ["09:00–11:00", "11:00–13:00", "13:00–15:00", "15:00–17:00"];
const scenarios = {
  semester: ["Semester rush", "Midday walk-ins peak during semester setup."],
  quiet: ["Quiet day", "Lower walk-in volume, with a smaller midday peak."],
  outage: ["Campus outage", "More walk-ins and a larger share of long support tickets."],
};
const display = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const metricRows = [
  ["served", "Walk-ins served", "", 1],
  ["sla_rate", "Within wait target", "%", 1],
  ["p90_wait", "P90 wait", " min", -1],
  ["mean_wait", "Average wait", " min", -1],
  ["left", "Left before service", "", -1],
  ["closed", "Waiting at closing", "", -1],
  ["staff_hours", "Scheduled staff-hours", "", 0],
  ["cost", "Scheduled labor cost", "", 0],
];

const counters = { baseline: [], candidate: [] };
let report;
let submittedConfig;
let busy = false;

function create(tag, value = "", cssClass) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (cssClass) node.className = cssClass;
  return node;
}

function setText(id, value) {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
}

function buildCounter(plan, index, shift) {
  const cell = create("td");
  const group = create("div", "", "counter");
  const name = (plan === "baseline" ? "Baseline" : "Candidate") + " counters, " + shift.replace("–", " to ");
  const input = create("input", "", "counter-value " + plan);
  input.type = "number";
  input.required = true;
  input.min = "0";
  input.max = "12";
  input.step = "1";
  input.value = defaults[plan][index];
  input.setAttribute("aria-label", name);
  const change = (glyph, direction, label) => {
    const button = create("button", glyph);
    button.type = "button";
    button.setAttribute("aria-label", label + " " + name.toLowerCase());
    button.addEventListener("click", () => {
      input.value = (input.valueAsNumber || 0) + direction;
      updateSetup();
      if (button.disabled) input.focus();
    });
    return button;
  };
  const minus = change("−", -1, "Decrease");
  const plus = change("+", 1, "Increase");
  counters[plan].push({ input, minus, plus });
  group.append(minus, input, plus);
  cell.append(group);
  return cell;
}

for (const [index, shift] of shifts.entries()) {
  const row = create("tr");
  const name = create("th", shift);
  name.scope = "row";
  row.append(name, buildCounter("baseline", index, shift), buildCounter("candidate", index, shift));
  byId("shift-inputs").append(row);
}

function planValues(plan) {
  return counters[plan].map(({ input }) => input.valueAsNumber);
}

function setPlan(plan, values) {
  counters[plan].forEach(({ input }, index) => { input.value = values[index]; });
}

function readConfig() {
  return {
    scenario: byId("scenario").value,
    seed: byId("seed").valueAsNumber,
    sla_minutes: byId("sla").valueAsNumber,
    baseline: planValues("baseline"),
    candidate: planValues("candidate"),
  };
}

function isDirty() {
  return !!report && submittedConfig !== JSON.stringify(readConfig());
}

function showFreshness() {
  const dirty = isDirty();
  byId("stale-note").hidden = !dirty;
  setText("status", dirty ? "Changes ready. Compare again to update results." : "Results are up to date.");
}

function updateSetup() {
  setText("workload-note", scenarios[byId("scenario").value][1]);
  let valid = true;
  for (const plan of Object.values(counters)) {
    for (const { input, minus, plus } of plan) {
      valid &&= input.validity.valid;
      minus.disabled = !Number.isFinite(input.valueAsNumber) || input.valueAsNumber <= 0;
      plus.disabled = Number.isFinite(input.valueAsNumber) && input.valueAsNumber >= 12;
    }
  }
  const budget = byId("staffing-budget");
  const before = planValues("baseline").reduce((sum, value) => sum + value * 2, 0);
  const after = planValues("candidate").reduce((sum, value) => sum + value * 2, 0);
  budget.dataset.state = !valid ? "invalid" : before === after ? "same" : "difference";
  if (!valid) {
    setText("budget-title", "Enter 0–12 counters in every shift");
    setText("budget-value", "");
  } else if (before === after) {
    setText("budget-title", "Same scheduled hours");
    setText("budget-value", before + " staff-hours per plan");
  } else {
    setText("budget-title", after > before ? "Candidate adds staff time" : "Candidate uses less staff time");
    setText("budget-value", before + " h baseline · " + after + " h candidate");
  }
  if (!busy && report) {
    status.dataset.error = "false";
    showFreshness();
  }
}

function formatted(key, value, unit, delta = false) {
  if (value === null) return "—";
  const sign = delta && value > 0 ? "+" : "";
  if (key === "cost") return sign + money.format(value);
  const suffix = delta && unit === "%" ? " pp" : unit;
  return sign + display.format(value) + suffix;
}

function directionFor(change, direction) {
  if (!change || !direction) return "flat";
  return change * direction > 0 ? "better" : "worse";
}

function outcomeInsight() {
  const { delta, sla_minutes: target } = report;
  if (report.baseline.arrivals === 0) return "No walk-ins on this modeled day. Try another workload or replay seed.";
  const count = Math.abs(delta.served);
  const rate = display.format(Math.abs(delta.sla_rate));
  const volume = delta.served === 0 ? "serves the same number of walk-ins" :
    "serves " + count + (delta.served > 0 ? " more" : " fewer") + (count === 1 ? " walk-in" : " walk-ins");
  const within = delta.sla_rate === 0 ? "the share served within " + target + " minutes is unchanged" :
    "the share served within " + target + " minutes " + (delta.sla_rate > 0 ? "rises " : "falls ") + rate + " percentage points";
  const tradeoff = delta.served !== 0 && delta.sla_rate !== 0 && Math.sign(delta.served) !== Math.sign(delta.sla_rate);
  const hours = delta.staff_hours === 0 ? "At the same scheduled hours, the candidate " :
    "With " + Math.abs(delta.staff_hours) + (delta.staff_hours > 0 ? " more" : " fewer") + " scheduled staff-hours, the candidate ";
  return hours + volume + (tradeoff ? ", but " : " and ") + within + ".";
}

function renderSummary() {
  const arrivals = report.baseline.arrivals;
  setText("result-context", scenarios[report.scenario][0] + " · " + arrivals + " walk-ins · seed " + report.seed);
  setText("result-insight", outcomeInsight());
  const highlights = byId("highlights");
  highlights.replaceChildren();
  for (const [key, label, unit, direction] of metricRows.slice(0, 3)) {
    const container = create("div", "", "metric");
    const before = formatted(key, report.baseline[key], unit);
    const after = formatted(key, report.candidate[key], unit);
    const pair = create("dd", "", "metric-pair");
    pair.setAttribute("aria-label", "Baseline " + before + ", candidate " + after);
    pair.append(create("span", before + " →"), create("strong", after));
    const difference = report.delta[key];
    const delta = create("dd", difference === null ? "No comparison" : difference === 0 ? "No change" :
      formatted(key, difference, unit, true), "change");
    delta.dataset.direction = directionFor(difference, direction);
    container.append(create("dt", label), pair, delta);
    highlights.append(container);
  }
}

function windowLabel(index) {
  const slots = report.baseline.slots;
  return slots[index].time + "–" + (slots[index + 1]?.time || "17:00");
}

function renderData() {
  const table = byId("metrics");
  table.replaceChildren();
  for (const [key, label, unit, direction] of metricRows) {
    const row = create("tr");
    const title = create("th", label);
    title.scope = "row";
    const change = report.delta[key];
    const delta = create("td", formatted(key, change, unit, true), "change");
    delta.dataset.direction = directionFor(change, direction);
    row.append(title, create("td", formatted(key, report.baseline[key], unit)),
      create("td", formatted(key, report.candidate[key], unit)), delta);
    table.append(row);
  }
  const slots = byId("buckets");
  slots.replaceChildren();
  period.replaceChildren();
  let busiest = 0;
  report.baseline.slots.forEach((slot, index) => {
    const row = create("tr");
    const title = create("th", windowLabel(index));
    title.scope = "row";
    row.append(title, create("td", slot.arrivals), create("td", formatted("p90_wait", slot.p90_wait, "")),
      create("td", formatted("p90_wait", report.candidate.slots[index].p90_wait, "")));
    slots.append(row);
    const option = create("option", windowLabel(index));
    option.value = index;
    period.append(option);
    if (slot.arrivals > report.baseline.slots[busiest].arrivals) busiest = index;
  });
  period.value = busiest;
}

function inspect() {
  const index = Number(period.value);
  const baseline = report.baseline.slots[index];
  const candidate = report.candidate.slots[index];
  setText("period-result", baseline.arrivals + (baseline.arrivals === 1 ? " walk-in · " : " walk-ins · ") +
    "served " + baseline.served + " → " + candidate.served + " · within target " + baseline.within_sla + " → " + candidate.within_sla);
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
  const left = width < 350 ? 29 : 38;
  const right = width - 12;
  const top = 22;
  const bottom = height - 66;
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

  const selected = Number(period.value);
  context.fillStyle = "#36594e";
  context.fillRect(x(selected) - span / 2, top, span, height - top - 13);
  context.font = "11px monospace";
  context.textBaseline = "middle";
  context.fillStyle = "#d3e0d2";
  context.textAlign = "left";
  context.fillText("min", 0, 11);
  context.textAlign = "right";
  const step = limit > 50 ? 20 : 10;
  for (let value = 0; value <= limit; value += step) {
    const tickY = y(value);
    stroke("#557368", left, tickY, right, tickY);
    context.fillText(value, left - 7, tickY);
  }

  context.setLineDash([4, 4]);
  stroke("#dbbc73", left, y(report.sla_minutes), right, y(report.sla_minutes));
  context.setLineDash([]);
  for (const [series, color] of [[before, "#bddd9f"], [after, "#e3bfef"]]) {
    let last = null;
    context.lineWidth = 2.25;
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
      context.arc(...point, i === selected ? 4 : 2.6, 0, 2 * Math.PI);
      context.fill();
      last = point;
    });
  }
  context.lineWidth = 1;
  const highest = Math.max(1, ...before.map(s => s.arrivals));
  context.textAlign = "left";
  context.fillStyle = "#d3e0d2";
  context.fillText("Walk-ins", left, bottom + 11);
  const bars = bottom + 48;
  before.forEach((slot, i) => {
    const barHeight = slot.arrivals * 26 / highest;
    const barWidth = Math.max(1, span - 5);
    context.fillStyle = i === selected ? "#bddd9f" : "#739b83";
    context.fillRect(x(i) - barWidth / 2, bars - barHeight, barWidth, barHeight);
    const interval = width < 470 ? 4 : 2;
    if (i % interval === 0) {
      context.fillStyle = "#d3e0d2";
      context.textAlign = "center";
      context.fillText(slot.time, x(i), bars + 10);
    }
  });
}

async function compare(event) {
  event?.preventDefault();
  if (busy) return;
  busy = true;
  run.disabled = true;
  byId("results").setAttribute("aria-busy", "true");
  status.textContent = "Replaying the same walk-ins…";
  status.dataset.error = "false";
  const body = JSON.stringify(readConfig());
  try {
    const response = await fetch("/api/compare", {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Comparison failed.");
    report = data;
    submittedConfig = body;
    renderSummary();
    renderData();
    byId("results").hidden = false;
    byId("results-link").hidden = false;
    download.disabled = false;
    inspect();
    showFreshness();
  } catch (error) {
    status.textContent = error.message;
    status.dataset.error = "true";
  } finally {
    busy = false;
    run.disabled = false;
    byId("results").setAttribute("aria-busy", "false");
  }
}

byId("reset").addEventListener("click", () => {
  setPlan("baseline", defaults.baseline);
  setPlan("candidate", defaults.candidate);
  updateSetup();
});
for (const button of document.querySelectorAll(".preset")) {
  button.addEventListener("click", () => {
    if (button.dataset.plan === "match") {
      const baseline = counters.baseline.find(({ input }) => !input.validity.valid);
      if (baseline) {
        baseline.input.reportValidity();
        return;
      }
      setPlan("candidate", planValues("baseline"));
    } else {
      setPlan("candidate", fixedPresets[button.dataset.plan]);
    }
    updateSetup();
  });
}
download.addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const link = create("a");
  link.href = url;
  link.download = "queuepilot-comparison.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
form.addEventListener("invalid", event => {
  if (event.target.id === "seed") event.target.closest("details").open = true;
}, true);
form.addEventListener("input", updateSetup);
form.addEventListener("submit", compare);
period.addEventListener("change", inspect);
new ResizeObserver(draw).observe(chart);
updateSetup();
compare();
