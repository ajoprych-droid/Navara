// Tests for Navara Fuel Coach. Run from the repo folder:
//   npm install --no-save jsdom@24 && node tests/check.mjs [path/to/drive.csv]
// Loads index.html in a headless DOM, runs the real analysis code, and checks the results.
import { JSDOM } from "jsdom";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = process.env.NAVARA_HTML || path.join(here, "..", "index.html");
const html = fs.readFileSync(htmlPath, "utf8");
console.log("Testing " + htmlPath);
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join("\n;\n");
const csvPath = process.argv[2];

const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url: "https://ajoprych-droid.github.io/Navara/" });
const w = dom.window;
w.Chart = function () { this.destroy = () => {}; };
w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// The page's code sits inside one (function(){ ... })() wrapper, so expose its functions from inside it
const hook = 'window.__t={toSeries:(...a)=>toSeries(...a), analyze:(...a)=>analyze(...a), sanitiseSeries:(...a)=>sanitiseSeries(...a), makeSample:()=>makeSample(), load:(...a)=>load(...a), run:()=>run(), get state(){return state}, parseCSV:(...a)=>parseCSV(...a)};';
const wrapped = scripts.replace("(function(){", "(function(){ " + hook);
w.eval(wrapped);
const T = w.__t;
if (!T) { console.log("could not load the page code"); process.exit(1); }

let pass = 0, fail = 0;
const ok = (name, cond, info = "") => {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (info ? "  (" + info + ")" : "")); }
};
const section = t => console.log("\n" + t);

// Build a synthetic series for the checks
function synth(rows) {
  const s = { t: [], speed: [], lat: [], lon: [], alt: [], rpm: [], load: [], coolant: [], throttle: [], maf: [], fuel: [], map: [], intake: [], rail: [], lambda: [], baro: [] };
  rows.forEach(r => { s.t.push(r.t); s.speed.push(r.v ?? 0); s.lat.push(r.la ?? NaN); s.lon.push(r.lo ?? NaN);
    s.alt.push(NaN); s.rpm.push(r.rpm ?? 1500); s.load.push(r.load ?? 30); s.coolant.push(90); s.throttle.push(r.thr ?? NaN);
    s.maf.push(r.maf ?? 30); s.fuel.push(NaN); s.map.push(NaN); s.intake.push(NaN); s.rail.push(NaN); s.lambda.push(r.lam ?? NaN); s.baro.push(NaN); });
  s.found = {}; ["speed","rpm","coolant","load","throttle","maf","fuel","map","intake","rail","lambda","baro","lat","lon","alt"].forEach(k => s.found[k] = s[k].some(x => isFinite(x)));
  return s;
}

section("1. Real drive log (Navara_drive_2026-12-18)");
if (!csvPath || !fs.existsSync(csvPath)) { console.log("  skipped: pass the CSV path as an argument"); }
else {
  const text = fs.readFileSync(csvPath, "utf8");
  const s = T.toSeries(text);
  ok("parses 2,820 readings", s.t.length === 2820, s.t.length);
  ok("finds 3 logging gaps", s.gaps && s.gaps.length === 3, s.gaps && s.gaps.length);
  ok("flips the upside-down lambda column (kept)", s.found.lambda === true && s.lambdaFlipped === true);
  ok("flipped lambda is around 2 to 5 for a lean diesel", (()=>{ const v=s.lambda.filter(isFinite).sort((a,b)=>a-b); const m=v[v.length>>1]; return m>2 && m<5; })(), "");
  ok("ignores the throttle column", s.found.throttle === false);
  ok("notes throttle and the flipped lambda in quality list", (s.quality||[]).includes("throttle") && (s.quality||[]).includes("lambda-flipped"), s.quality);
  ok("notes GPS fixes removed", (s.quality||[]).includes("gps"));
  // the stale first fix after the last gap (lat 52.11881) should be gone
  const lastGapStart = s.gaps[2].at;
  const after = s.t.findIndex(t => t > lastGapStart);
  ok("stale fix after last gap removed", isNaN(s.lat[after]), s.lat[after]);
  // frozen stretch in the middle of trip 2 (same position repeated): all of them removed
  const frozenI = s.t.findIndex(t => t >= 2240 && t <= 2250);
  ok("frozen GPS during trip 2 removed", isNaN(s.lat[frozenI]), s.lat[frozenI]);
  const sel = T.analyze(s, "diesel", 8.5);
  ok("fuel estimate unchanged by the flip (about 5.8 L/100 km)", Math.abs(sel.l100 - 5.8) < 0.15, sel.l100.toFixed(2));
  ok("distance is about 30.7 km", Math.abs(sel.km - 30.66) < 1.5, sel.km.toFixed(2));
  ok("route broken at gaps", sel.elev && sel.elev.route && sel.elev.route.filter(p => p.brk).length >= 1,
     sel.elev && sel.elev.route ? sel.elev.route.filter(p => p.brk).length : "no route");
  // every drawn line between neighbouring route points must be short (no line across a gap)
  const rt = sel.elev.route; let longest = 0;
  for (let i = 1; i < rt.length; i++) if (!rt[i].brk) {
    const d = Math.hypot((rt[i].la - rt[i-1].la) * 111000, (rt[i].lo - rt[i-1].lo) * 111000 * Math.cos(rt[i].la * Math.PI / 180));
    longest = Math.max(longest, d);
  }
  ok("no drawn route line is longer than 1 km", longest < 1000, Math.round(longest) + " m");
  console.log("        app fuel estimate: " + sel.l100.toFixed(1) + " L/100 km over " + sel.km.toFixed(1) + " km (diesel load model)");
}

