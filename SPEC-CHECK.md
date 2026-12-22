# Spec check: Open Agentic Web, mapped to our files

First written 8 Dec 2026, updated 22 Dec 2026. Spec: <https://github.com/cognizant-ai-labs/agentic-web>, repo head `a54a1e4` (read 22 Dec). The normative text, `docs/worldwide_agentic_web_mvp_spec.md`, had only wording fixes between the challenge start and `7fe6586` (checked 8 Dec).

**The check that counts:** the organisers have since published `conformance/check_site.mjs`, the Stage 1 script they run on every submission. Ours gave **PASS** in a full local run (22 Dec, `--local-site`, under the real page policy). On the public HTTPS address every published-file check passes (22 Dec); the script's page check has not been completed there yet, and our own browser check (`tools/page_check.mjs`) passes there. Not covered: the one real model request, which needs a provider key.

Status key: **MET** = a file in this repo does it and a test or check shows it. **RUNTIME** = the reference runtime does it, our copy is byte-identical to upstream (`diff -r site/runtime vendor/agentify-website/runtime` is empty; upstream's own tests cover it), and we did not re-test it here. **PARTLY**, **NOT MET**, **N/A**.

"Check" column: `T:` = test in `site/tests/finder.test.mjs`; `B:` = `npm run check` (the skill's build check); `P:` = `check_partner.mjs` run against our own served site; `S:` = `npm run ollama-smoke`; `M:` = checked by hand in headless Chrome.

## A. The README's definition: what an open agentic website contains

| # | Requirement | Status | File | Check |
|---|---|---|---|---|
| A1 | A publicly accessible `.json` file that describes an agent network and its capabilities | MET (public once hosted) | `site/plainfiles_finder.network.json`, listed in `site/agent-manifest.json` | B, P |
| A2 | A runtime that can run the agent network in the browser | MET | `site/runtime/` (booted by `site/site.js`) | M: page boots in headless Chrome, "2 website actions connected" |
| A3 | An interface that lets users interact with the network | MET | `site/index.html` (`#agent-app` chat, agents panel) | M |
| A4 | An interface that lets users configure the LLM and keys | MET | runtime settings panel, mounted by the `settings` slot in `site/index.html` | M |
| A5 | Follows the MVP spec | see B to F | | |
| A6 | Hosted on a public HTTPS site | MET | <https://plainfiles-finder.pages.dev/> | M |

## B. Spec section 2: common multi-agent representation (Tenet One)

| # | Requirement | Status | File | Check |
|---|---|---|---|---|
| B1 | Neuro SAN HOCON data model, published as resolved data-only JSON, no local includes or substitutions | MET | source `site/plainfiles_finder.hocon`, published `site/plainfiles_finder.network.json` (generated) | B |
| B2 | Network identity: stable name, short description, front agent named | MET | `metadata.description`, manifest `networks[0].name` and `front_man` | T |
| B3 | Each agent: unique name, function description, instructions, list of agents or tools it may call | MET | two agents; only `catalogue_matcher` lists the `website_*` tools, so the front agent cannot read the catalogue itself | T |
| B4 | Callable agents and tools expose JSON-Schema inputs | MET | `function.parameters` (agents), `inputSchema` (actions) in `site/site-actions.js` | T |
| B5 | Structured outputs SHOULD declare schemas | NOT MET (SHOULD) | agents reply in text; no output schema | none |
| B6 | Model names and generation settings are hints; the caller's router and model policy take precedence | MET | `llm_config.model_name` is a default only; visitor choice overrides (runtime `modelOverride`) | S (a local model is used instead of the default name) |
| B7 | Private context (sly_data) is separate from chat, deny-by-default across boundaries; a network MUST name fields that may pass | MET (nothing to pass) | the network declares no sly_data field, so nothing can cross | T (no allow rules; bridge shares public reads only) |
| B8 | External capabilities: MCP or registered site actions; fail closed and report unavailable ones | MET for site actions; MCP not used | `site/site-actions.js` (2 `read` actions, `website_search_catalogue`, `website_get_item`) | T, S |
| B9 | Public instructions are not a confidentiality mechanism | MET | nothing secret is in the network file | T (no key or path in published files) |
| B10 | Optional coded-tool bundle | N/A | none shipped (no executable peer code) | |

## C. Spec section 3: browser execution and site composition (Tenet Two)

| # | Requirement | Status | File | Check |
|---|---|---|---|---|
| C1 | Runtime usable from a normal web page; executes the published graph in JavaScript | MET | `site/runtime/`, `site/site.js` | M |
| C2 | Parse and validate: reject malformed networks, duplicate or missing agent refs, invalid front agent, before any model call | RUNTIME | `site/runtime/kernel.js` (`validateNetwork`) | T (our network passes validation); upstream `engine.test.mjs` |
| C3 | Agent loop: streaming, tool calls, agent-to-agent delegation, error propagation, bounded history | MET | front agent delegates to `catalogue_matcher`, which calls the actions | T (scripted two-agent run on the real runner), S (real local model) |
| C4 | Grounded capability via MCP (baseline), approval before third-party MCP | PARTLY | we use registered site actions instead of MCP; no third-party MCP is called, so no approval is needed | T |
| C5 | Local site actions: name, purpose, JSON Schema, effect, handler; validate arguments; show destination and arguments before a write or irreversible operation | MET | both actions are `effect: "read"`; there are no writes | T (every action is a read; no dialog needed) |
| C6 | Report outcomes accurately; never repeat a write of unknown outcome | N/A | no writes | |
| C7 | Bound execution: finite limits on depth, invocations, remote calls, time | MET | `max_steps: 10` in the network; runtime limits (4 partner calls a message, 90 s) | B, RUNTIME |
| C8 | Peer loading step 1, reference: peer = URL whose last path part is the network name; manifest read from the base | MET (as a callee) | our network is `https://<host>/plainfiles_finder`, manifest at `https://<host>/agent-manifest.json` | P |
| C9 | Local execution: peer runs in the caller's runtime; the user key goes only to the router | RUNTIME | `site/runtime/engine.js` | upstream `engine.test.mjs` |
| C10 | Consent before contacting a third-party origin; destination and purpose shown; redirect = new destination | RUNTIME | consent card in `site/runtime/ui.js`; our `site/site.js` wires focus handling | upstream `consent-limits.test.mjs` |
| C11 | Published network resolution: exact name match or fail | RUNTIME | `site/runtime/engine.js` | upstream tests |
| C12 | Per-hop policy: each extra peer or MCP hop repeats the origin and consent checks; cycles and over-budget requests stop | RUNTIME | `site/runtime/engine.js`, `peer_policy.mode = "closed"` and `allowed_peers: []` in the manifest | upstream `cycle-check.test.mjs` |
| C13 | Our network calls another site's network | NOT MET (optional) | `allowed_peers` is empty; we call no peer. | |
| C14 | Other sites can call our network, and get something useful | MET | `site/bridge/bridge-actions.js` shares the two public reads with every site (`"*"`), reads only | T, P ("A site that calls this network adds ...") |
| C15 | Minimum public files: `agent-manifest.json` (networks with name, front_man, hocon; router metadata; peer policy; optional brand, MCP, linking, deployment, action, theme) | MET | `site/agent-manifest.json` | B |
| C16 | Network definition JSON at the location the manifest names | MET | `site/plainfiles_finder.network.json` | B |
| C17 | `links.json` peer-link map | MET | `site/links.json` (no named peer links) | B |
| C18 | CORS on public artifacts; requests carry no private credentials; HTTPS in production | MET | `site/_headers`; the host sends CORS on the public files | T, conformance M2 and N2 |
| C19 | Optional `.well-known` discovery files | MET | `site/.well-known/nsdeploy.json`, `nsdeploy-agent.json`, `site/agent-mcp.json` (generated) | B |

## D. Spec section 4: pluggable inference (Tenet Three)

| # | Requirement | Status | File | Check |
|---|---|---|---|---|
| D1 | Default router and model MAY be published | MET | manifest `llm_router.base_url` = hosted Otari, model `alibaba/qwen3.8-flash`. It needs a visitor key; we publish no funded endpoint | T |
| D2 | When BYOK is offered, the user can select or enter router URL, model and credential | MET | runtime settings panel | M |
| D3 | Key stays in the browser; MUST NOT appear in URLs, manifests, network spec, prompts, action arguments, traces, analytics, peer requests | MET (our files); RUNTIME (the rest) | no key in any published file; runtime trace shows "local BYOK (not shown)"; no analytics or third-party script on our page | T (secret scan of published files) |
| D4 | Peer inherits the caller's router and cannot replace it or receive the key | RUNTIME | `site/runtime/engine.js` | upstream tests |
| D5 | Missing key stops the model call with a clear setup error | RUNTIME | `site/runtime/llm.js` | S (smoke refuses without a key) |
| D6 | Reference storage in origin-scoped localStorage; loopback cookie mirror; user can delete stored profiles | RUNTIME | runtime settings panel ("Delete setup") | M |
| D7 | Publishers SHOULD minimise third-party scripts and deploy a restrictive Content Security Policy | MET | no third-party script or tracker, own fonts; page policy and sandbox policy in `site/_headers` (applied on the host, no console errors) | T, M |
| D8 | Local and browser inference without a key (extension) | MET (local) | Ollama at `http://127.0.0.1:11434/v1` works from a page on 127.0.0.1 or localhost | S |

## E. Spec section 5: security and privacy

| # | Requirement | Status | File | Check |
|---|---|---|---|---|
| E1 | Peer definitions are untrusted input; no executing undeclared peer code | RUNTIME | runtime; we ship no coded tools | |
| E2 | Explicit destinations and consent before third-party contact | RUNTIME | consent card | upstream tests |
| E3 | Private context by exception | MET | no sly_data fields | T |
| E4 | MCP disclosure | N/A | no MCP | |
| E5 | Fail closed on invalid, unauthorised or over-limit invocation | RUNTIME + MET | runtime; our actions refuse an unknown id with `{ok:false, reason}` | T |
| E6 | User-owned writes: the runtime owns confirmation | N/A | no writes | |
| E7 | Observable execution: router, origins, agent and tool calls, errors, without secrets | RUNTIME | runtime "Developer" panel and "agents working for you" panel | M |

## F. Spec section 6: the seven interoperability checks

| # | Check | Status | Where |
|---|---|---|---|
| F1 | Publish a two-agent HOCON network and a manifest from an ordinary HTTPS host | MET | network and manifest in `site/`, served from <https://plainfiles-finder.pages.dev/> |
| F2 | Run it with the site's default router and model; if BYOK is offered, also the user-selected path | PARTLY: BYOK path works (local Ollama tested live; hosted provider untested: no paid service used). Our default router is hosted Otari and needs a visitor key; we do not fund one | `site/agent-manifest.json`; README, Known limits |
| F3 | Call an internal agent and at least one grounded capability through MCP or a registered local site action | MET | front agent calls `catalogue_matcher`, which calls `website_search_catalogue` and `website_get_item` (T, S) |
| F4 | After user approval, load an exact named network from a second origin and run it locally | RUNTIME: the runtime does it; our network defines no peer, so our site does not demonstrate it | see C13 |
| F5 | With a user key active, show the second site never receives it and cannot change the router | RUNTIME | upstream tests; not demonstrable on our site without a peer |
| F6 | Show private context is absent at the peer unless a named field is allowed | MET (trivially) | no sly_data; bridge shares public reads only |
| F7 | Stop an invalid network, a composition cycle, an over-budget request and a denied origin with visible errors | RUNTIME | upstream `cycle-check.test.mjs`, `consent-limits.test.mjs`, `engine.test.mjs`; not re-demonstrated on our site |

## G. Challenge rules that are not in the spec (from OPEN.md, read 12 Nov)

| # | Rule | Status |
|---|---|---|
| G1 | Public, working "open agentic website" | MET: <https://plainfiles-finder.pages.dev/> |
| G2 | Public open-source repo | MET: <https://github.com/turbokast/plainfiles-finder>, Apache-2.0 |
| G3 | Newly created, or significantly updated after 11 Nov 2026, and explained | MET: everything except `site/runtime/` and `vendor/` is new; both are the challenge's own starter code, copied unchanged, and the README says so |
| G4 | Video under 2 minutes, with the Entrant explaining, not AI voice | To do |
| G5 | Screenshots | Not taken for submission yet; headless Chrome screenshots work (`M:`) |
| G6 | Devpost registration and submission | To do |
