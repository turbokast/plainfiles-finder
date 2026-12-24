// Browser check of the page: examples fill the message box, the plain search works with no
// key, nothing breaks the page policy, and (with --ask) a real local model answers in the
// chat. Needs Playwright: PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs
// Usage: node tools/page_check.mjs [url] [--shots dir] [--ask "question" --model name]
import { mkdirSync } from "node:fs";
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : "");
const url = (args[0] && !args[0].startsWith("--") ? args[0] : "http://127.0.0.1:8090/")
  + (process.env.PREVIEW_KEY ? `?k=${process.env.PREVIEW_KEY}` : "");
const shots = option("--shots");
if (shots) mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
// Playwright's waitForFunction needs eval, which the page policy forbids, so poll instead.
const until = async (page, test, limit = 5000) => {
  for (const end = Date.now() + limit; Date.now() < end; await page.waitForTimeout(250)) {
    if (await page.evaluate(test)) return true;
  }
  return false;
};
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ": " + detail : ""}`);
};
for (const [label, width, height] of [["phone", 390, 844], ["desktop", 1280, 900]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  const problems = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(String(error)));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector("#ns-input");
  await page.locator("button.ask").first().click();
  await page.waitForSelector("#plain-results a");
  check(`${label}: with no key, an example answers from the plain search`, /landlord/i.test(await page.locator("#plain-results li").first().innerText()));
  await page.locator("button.ask").last().click();
  await until(page, () => /Prep Kit/.test(document.querySelector("#plain-results").textContent));
  check(`${label}: the chat is a named log`, (await page.getAttribute("#ns-msgs", "role")) === "log" && !!(await page.getAttribute("#ns-input", "aria-label")));
  // What a model might say, put straight into the chat: made-up facts go, real ones stay.
  const guarded = await page.evaluate(async () => {
    const box = document.querySelector("#ns-msgs");
    const add = (tag, name, parts) => {
      const node = document.createElement(tag);
      node.className = name;
      for (const part of parts) {
        const child = document.createElement(part[0]);
        for (const [inner, text, href] of part[1]) {
          const leaf = inner ? document.createElement(inner) : document.createTextNode(text);
          if (inner) leaf.textContent = text;
          if (href) leaf.href = href;
          child.append(leaf);
        }
        node.append(child);
      }
      box.append(node);
      return node;
    };
    const reply = add("div", "ns-msg bot", [
      ["p", [["", "The kit is "], ["strong", "£25"], ["", ". See plainfiles.co.uk/kits/fake-kit/ now."]]],
      ["p", [["", "The register has a £65 fee. The kit is £9. "], ["a", "Fake", "https://plainfiles.co.uk/kits/fake-two/"]]],
    ]);
    const widget = add("section", "ns-presentation", [["p", [["", "Super Kit £55"]]]]);
    const kit = add("div", "ns-msg bot", [["p", [["a", "Martyn's Law kit", "https://plainfiles.co.uk/kits/martyns-law-standard-tier-kit/"], ["", " has a CCTV policy."]]]]);
    await new Promise((done) => setTimeout(done, 1200));
    const facts = kit.nextElementSibling?.className === "finder-facts" ? kit.nextElementSibling.textContent : "";
    const boxes = box.querySelectorAll(".finder-facts").length;
    kit.nextElementSibling?.remove();
    kit.remove();
    // A real kit named with a made-up link: the link goes, the facts still show.
    const alarm = add("div", "ns-msg bot ns-rich", [["p", [["", "⚠️ The kit is £"], ["strong", "25"], ["", ". "], ["a", "Buy", "https://plainfiles.co.uk/kits/fake-three/"]]]]);
    const named = add("div", "ns-msg bot", [["p", [["", "Buy the Landlord Register Prep Kit "], ["a", "here", "https://plainfiles.co.uk/kits/fake-bank/"]]]]);
    for (const end = Date.now() + 5000; Date.now() < end && !named.nextElementSibling; ) {
      await new Promise((done) => setTimeout(done, 100));
    }
    const namedFacts = named.nextElementSibling?.className === "finder-facts" && !named.querySelector("a") ? named.nextElementSibling.textContent : "";
    named.nextElementSibling?.remove();
    named.remove();
    const alarmed = alarm.textContent + alarm.querySelectorAll("a").length;
    alarm.remove();
    const text = reply.textContent + widget.textContent;
    const links = reply.querySelectorAll("a").length;
    reply.remove();
    widget.remove();
    return { text, links, facts, boxes, namedFacts, alarmed };
  });
  check(`${label}: the real contents show under a reply, once`, guarded.boxes === 1 && /£19/.test(guarded.facts) && /Volunteer Briefing and Practice Log/.test(guarded.facts) && /does not decide/.test(guarded.facts));
  check(`${label}: a kit named with a made-up link still gets its real facts`, /Landlord Register Prep Kit 2027 \(England\) £9/.test(guarded.namedFacts));
  check(`${label}: an answer opening with a warning sign, and a split price, are checked too`, !/£25/.test(guarded.alarmed) && guarded.alarmed.endsWith("0"), guarded.alarmed);
  check(`${label}: made-up prices and links go, real ones stay`, !/£25|£55|fake-kit/.test(guarded.text) && guarded.links === 0 && /£65/.test(guarded.text) && /£9/.test(guarded.text), guarded.text);
  await page.fill("#plain-query", "landlord register England");
  await page.click("#plain-form button");
  await page.waitForSelector("#plain-results a");
  const first = await page.locator("#plain-results li").first().innerText();
  check(`${label}: plain search finds the landlord kit or guide`, /landlord/i.test(first), first.split("\n")[0]);
  await page.fill("#plain-query", "xylophone tuning");
  await page.click("#plain-form button");
  await until(page, () => /Nothing in the/.test(document.querySelector("#plain-results").textContent));
  check(`${label}: plain search says when nothing fits`, true);
  check(`${label}: no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  check(`${label}: no console errors`, problems.length === 0, problems.join(" | ").slice(0, 400));
  if (shots) await page.screenshot({ path: `${shots}/${label}.png`, fullPage: true });
  await page.close();
}
if (option("--ask")) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(url, { waitUntil: "networkidle" });
  const settings = page.locator('[data-ns-slot="settings"]');
  if (!(await page.locator("#ns-key").isVisible())) await settings.locator("summary").first().click();
  await page.locator("#agent-app details").evaluateAll((all) => all.forEach((one) => (one.open = true)));
  await page.fill("#ns-key", "ollama");
  await page.fill("#ns-router", "http://127.0.0.1:11434/v1");
  await page.fill("#ns-model", option("--model"));
  await page.click("#ns-apply");
  // Saving reloads the page; a question typed before that is lost.
  await page.waitForTimeout(3000);
  check("setup saved", /connected/.test(await page.innerText("#assistant-status")));
  await page.fill("#ns-input", option("--ask"));
  await page.click("#ns-send");
  const before = Date.now();
  await until(page, () => {
    const all = [...document.querySelectorAll("#ns-msgs .ns-msg.bot")];
    return all.length > 1 && all.at(-1).textContent.length > 40
      // While a turn runs, the last bubble is a progress line and Send only steers the turn.
      && !document.querySelector("#ns-send").matches(":disabled, .ns-send-steering");
  }, 400000);
  await page.waitForTimeout(1500);
  const answer = await page.locator("#ns-msgs .ns-msg.bot").last().innerText();
  check("chat answers", answer.length > 40, `${Math.round((Date.now() - before) / 1000)}s\n${answer}`);
  // The visitor's panel lists the front agent only, so read the run's own log: did the
  // second agent run, and did it search?
  const log = await page.locator("#ns-log").evaluate((node) => node.textContent);
  check("the second agent ran and searched", /AGENT\s*catalogue_matcher/i.test(log) && /website_(search_catalogue|get_item)/.test(log));
  if (shots) await page.screenshot({ path: `${shots}/chat.png` });
}
await browser.close();
process.exit(failed ? 1 : 0);
