// Registers this site's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Both actions only read catalogue.json, a public snapshot of plainfiles.co.uk, so both
// are "read": they change nothing and run without asking the visitor.
import { CatalogueSearch } from "./catalogue-search.js";

/**
 * The Plainfiles Finder's site actions: search the catalogue, and read one item.
 */
export class FinderActions {
  /**
   * Register the two read actions.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   * :return: A promise that resolves when both actions are registered.
   */
  static async registerActions(actions) {
    const search = FinderActions.search || (FinderActions.search = new CatalogueSearch(await FinderActions.load()));
    actions.register(FinderActions.searchAction(search));
    actions.register(FinderActions.itemAction(search));
  }

  /**
   * Use a catalogue already in memory, for Node tests, which cannot fetch file URLs.
   *
   * :param catalogue: The parsed catalogue.json.
   */
  static useCatalogue(catalogue) {
    FinderActions.search = new CatalogueSearch(catalogue);
  }

  /**
   * Fetch catalogue.json from beside this module.
   *
   * :return: The parsed catalogue.
   * :raises Error: When the file cannot be loaded.
   */
  static async load() {
    const response = await fetch(new URL("./catalogue.json", import.meta.url), { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`catalogue.json is unavailable: HTTP ${response.status}.`);
    }
    return response.json();
  }

  /**
   * Describe the search action.
   *
   * :param search: The CatalogueSearch to run.
   * :return: The action definition.
   */
  static searchAction(search) {
    return {
      name: "search_catalogue",
      description: "Search the public Plainfiles catalogue (paid kits, free guides, free checkers, paperback logbooks). Call it before recommending anything, with the visitor's situation in a few plain words, such as \"register rental property England\". Returns verdict \"matches\" with up to 6 matches (id, type, title, price, URL, one-line summary), or verdict \"nothing_fits\" with no matches: then tell the visitor the catalogue has nothing for this and do not recommend anything. A paid kit and the free guide that leads to it are separate matches. Changes nothing. Call it again for a different angle.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: {
            type: "string",
            minLength: 2,
            maxLength: 200,
            description: "The visitor's situation in a few plain words: who they are, what they must do, where (England, Scotland, UK).",
          },
          type: {
            type: "string",
            enum: ["kit", "guide", "free_tool", "paperback_logbook"],
            description: "Only this kind of item. Leave out to search everything.",
          },
          max_price_gbp: {
            type: "number",
            minimum: 0,
            description: "Only items at or under this price in pounds. Leave out for no limit.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 10,
            description: "How many matches to return. Leave out for 6.",
          },
        },
      },
      execute: FinderActions.runSearch,
    };
  }

  /**
   * Describe the one-item action.
   *
   * :param search: The CatalogueSearch to read from.
   * :return: The action definition.
   */
  static itemAction(search) {
    return {
      name: "get_item",
      description: "Read one catalogue item in full: what it contains, what it is NOT, its format, price and URL, and the free guides or kit it connects to. Call it for the one or two items you will recommend, with an id from search_catalogue, so you can say what it does not cover. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: {
          id: {
            type: "string",
            minLength: 3,
            maxLength: 160,
            description: "An item id from search_catalogue, such as \"kit:landlord-register-prep-kit\".",
          },
        },
      },
      execute: FinderActions.runItem,
    };
  }

  /**
   * Run the search.
   *
   * :param args: The validated arguments.
   * :return: The matches.
   */
  static async runSearch(args) {
    return FinderActions.search.search(args);
  }

  /**
   * Read one item. An unknown id is a refusal, not an error: nothing was attempted.
   *
   * :param args: The validated arguments.
   * :return: The item, or {ok: false, reason}.
   */
  static async runItem(args) {
    return FinderActions.search.get(args.id);
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = FinderActions.registerActions;
