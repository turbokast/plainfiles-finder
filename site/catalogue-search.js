// Searches the Plainfiles catalogue snapshot (catalogue.json). Pure logic with no DOM or
// network code, so Node tests can run it. site-actions.js wraps it as site actions.

/**
 * Keyword search over the public Plainfiles catalogue.
 *
 * The catalogue holds only public facts: titles, prices in GBP, URLs and short
 * descriptions of kits, free guides, free tools and paperback logbooks. Scores weight a
 * word in the title above the same word in a description, and rare words above common
 * ones (inverse document frequency), so "landlord register" finds the register pages
 * before pages that only say "landlord" once.
 */
export class CatalogueSearch {
  /**
   * The least share of the query's words the best match must contain to count as a match.
   */
  static MIN_COVERAGE = 0.5;

  static STOP = new Set([
    "a", "an", "and", "are", "as", "at", "be", "can", "do", "does", "for", "from", "have",
    "how", "i", "if", "in", "is", "it", "me", "my", "need", "of", "on", "or", "so", "that",
    "the", "to", "uk", "what", "which", "who", "with", "you", "your", "want", "get", "help",
  ]);

  /**
   * Words that say what kind of paperwork it is, not what it is about. They help to rank,
   * but do not count as covering the query: "drone licence" is not a match for a dog
   * boarding licence. In stemmed form.
   */
  static GENERIC = new Set([
    "licence", "renewal", "renew", "return", "register", "registration", "insurance", "apply", "application",
    "form", "kit", "guide", "template", "document", "checklist", "free", "cheap", "cheapest", "anyth", "someth", "plainfile",
    "please", "add", "discount", "code", "buy", "read", "before", "pay", "there", "sent", "out", "practise", "way",
  ]);

  /**
   * Words people use that the catalogue spells another way. Each key expands to the
   * listed words. Keep it short and about the catalogue's own subjects.
   */
  static SYNONYMS = {
    license: ["licence"],
    licenses: ["licence"],
    bouncer: ["sia", "door"],
    doorman: ["sia", "door"],
    landlords: ["landlord"],
    rent: ["landlord", "rental"],
    renting: ["landlord", "rental"],
    letting: ["landlord", "rental"],
    airbnb: ["short", "term", "let"],
    mtd: ["making", "tax", "digital"],
    hmrc: ["hmrc"],
    fine: ["penalty"],
    fined: ["penalty"],
    quiz: ["practice", "questions"],
    exam: ["practice", "questions"],
    test: ["practice", "questions"],
    pub: ["licence", "personal"],
    bar: ["licence", "personal"],
    dismissed: ["dismissal"],
    sacked: ["dismissal"],
    fired: ["dismissal"],
    bees: ["beekeeper"],
    bee: ["beekeeper"],
    beekeeping: ["beekeeper"],
    sack: ["dismissal"],
    sacking: ["dismissal"],
    selfemployed: ["sole", "trader"],
    freelancer: ["sole", "trader"],
  };

  /**
   * Create a search over a parsed catalogue.json.
   *
   * :param catalogue: The parsed snapshot with an items list.
   */
  constructor(catalogue) {
    this.catalogue = catalogue;
    this.items = catalogue.items || [];
    this.byId = new Map(this.items.map((item) => [item.id, item]));
    this.index = this.items.map((item) => this.indexItem(item));
    this.docFreq = new Map();
    for (const entry of this.index) {
      for (const word of new Set([...entry.title, ...entry.body])) {
        this.docFreq.set(word, (this.docFreq.get(word) || 0) + 1);
      }
    }
  }

  /**
   * Split text into lower-case search words, with a light stem and no stop words.
   *
   * :param text: Any text.
   * :return: The words.
   */
  static words(text) {
    const out = [];
    for (const raw of String(text || "").toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (raw.length < 2 || CatalogueSearch.STOP.has(raw)) {
        continue;
      }
      out.push(CatalogueSearch.stem(raw));
    }
    return out;
  }

