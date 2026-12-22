// The parts of the page that need no AI: the example questions fill the message box, and
// the plain search runs the matcher's own search and lists what it finds.
import { FinderActions } from "./site-actions.js";
import { AssistantMount } from "./site.js";

/**
 * Wires the example buttons and the plain catalogue search.
 */
export class PlainSearch {
  /**
   * Attach the page's listeners.
   */
  static start() {
    for (const button of document.querySelectorAll("button.ask")) {
      button.addEventListener("click", PlainSearch.fill);
    }
    document.querySelector("#plain-form").addEventListener("submit", PlainSearch.submit);
  }

  /**
   * Put an example question in the message box. Nothing is sent: the visitor presses Send.
   * Without a key, run the plain search on it instead.
   *
   * :param event: The click.
   */
  static fill(event) {
    const input = document.querySelector("#ns-input");
    const engine = AssistantMount.engine;
    if (!input || !engine || AssistantMount.needsKey(engine)) {
      // The chat cannot answer without a key, so answer with the plain search.
      document.querySelector("#plain-query").value = event.currentTarget.textContent;
      document.querySelector("#plain-form").requestSubmit();
      document.querySelector("#search-heading").scrollIntoView({ block: "start" });
      return;
    }
    input.value = event.currentTarget.textContent;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.scrollIntoView({ block: "center" });
    input.focus();
  }

  /**
   * Search the catalogue and show the matches.
   *
   * :param event: The form's submit event.
   */
  static async submit(event) {
    event.preventDefault();
    const box = document.querySelector("#plain-results");
    const query = document.querySelector("#plain-query").value.trim();
    if (query.length < 2) {
      return;
    }
    try {
      box.replaceChildren(PlainSearch.render(await PlainSearch.find(query)));
    } catch (error) {
      console.error("Plain search failed", error);
      box.textContent = "The catalogue could not load. Please reload the page and try again.";
    }
  }

  /**
   * Run the search the matcher uses.
   *
   * :param query: What the visitor typed.
   * :return: The search result.
   */
  static async find(query) {
    if (!FinderActions.search) {
      FinderActions.useCatalogue(await FinderActions.load());
    }
    return FinderActions.runSearch({ query, limit: 4 });
  }

  /**
   * Build the list of matches, as text and links only.
   *
   * :param result: The search result.
   * :return: The element to show.
   */
  static render(result) {
    if (result.matches.length === 0) {
      const none = document.createElement("p");
      none.textContent = "Nothing in the Plainfiles catalogue fits that. Try other words, or say who you are and where.";
      return none;
    }
    const box = document.createElement("div");
    if (result.best_match_covers < 0.7) {
      const note = document.createElement("p");
      note.textContent = "Nothing here covers all of your words. These are the closest, and may not fit:";
      box.append(note);
    }
    const list = document.createElement("ul");
    for (const match of result.matches) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = match.url;
      link.textContent = match.title;
      const price = document.createElement("strong");
      price.textContent = ` ${match.price}`;
      const summary = document.createElement("p");
      summary.textContent = match.summary;
      item.append(link, price, summary);
      list.append(item);
    }
    box.append(list);
    return box;
  }
}

if (typeof window !== "undefined") {
  PlainSearch.start();
}
