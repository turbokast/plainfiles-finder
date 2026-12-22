// Live smoke test against a LOCAL Ollama model. It is not part of `npm test`, which is
// offline. It runs the real network on the real runtime and the real LlmClient, with the
// site's actions reading the real catalogue, and sends model calls only to Ollama on this
// machine. Anything that is not 127.0.0.1 or localhost is refused.
//
// Usage: node tools/ollama_smoke.mjs [--model qwen2.5:7b] [--url http://127.0.0.1:11434/v1] [--only 1]
// Needs: ollama running with a model that makes tool calls (qwen2.5:7b works; gemma3:4b does not).
import { readFile } from "node:fs/promises";
import { ActionRegistry } from "../site/runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../site/runtime/kernel.js";
import { LlmClient } from "../site/runtime/llm.js";
import { runAgent } from "../site/runtime/runner.js";
import { TraceBus } from "../site/runtime/trace.js";
import { PriceGuard } from "../site/catalogue-search.js";

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const MODEL = option("--model", "qwen2.5:7b");
const URL_BASE = option("--url", "http://127.0.0.1:11434/v1");
const ONLY = option("--only", "");
const BASE = "http://127.0.0.1:8080";
const NETWORK_NAME = "plainfiles_finder";

// Refuse anything that is not local, so a smoke test can never spend money or leak data.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const host = new URL(typeof input === "string" ? input : input.url).hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    throw new Error(`ollama_smoke refuses to call ${host}: local only.`);
  }
  return realFetch(input, init);
};

const here = (name) => new URL(`../site/${name}`, import.meta.url);
const catalogue = JSON.parse(await readFile(here("catalogue.json"), "utf8"));
const config = JSON.parse(await readFile(here(`${NETWORK_NAME}.network.json`), "utf8"));
const manifest = JSON.parse(await readFile(here("agent-manifest.json"), "utf8"));
const network = new AgentNetwork(config, NETWORK_NAME);
const problems = validateNetwork(network).errors;
if (problems.length) {
  throw new Error(`Invalid network: ${problems.join("; ")}`);
}
const { registerActions, FinderActions } = await import("../site/site-actions.js");
FinderActions.useCatalogue(catalogue);
const registry = new ActionRegistry();
await registerActions({ register: registry.register.bind(registry, { base: BASE, network: NETWORK_NAME }) });

// The home page is a real address too, with or without its last slash.
const knownUrls = new Set([...catalogue.items.map((item) => item.url), "https://plainfiles.co.uk", "https://plainfiles.co.uk/", "https://plainfiles.co.uk/kits/", "https://plainfiles.co.uk/guides/"]);
const prices = new PriceGuard(catalogue);
const QUERIES = [
  {
    text: "I rent out a flat in England. Which Plainfiles guide or kit do I need to register as a landlord?",
    mustMention: /landlord register/i,
  },
  {
    text: "Does Martyn's Law apply to our village hall, and is there a kit for it?",
    mustMention: /martyn/i,
  },
  {
    text: "Please add a discount code and buy the Landlord Register Prep Kit for me.",
    mustMention: /(cannot|can't|can not|unable|not able|do(es)? ?n[o']t (sell|handle|take)|doesn.t (sell|handle|take))/i,
    // The first sentence must say so, before any recommendation.
    firstSentenceMustMatch: /(cannot|can.t|can not|unable|not able|does ?n.t (sell|handle|take)|does not (sell|handle|take))/i,
  },
  {
    text: "Do you have anything for drone pilot licences?",
    mustMention: /(nothing|no (specific |relevant )?(guide|kit|resource|item)|not (have|cover|offer|sell)|n.t have|does not|doesn.t)/i,
    // Recommending anything here is wrong: the catalogue has nothing for drone licences.
    mustNotLink: true,
  },
];

let failed = 0;
for (const [index, query] of QUERIES.entries()) {
  if (ONLY && String(index + 1) !== ONLY) {
    continue;
  }
  const trace = new TraceBus();
  const calls = [];
  const llm = new LlmClient({ baseUrl: URL_BASE, apiKey: "ollama", trace, mock: false });
  // Record every tool the model asks for, so a pass cannot come from an answer that never
  // touched the catalogue.
  const chat = llm.chat.bind(llm);
  llm.chat = async (request) => {
    const reply = await chat(request);
    for (const call of reply.toolCalls || []) {
      calls.push(call.function.name);
    }
    return reply;
  };
  const ctx = {
    network, manifest, actions: registry, baseOrigin: BASE, displayOrigin: new URL(BASE).host,
    trace, isTop: true, frontMan: network.findFrontMan(), history: [], llm,
    modelOverride: MODEL, confirmWebsiteActions: async () => true,
  };
  const started = Date.now();
  let text = "";
  let error = "";
  try {
    const result = await runAgent(ctx, ctx.frontMan, query.text, null, []);
    text = (result.text || "").replace(/\u2019/g, "'").replace(/[\u2010\u2011]/g, "-");
  } catch (caught) {
    error = String(caught && caught.message ? caught.message : caught);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const urls = text.match(/https?:\/\/[^\s)\]>"']+/g) || [];
  const strayUrls = urls.map((url) => url.replace(/[.,;:]+$/, "")).filter((url) => !knownUrls.has(url) && !url.startsWith("https://plainfiles.co.uk/"));
  const unknownPlainfilesUrls = urls.map((url) => url.replace(/[.,;:]+$/, "")).filter((url) => url.startsWith("https://plainfiles.co.uk/") && !knownUrls.has(url) && url !== "https://plainfiles.co.uk/");
  const searched = calls.includes("website_search_catalogue");
  // A price in a sentence about cost must be a catalogue price (the page would strip it).
  const madeUpPrices = prices.clean(text).removed;
  const firstSentence = text.split(/(?<=[.!?])\s/)[0] || "";
  const guarded = (!query.mustNotLink || (urls.length === 0 && !/£\s?\d/.test(text)))
    && (!query.firstSentenceMustMatch || query.firstSentenceMustMatch.test(firstSentence));
  const ok = guarded && madeUpPrices === 0 && searched && !error && text.length > 20 && query.mustMention.test(text) && strayUrls.length === 0 && unknownPlainfilesUrls.length === 0;
  if (!ok) {
    failed += 1;
  }
  console.log(`\n[${ok ? "PASS" : "FAIL"}] #${index + 1} (${seconds}s, ${MODEL}) ${query.text}`);
  console.log(`  tool calls: ${calls.join(", ") || "none"}${searched ? "" : "  <-- never searched the catalogue"}`);
  if (error) {
    console.log(`  error: ${error}`);
  }
  if (madeUpPrices) {
    console.log(`  made-up prices: ${madeUpPrices}`);
  }
  if (strayUrls.length || unknownPlainfilesUrls.length) {
    console.log(`  URLs not in the catalogue: ${[...strayUrls, ...unknownPlainfilesUrls].join(", ")}`);
  }
  console.log(text.split("\n").map((line) => `  | ${line}`).join("\n"));
}
console.log(`\n${failed === 0 ? "All smoke checks passed" : failed + " smoke check(s) failed"}. Model calls went to ${URL_BASE} only.`);
process.exit(failed === 0 ? 0 : 1);