section("2. Synthetic cases for the data checks");
{
  // constant throttle -> ignored
  const rows = Array.from({ length: 120 }, (_, i) => ({ t: i, v: 60, la: 51 + i * 1e-5, lo: -0.1 + i * 1e-5, thr: 90.59 }));
  const s = synth(rows); T.sanitiseSeries(s);
  ok("constant throttle is ignored", s.found.throttle === false && (s.quality||[]).includes("throttle"));
  // varying throttle -> kept
  const rows2 = rows.map((r, i) => ({ ...r, thr: i % 2 ? 10 : 80 }));
  const s2 = synth(rows2); T.sanitiseSeries(s2);
  ok("varying throttle is kept", s2.found.throttle === true && !s2.quality.includes("throttle"));
  // petrol-style lambda near 1 -> kept
  const rows3 = rows.map((r, i) => ({ ...r, thr: 50, lam: 0.95 + (i % 10) * 0.01 }));
  const s3 = synth(rows3); T.sanitiseSeries(s3);
  ok("sensible lambda is kept", s3.found.lambda === true && !s3.quality.includes("lambda"));
  // junk lambda (mostly 0.03) -> ignored
  const rows4 = rows.map((r, i) => ({ ...r, lam: i % 5 ? 0.03 : 0.4 }));
  const s4 = synth(rows4); T.sanitiseSeries(s4);
  ok("junk lambda is ignored", s4.found.lambda === false);
  // a single far jump in the middle is removed, neighbours kept
  const rows5 = Array.from({ length: 60 }, (_, i) => ({ t: i, v: 50, la: 51.5 + i * 1e-4, lo: 0 + i * 1e-4 }));
  rows5[30] = { ...rows5[30], la: 52.5, lo: 1.0 };
  const s5 = synth(rows5); T.sanitiseSeries(s5);
  ok("single jump removed", isNaN(s5.lat[30]) && !isNaN(s5.lat[29]) && !isNaN(s5.lat[31]));
  // a stop with the same position is NOT treated as frozen
  const rows6 = Array.from({ length: 60 }, (_, i) => ({ t: i, v: 0, la: 51.5, lo: 0 }));
  const s6 = synth(rows6); T.sanitiseSeries(s6);
  ok("parked car keeps its position", s6.lat.every(v => isFinite(v)));
  // frozen while moving -> removed
  const rows7 = Array.from({ length: 60 }, (_, i) => ({ t: i, v: 80, la: 51.5, lo: 0 }));
  const s7 = synth(rows7); T.sanitiseSeries(s7);
  ok("frozen position while moving is removed", s7.lat.every(v => isNaN(v)) && s7.quality.includes("gps"));
  // a gap of 5 minutes is recorded as a gap
  const rows8 = [...Array.from({ length: 20 }, (_, i) => ({ t: i, v: 50, la: 51.5 + i * 1e-4, lo: 0 })), ...Array.from({ length: 20 }, (_, i) => ({ t: 320 + i, v: 50, la: 51.6 + i * 1e-4, lo: 0.1 }))];
  const s8 = synth(rows8); T.sanitiseSeries(s8);
  ok("5-minute pause counted as one gap", s8.gaps.length === 1 && Math.round(s8.gaps[0].secs) === 301, JSON.stringify(s8.gaps));
  ok("big jump across a gap is not removed", s8.lat.every(v => isFinite(v)));
}

section("3. Whole app still runs");
{
  const sample = T.makeSample();
  const R = T.analyze(sample, "diesel", 8.5);
  ok("example drive analyses", R && R.km > 10 && isFinite(R.l100), R && R.km);
  ok("example drive keeps its route", !!(R.elev && R.elev.route));
  // run the page renderers on the example and on a real log to catch DOM errors
  let err = null;
  try { T.load(sample, "Example drive", true); T.run(); } catch (e) { err = e; }
  ok("page renders the example without error", !err, err && err.message);
  if (csvPath && fs.existsSync(csvPath)) {
    let err2 = null, text = "";
    try { const s = T.toSeries(fs.readFileSync(csvPath, "utf8")); T.load(s, "Navara drive", false); T.run(); text = w.document.body.textContent; }
    catch (e) { err2 = e; }
    ok("page renders the real log without error", !err2, err2 && err2.message);
    ok("findings mention the logging gaps", text.includes("Logging stopped 3 times"), "");
    ok("findings mention the upside-down lambda", text.includes("logged upside down"));
    ok("findings say the throttle is not moving", text.includes("throttle reading is not moving"));
  }
}

section("4. Old CSV files still load");
{
  const messy = 'Time (s),Speed (km/h),Engine RPM\n0,40,1500\n1,42,1510\n2,44,1520\n';
  let err = null, s = null;
  try { s = T.toSeries(messy); } catch (e) { err = e; }
  ok("minimal CSV without fuel/MAF loads", !err && s && s.t.length === 3, err && err.message);
}

console.log("\n" + pass + " passed, " + fail + " failed");
dom.window.close();
process.exit(fail ? 1 : 0);