  /**
   * Strip a plural or -ing ending so "landlords" and "landlord" match.
   *
   * :param word: A lower-case word.
   * :return: The stem.
   */
  static stem(word) {
    if (word.length > 5 && word.endsWith("ing")) {
      return word.slice(0, -3);
    }
    if (word.length > 4 && word.endsWith("ies")) {
      return word.slice(0, -3) + "y";
    }
    if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) {
      return word.slice(0, -1);
    }
    return word;
  }

  /**
   * Expand query words with synonyms, before stemming.
   *
   * :param query: The visitor's words.
   * :return: The stemmed query words, synonyms included.
   */
  static queryWords(query) {
    const words = [];
    for (const raw of String(query || "").toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      for (const word of [raw, ...(Object.hasOwn(CatalogueSearch.SYNONYMS, raw) ? CatalogueSearch.SYNONYMS[raw] : [])]) {
        words.push(...CatalogueSearch.words(word));
      }
    }
    return [...new Set(words)];
  }

  /**
   * Build the word lists used to score one item.
   *
   * :param item: A catalogue item.
   * :return: Its title words and body words.
   */
  indexItem(item) {
    const body = [
      item.summary, item.description, item.topic, item.audience,
      ...(item.includes || []),
    ].join(" ");
    return {
      title: CatalogueSearch.words(item.title),
      body: CatalogueSearch.words(body),
    };
  }

  /**
   * Find the items that best match a query.
   *
   * :param args: query (words), optional type, max_price_gbp and limit.
   * :return: The snapshot date and the best items, each as a compact card.
   */
  search(args) {
    const words = CatalogueSearch.queryWords(args.query);
    const limit = Math.min(Math.max(args.limit || 6, 1), 10);
    const total = this.items.length;
    // Coverage is counted on the words that name the subject, when there are any.
    const subject = words.filter((word) => !CatalogueSearch.GENERIC.has(word));
    const counted = new Set(subject.length ? subject : words);
    const scored = [];
    this.items.forEach((item, position) => {
      if (args.type && item.type !== args.type) {
        return;
      }
      if (args.max_price_gbp !== undefined && item.price_gbp !== null && item.price_gbp > args.max_price_gbp) {
        return;
      }
      const entry = this.index[position];
      let score = 0;
      let matched = 0;
      let covered = 0;
      for (const word of words) {
        const idf = Math.log(1 + total / (1 + (this.docFreq.get(word) || 0)));
        const inTitle = entry.title.includes(word);
        const inBody = entry.body.includes(word);
        if (inTitle) {
          score += 4 * idf;
        }
        if (inBody) {
          score += 1.5 * idf;
        }
        if (inTitle || inBody) {
          matched += 1;
          covered += counted.has(word) ? 1 : 0;
        }
      }
      if (score > 0) {
        // Reward items that cover more of the query, not one rare word.
        score *= 0.5 + matched / Math.max(words.length, 1);
        // A paid kit is the answer to "which document"; a guide is the free way in. Keep
        // both visible by letting a kit that a matching guide points to share its score.
        scored.push({ item, score, covered });
      }
    });
    scored.sort((left, right) => right.score - left.score);
    // Share of the visitor's words that the best match contains. Under 0.5 the catalogue
    // probably has nothing for this, and a model that is handed weak matches tends to
    // present them as answers. So the tool itself refuses to call them matches: it says
    // "nothing_fits" and returns no title, price or link at all: a small model that is
    // given the "closest" titles recommends them anyway (seen in the live smoke test).
    const covers = scored.length ? Math.round(100 * scored[0].covered / Math.max(counted.size, 1)) / 100 : 0;
    const base = {
      source: this.catalogue.source,
      fetchedAt: this.catalogue.fetchedAt,
      note: this.catalogue.note,
      best_match_covers: covers,
      searched: this.items.length,
    };
    // One shared word out of two is not a match ("window cleaner" and an appeal "window").
    const tooFew = counted.size > 1 && scored.length > 0 && scored[0].covered < 2;
    if (covers < CatalogueSearch.MIN_COVERAGE || tooFew) {
      return {
        ...base,
        verdict: "nothing_fits",
        instruction: "The catalogue has nothing for this. Tell the visitor so in one sentence, name no product, price or link, and say Plainfiles covers UK compliance paperwork (landlords, employers, licences, tax records, exam practice).",
        matches: [],
      };
    }
    return {
      ...base,
      verdict: "matches",
      matches: scored.slice(0, limit).map((entry) => CatalogueSearch.card(entry.item, entry.score)),
    };
  }

  /**
   * Describe one item compactly, for a search result.
   *
   * :param item: A catalogue item.
   * :param score: Its search score.
   * :return: The card.
   */
  static card(item, score) {
    const card = {
      id: item.id,
      type: item.type,
      title: item.title,
      price: CatalogueSearch.price(item),
      url: item.url,
      summary: item.summary,
    };
    if (item.kit) {
      card.leads_to_kit = item.kit;
    }
    if (item.guides && item.guides.length) {
      card.free_guides = item.guides;
    }
    card.score = Math.round(score * 10) / 10;
    return card;
  }

  /**
   * Show an item's price the way the site does.
   *
   * :param item: A catalogue item.
   * :return: "Free", "£9" or "see the page" for items sold elsewhere.
   */
  static price(item) {
    if (item.price_gbp === null || item.price_gbp === undefined) {
      return "see the page";
    }
    if (item.price_gbp === 0) {
      return "Free";
    }
    return `£${Number.isInteger(item.price_gbp) ? item.price_gbp : item.price_gbp.toFixed(2)}`;
  }

  /**
   * Return one item in full, with the titles of the items it points to.
   *
   * :param id: An item id from a search result.
   * :return: The item, or a refusal that names the problem.
   */
  get(id) {
    const item = this.byId.get(id);
    if (!item) {
      return { ok: false, reason: `No item with id "${id}". Use an id from a search result.` };
    }
    const related = (ids) => (ids || [])
      .map((other) => this.byId.get(other))
      .filter(Boolean)
      .map((other) => ({ id: other.id, title: other.title, price: CatalogueSearch.price(other), url: other.url }));
    return {
      ok: true,
      fetchedAt: this.catalogue.fetchedAt,
      item: {
        id: item.id,
        type: item.type,
        title: item.title,
        price: CatalogueSearch.price(item),
        url: item.url,
        description: item.description,
        formats: item.formats,
        audience: item.audience,
        topic: item.topic,
        includes: item.includes,
        not_included: item.not,
        checked: item.checked,
        free_guides: related(item.guides),
        more_guides: related(item.more_guides),
        part_of_bundle: related(item.bundle_of),
        leads_to_kit: related(item.kit ? [item.kit] : []),
      },
    };
  }
}

