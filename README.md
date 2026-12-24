# Plainfiles Finder

An **open agentic website** for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/). You say what you have to get done ("I rent out a flat in England", "I am revising for the SIA door supervisor exam"). Two agents running **in your browser** search the real [Plainfiles](https://plainfiles.co.uk) catalogue and tell you which free guide, free checker or paid kit fits, what it costs, what it does **not** cover, and where to buy it.

- **Public network file:** `site/plainfiles_finder.network.json` (two agents, Neuro SAN data model), listed in `site/agent-manifest.json`.
- **Runtime in the browser:** `site/runtime/`, the Open Agentic Web reference runtime, copied unchanged (Apache-2.0).
- **Interface:** a chat on `site/index.html`, with a settings panel where the visitor picks a provider, model and key.
- **Visitor brings the key.** The site host pays for no model calls and runs no server. A local Ollama model works with no key.
- **Real data, public only:** `site/catalogue.json` is a snapshot of titles, prices (GBP), URLs and short descriptions that are already on plainfiles.co.uk. No customer, order or email data is used.

**Try it:** <https://plainfiles-finder.pages.dev/>. Spec checklist: [SPEC-CHECK.md](SPEC-CHECK.md).

## Known limits

- The runtime gives each message 90 seconds. A slow local model can run out of time on a longer question; the page then says so. Use a hosted model, or a local one that fits your graphics card.
- Tried live on local models only (`gpt-oss:20b` and `qwen2.5:7b`), not on a hosted model. The 20B model passed our four test questions in one run each outside the page. In the page, on a computer whose graphics card is too small for it, about half of the longer questions ran out of the 90 seconds. The 7B model is unreliable: it often answers without searching.
- The page removes prices and links that are not in the catalogue, and shows the real facts for up to three items an answer links to or names. The checks read text patterns, so odd wording can still get past them, and they cannot tell when a real catalogue price is attached to the wrong item.
- The catalogue is a snapshot, dated in `site/catalogue.json`.
- It calls no other agent site, and declares no output schemas (both optional in the spec).

## Run it

Needs Node.js 22 or newer. No install step, no dependencies.

```shell
npm run preview            # serves site/ at http://127.0.0.1:8080/
```

Open the page, expand **AI model settings**, and either paste a provider key, press **Connect with OpenRouter** (free account, free model), or use a local Ollama model:

- API key: any text, such as `ollama`
- Advanced settings, Provider URL: `http://127.0.0.1:11434/v1`
- Advanced settings, Model: a model that makes tool calls, such as `qwen2.5:7b`

The page sends your messages, and the catalogue entries the agents read, to the provider you pick. It sends nothing anywhere else. The key stays in your browser; use **Delete setup** and close the tab when you are done.

## Check it

```shell
npm run verify             # spec build check + the offline tests (no network)
npm run check              # only the build check: network valid, files up to date
npm test                   # only the tests
npm run ollama-smoke       # LIVE: 4 questions through the real runtime on a local Ollama model
node tools/page_check.mjs http://127.0.0.1:8080/   # the page in Chrome, phone and desktop (needs Playwright)
```

The challenge's own Stage 1 check gives PASS on the public site (24 Dec 2026; no provider key, so its one real model request was skipped). To run it, in a clone of the challenge repository:
`node conformance/check_site.mjs https://plainfiles-finder.pages.dev/`, or on a local copy:
`node conformance/check_site.mjs --local-site http://127.0.0.1:8080/`.

Ollama cuts a conversation at 4,096 tokens unless told otherwise, and these agents need more. Make a variant first: a `Modelfile` with `FROM qwen2.5:7b` and `PARAMETER num_ctx 16384`, then `ollama create my-model -f Modelfile`. In the page, give the model as `my-model:latest`.

`npm test` replaces `fetch` with a function that fails the test, so a test that touches the network fails. `ollama-smoke` is not part of `verify`: it needs Ollama running, and it refuses any address except 127.0.0.1 / localhost.

## Refresh the catalogue

`site/catalogue.json` is built from a **built** copy of the Plainfiles site (so drafts and review-only pages are left out):

```shell
git -C <plainfiles-site-repo> archive HEAD | tar -x -C /tmp/pf && (cd /tmp/pf && python3 build.py)
python3 tools/build_catalogue.py --site-repo /tmp/pf --dist /tmp/pf/dist --commit <short sha>
python3 tools/check_catalogue_live.py --prune   # same as the live shop? drops pages not live yet
npm run verify
```

## Layout

```
site/                       the deployable static site (everything a host serves)
  index.html styles.css site.js           page and mount
  plainfiles_finder.hocon                 network source of truth (edit this)
  plainfiles_finder.network.json          generated by `npm run build`, do not edit
  agent-manifest.json links.json          public bundle files
  agent-mcp.json .well-known/ bridge/     generated discovery files and the action bridge
  bridge/bridge-actions.js                the two public reads other agent sites may use
  site-actions.js catalogue-search.js     the two site actions, the search and the reply checks
  plain-search.js                         the search that needs no key, and the example questions
  catalogue.json                          public catalogue snapshot
  runtime/                                reference browser runtime, unchanged copy
  tests/                                  offline tests (Node's built-in runner)
  _headers                                CORS and sandbox policy for Cloudflare Pages / Netlify
tools/build_catalogue.py                  catalogue builder
tools/ollama_smoke.mjs                    live local-model smoke test
vendor/agentify-website/                  the challenge's agentify-website skill (scripts, templates), unmodified
```

## Licence

Apache-2.0 for our code (see `LICENSE`), the same licence as the challenge's reference runtime in `site/runtime/` and `vendor/`. Copyright 2026 TurboKast Ltd. Fonts in `site/fonts/` are under the SIL Open Font Licence (texts included). The Plainfiles catalogue text in `site/catalogue.json` is public page data owned by TurboKast Ltd.

## Provenance

The runtime, build script, server and test helpers come from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) at commit `a54a1e4` (read 22 Dec 2026), skill `skills/agentify-website`. The network, actions, search, catalogue builder, page and tests in this repository were written for this entry after the challenge start (11 Nov 2026).
