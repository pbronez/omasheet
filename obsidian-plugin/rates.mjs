// Gets the latest exchange rates for the build into build/rates.json, from the npm package of
// currency-api, the source Omasheet uses. Without a network the newest ones at hand are kept.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const file = "build/rates.json", snapshot = "../vendor/siquant/resources/rates.json";

const read = (path) => {
  const { date, usd } = JSON.parse(readFileSync(path, "utf8"));
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !(usd?.eur > 0)) throw new Error(`no rates in ${path}`);
  return { date, usd };
};

function latest() {
  const dir = mkdtempSync(join(tmpdir(), "rates-")), inside = "package/v1/currencies/usd.min.json";
  try {
    // One line, so that npm.cmd is found on Windows too.
    const [tgz] = JSON.parse(execFileSync("npm pack --json @fawazahmed0/currency-api@latest", { cwd: dir, shell: true, timeout: 60000, stdio: ["ignore", "pipe", "pipe"] }));
    execFileSync("tar", ["-xzf", tgz.filename, inside], { cwd: dir });
    return read(join(dir, inside));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function updateRates() {
  let rates;
  try { rates = latest(); } catch (e) {
    rates = [file, snapshot].filter(existsSync).map(read).reduce((a, b) => (b.date > a.date ? b : a));
    console.warn(`Could not fetch exchange rates: ${String(e.message).split("\n")[0]}\nThe plugin gets those of ${rates.date}.`);
  }
  mkdirSync("build", { recursive: true });
  writeFileSync(file, JSON.stringify(rates));
  console.log(`Exchange rates of ${rates.date}`);
}