/**
 * Picks the catalogue's own facts about the items a reply links to or names. The page shows them
 * under the reply, because a model can describe a real kit wrongly (seen on 22 Dec: a
 * "CCTV policy" in a kit that has none) and no check of prices or links catches that.
 */
export class CatalogueFacts {
  /**
   * Create the lookup for one catalogue.
   *
   * :param catalogue: The parsed catalogue.json.
   */
  constructor(catalogue) {
    this.items = catalogue.items || [];
    this.byUrl = new Map(this.items.map((item) => [LinkGuard.normal(item.url), item]));
  }

  /**
   * Reduce text to its lower-case words, so dashes, curly quotes and odd spaces do not
   * hide a title.
   *
   * :param text: Any text.
   * :return: The words, with one space around each.
   */
  static words(text) {
    return ` ${String(text).toLowerCase().replace(/&/g, " and ").replace(/['\u2018\u2019]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")} `;
  }

  /**
   * Shorten a product title the way people and models do: no "(England)", year, "for small
   * employers" or part after a colon.
   *
   * :param title: A product's full title.
   * :return: The short title, or the full one when little would be left.
   */
  static short(title) {
    const cut = title.replace(/\s*\([^)]*\)\s*$/, "").replace(/\s+20\d\d(-\d\d)?$/, "").replace(/(\b(?:kit|pack|bank|checklist|book))\b(?:\s+for\b|:).*$/i, "$1");
    return CatalogueFacts.words(cut).trim().split(" ").length >= 3 ? cut : title;
  }

  /**
   * Find the items a text names, by full title and then, for products, by short title. The
   * longest title wins its words, so a kit named inside a guide's title does not count.
   *
   * :param text: The reply's text.
   * :return: The items.
   */
  named(text) {
    const names = new Map();
    const add = (name, item) => names.set(name, [...(names.get(name) || []), item]);
    for (const item of this.items) {
      const full = CatalogueFacts.words(item.title);
      const short = CatalogueFacts.words(CatalogueFacts.short(item.title));
      add(full, item);
      if (item.type !== "guide" && short !== full) {
        add(short, item);
      }
    }
    let words = CatalogueFacts.words(text);
    const found = [];
    for (const [name, items] of [...names].sort((left, right) => right[0].length - left[0].length)) {
      if (words.includes(name)) {
        words = words.replaceAll(name, " | ");
        found.push(...items);
      }
    }
    return found;
  }

  /**
   * Find the items a reply is about: the ones it links to, then the ones it names. A model can name a real kit with a made-up link (seen on 22 Dec); the link goes,
   * and the facts must still show.
   *
   * :param urls: The absolute URLs in the reply, in order.
   * :param text: The reply's text.
   * :return: Up to three facts, each once: title, url, price, includes and not.
   */
  forReply(urls, text = "") {
    const linked = urls.map((url) => this.byUrl.get(LinkGuard.normal(url))).filter(Boolean);
    const items = [...new Set([...linked, ...this.named(text)])];
    // Paid items first: their contents and limits are what a visitor needs before buying.
    items.sort((left, right) => (right.price_gbp > 0) - (left.price_gbp > 0));
    return items.slice(0, 3).map((item) => ({
      title: item.title,
      url: item.url,
      price: CatalogueSearch.price(item),
      includes: item.includes || [],
      not: item.not || [],
    }));
  }
}

/**
 * Checks the links in an assistant reply against the catalogue, because a small model can
 * invent a plausible URL. The agents' only source of links is the catalogue, so a link that
 * is not a catalogue URL, a Plainfiles section page or a UK government site goes.
 */
export class LinkGuard {
  /**
   * Addresses written as plain text: with http(s), or a bare Plainfiles or Amazon host.
   */
  static WRITTEN = /https?:\/\/[^\s<>()"']+|(?:[\w-]+\.)*(?:plain-?files[\w-]*|amazon)\.[a-z.]+(?:\/[^\s<>()"']*)?/gi;

  static NOTE = "(link removed: that page is not in the Plainfiles catalogue)";

  static SECTIONS = ["/", "/guides/", "/kits/", "/tools/", "/free-downloads/", "/about/", "/contact/"];

  /**
   * Create a guard for one catalogue.
   *
   * :param catalogue: The parsed catalogue.json.
   */
  constructor(catalogue) {
    this.known = new Set((catalogue.items || []).map((item) => LinkGuard.normal(item.url)));
  }

  /**
   * Reduce a URL to host and path, with no query, no fragment and no trailing slash
   * difference, so ?src= tags and #anchors on a real page still count as that page.
   *
   * :param url: An absolute URL.
   * :return: The key, or null when it is not an http(s) URL.
   */
  static normal(url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (error) {
      return null;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const host = parsed.hostname.replace(/^www\./, "");
    const path = parsed.pathname.endsWith("/") || /\.[a-z0-9]+$/i.test(parsed.pathname) ? parsed.pathname : parsed.pathname + "/";
    return host + path;
  }

  /**
   * Say whether a link may stay in a reply.
   *
   * :param url: The link's absolute URL.
   * :return: True for a catalogue URL, a Plainfiles section page, a UK government site
   *   and a link that is not http(s); false for everything else.
   */
  allows(url) {
    const key = LinkGuard.normal(url);
    if (key === null) {
      return true;
    }
    const host = key.split("/")[0];
    if (/(^|\.)gov\.(uk|scot|wales)$/.test(host)) {
      return true;
    }
    if (host === "plainfiles.co.uk" && LinkGuard.SECTIONS.includes(key.slice(host.length))) {
      return true;
    }
    return this.known.has(key);
  }

  /**
   * Replace addresses written as plain text that may not stay.
   *
   * :param text: Text from one assistant message.
   * :return: The text, with a note in place of each such address.
   */
  clean(text) {
    return String(text).replace(LinkGuard.WRITTEN, (found) => {
      const address = found.replace(/[.,;:!?]+$/, "");
      const full = /^https?:/i.test(address) ? address : `https://${address}`;
      return this.allows(full) ? found : LinkGuard.NOTE + found.slice(address.length);
    });
  }
}

/**
 * Checks the prices in an assistant reply against the catalogue, because a small model can
 * state a made-up price (seen on 8 Dec: "£25" and "£35" for a £19 kit). An amount stays
 * when the catalogue has it, as a price or in a description (such as a £65 government fee),
 * when it is far above any price here (such as "income over £30,000"), or when the words
 * right beside it say it is a penalty, a threshold or the like ("a £200 penalty", "a fine
 * of £200"). Anything else is replaced with a note.
 *
 * It cannot tell that a real price is attached to the wrong item.
 */
export class PriceGuard {
  static OTHER = "(?:penalt(?:y|ies)|thresholds?|income|turnover|fine[sd]?|allowance|profits?|salary|wages?|limit)";

  // "£200 penalty", "£200 late filing penalty", "£900 of qualifying income".
  static OTHER_AFTER = new RegExp(`^(?:\\s+(?:of|in))?(?:\\s+(?!to\\b|and\\b|with\\b|for\\b|a\\b|no\\b)[\\w-]+){0,2}\\s+${PriceGuard.OTHER}\\b`, "i");

  // "a fine of £200", "income over £900", "the threshold is now £900".
  static OTHER_BEFORE = new RegExp(`\\b${PriceGuard.OTHER}(?:\\s+(?:of|is|are|was|were|be|over|above|under|below|up|to|from|at|starts?|more|less|than|about|around|now|currently|an?|extra|another|further)){1,4}\\s*$`, "i");

  static AMOUNT = /(?:[£$€]|\bGBP)\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?|\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?(?:pounds\b|quid\b|GBP\b)/gi;

  static NOTE = "(price removed: check the kit page for the real price)";

  /**
   * Create a guard for one catalogue.
   *
   * :param catalogue: The parsed catalogue.json.
   */
  constructor(catalogue) {
    const items = catalogue.items || [];
    const prices = items.map((item) => item.price_gbp).filter((price) => typeof price === "number");
    this.known = new Set(prices.map((price) => Math.round(price * 100)));
    for (const match of JSON.stringify(items).matchAll(PriceGuard.AMOUNT)) {
      this.known.add(PriceGuard.pence(match));
    }
    // No made-up kit price is plausible above this.
    this.ceiling = 300 * Math.max(...prices, 1);
  }

  /**
   * Read a matched amount in pence.
   *
   * :param match: A match of AMOUNT.
   * :return: The amount in pence.
   */
  static pence(match) {
    const whole = match[1] || match[3];
    const part = match[2] || match[4] || "0";
    return Number(whole.replace(/,/g, "")) * 100 + Number(part.padEnd(2, "0"));
  }

  /**
   * Replace every made-up price in a piece of reply text.
   *
   * :param text: Text from one assistant message (one DOM text node is fine).
   * :param context: The whole paragraph, list item or table row the text is in, so a bold
   *   amount is still read with its sentence. Leave out when text is the whole of it.
   * :return: {text, removed}: the cleaned text and how many amounts were replaced.
   */
  clean(text, context = text) {
    let removed = 0;
    const around = String(context);
    const other = (found) => {
      const at = around.indexOf(found);
      return at >= 0 && (PriceGuard.OTHER_AFTER.test(around.slice(at + found.length)) || PriceGuard.OTHER_BEFORE.test(around.slice(0, at)));
    };
    const out = String(text).replace(PriceGuard.AMOUNT, (...args) => {
      const amount = PriceGuard.pence(args);
      if (this.known.has(amount) || amount > this.ceiling || other(args[0])) {
        return args[0];
      }
      removed += 1;
      return PriceGuard.NOTE;
    });
    return { text: out, removed };
  }
}
