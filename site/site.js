// Mounts the assistant inside the existing page. Load it with:
//   <script type="module" src="site.js"></script>
// The page needs the mount markup in index.html (#agent-app).
// Companion page: no page script to import. Both actions only read the catalogue, so
// there is no irreversible action and no confirmation dialog of our own.

import { CatalogueFacts, LinkGuard, PriceGuard } from "./catalogue-search.js";

/**
 * Boots the browser runtime in the page's assistant section.
 *
 * It points the runtime at this folder, so the manifest, network and actions load from
 * the same place as the page. It also removes links to pages that are not in the
 * catalogue from the assistant's replies (guardLinks).
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key: what the assistant can do here.
   */
  static GREETING = "Tell me what you have to get done, for example \"I rent out a flat in England\" or \"I am revising for the SIA door supervisor exam\". I will find the Plainfiles guide, free checker or kit that fits, with its price, what it leaves out and the link. I cannot sell, take payment or give advice: you buy on plainfiles.co.uk.";

  /**
   * The confirmation dialog's words for each irreversible action. Name each button after
   * what it does, so that "Cancel" never has two meanings. With no irreversible action,
   * leave this empty.
   */
  static DIALOGS = {};

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey
        ? "Assistant needs your AI provider key. Add it in AI model settings below."
        : "Assistant connected to this page.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      AssistantMount.describeChat();
      await AssistantMount.guardLinks(siteBase);
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Tell whether the chat needs the visitor's key before it can answer. This is the same
   * test as the runtime's "API key required" badge in runtime/ui.js.
   *
   * :param engine: The runtime's engine.
   * :return: True when the site uses a real model, does not pay for it, and has no key.
   */
  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  /**
   * Under each reply that links to catalogue items or names them by title, show the catalogue's own price,
   * contents and limits for them. Does nothing when they are already shown.
   *
   * :param messages: The chat's message list.
   * :param facts: The CatalogueFacts to look items up in.
   */
  static showFacts(messages, facts) {
    for (const reply of messages.querySelectorAll(".ns-msg.bot:not(.ns-linker):not(.ns-consent)")) {
      const found = facts.forReply([...reply.querySelectorAll("a[href]")].map((link) => link.href), reply.innerText);
      const key = found.map((item) => item.url).join(" ");
      const next = reply.nextElementSibling;
      const shown = next?.classList.contains("finder-facts") ? next : null;
      if (key === (shown?.dataset.items || "")) {
        continue;
      }
      shown?.remove();
      reply.after(AssistantMount.factBox(found, key));
    }
  }

  /**
   * Build the box of catalogue facts.
   *
   * :param found: The facts from CatalogueFacts.forReply().
   * :param key: What identifies this set of items.
   * :return: The element.
   */
  static factBox(found, key) {
    const make = (tag, text) => {
      const element = document.createElement(tag);
      element.textContent = text;
      return element;
    };
    const box = document.createElement("aside");
    box.className = "finder-facts";
    box.dataset.items = key;
    box.setAttribute("aria-label", "From the catalogue");
    box.append(make("p", "From the catalogue, not written by the AI. If the answer above differs, trust this."));
    for (const item of found) {
      const title = make("a", item.title);
      title.href = item.url;
      const line = document.createElement("p");
      line.append(title, make("strong", ` ${item.price}`));
      box.append(line);
      for (const [label, list] of [["What is in it", item.includes], ["What it does not do", item.not]]) {
        if (list.length) {
          const details = document.createElement("details");
          details.open = label === "What is in it";
          const items = document.createElement("ul");
          items.append(...list.map((text) => make("li", text)));
          details.append(make("summary", label), items);
          box.append(details);
        }
      }
    }
    return box;
  }

  /**
   * Tell screen readers that the chat is a log, so new answers are read out, and name the
   * message box.
   */
  static describeChat() {
    const messages = document.querySelector("#ns-msgs");
    messages?.setAttribute("role", "log");
    messages?.setAttribute("aria-live", "polite");
    messages?.setAttribute("aria-label", "Conversation");
    document.querySelector("#ns-input")?.setAttribute("aria-label", "Your message to the Finder");
  }

  /**
   * Take out of any reply a link that is not in the catalogue (LinkGuard) and a price that
   * is not in it (PriceGuard). A small model can invent a plausible address; the visitor then sees
   * the title and a note, not a dead link. Runs on every new chat message.
   *
   * :param siteBase: The folder this page is served from.
   */
  static async guardLinks(siteBase) {
    const messages = document.querySelector("#ns-msgs");
    if (!messages || typeof MutationObserver === "undefined") {
      return;
    }
    const response = await fetch(new URL("catalogue.json", siteBase), { cache: "no-store" });
    const catalogue = await response.json();
    const guard = new LinkGuard(catalogue);
    const prices = new PriceGuard(catalogue);
    const facts = new CatalogueFacts(catalogue);
    let timer = 0;
    const sweep = () => {
      // The notes hold no amount and no address, so a second sweep changes nothing and the
      // observer does not loop. Tables, choices and other widgets sit in .ns-presentation.
      // The runtime's own cards and "⚠️" notices are not the model's words. A notice is a
      // plain bubble; an answer has .ns-rich, so an answer that opens with "⚠️" is checked.
      for (const reply of messages.querySelectorAll(".ns-msg.bot:not(.ns-linker):not(.ns-consent), .ns-presentation")) {
        if (reply.textContent.startsWith("⚠️") && !reply.matches(".ns-rich, .ns-presentation")) {
          continue;
        }
        for (const link of reply.querySelectorAll("a[href]")) {
          if (!guard.allows(link.href)) {
            const note = document.createElement("span");
            note.textContent = `${link.textContent} ${LinkGuard.NOTE}`;
            note.className = "link-removed";
            link.replaceWith(note);
          }
        }
        const walker = document.createTreeWalker(reply, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const block = node.parentElement.closest("p, li, tr, h1, h2, h3, h4, button, label, dd") || node.parentElement;
          const text = guard.clean(prices.clean(node.nodeValue, block.textContent).text);
          if (text !== node.nodeValue) {
            node.nodeValue = text;
          }
        }
        // An amount split by formatting, such as £ then a bold 25, shows only in the whole
        // line. Such a line loses its formatting and keeps its words.
        for (const line of reply.querySelectorAll("p, li, td, th, h1, h2, h3, h4, button, label, dd")) {
          const whole = line.querySelector("p, li, td, div, input") ? { removed: 0 } : prices.clean(line.innerText);
          if (whole.removed) {
            line.textContent = whole.text;
          }
        }
      }
      // Wait until the reply has stopped growing before adding the facts under it.
      clearTimeout(timer);
      timer = setTimeout(AssistantMount.showFacts, 500, messages, facts);
    };
    new MutationObserver(sweep).observe(messages, { childList: true, subtree: true, characterData: true });
    sweep();
  }

  /**
   * Replace the runtime's general first chat message with GREETING. "New chat" keeps the
   * first message, so the greeting stays for the whole visit.
   */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  /**
   * Ask the visitor to confirm actions before they run. One of this page's actions listed
   * in DIALOGS gets this page's dialog. Anything else, such as a partner site's action,
   * gets the runtime's own dialog.
   *
   * :param items: The actions waiting for confirmation, each with action, origin, effect
   *   and arguments.
   * :return: True when the visitor confirms.
   * :raises Error: The site's reason, when its own check refuses the action, or when a
   *   chat form bundles one of this page's DIALOGS actions with other actions.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    // This page's dialog shows one action with its details and runs the site's own check.
    // A chat form that bundles such an action with others would skip both, so nothing
    // runs.
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    // A partner's action can have the same name as one of this page's. It gets the
    // runtime's dialog, which names the partner's origin, and this page's check never runs.
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        // A dialog would offer a button that cannot work. The runtime runs nothing
        // and gives the agent this reason as an "Error from tool" message.
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a partner site.
   * Focus the card while it waits, then put focus back in the chat.
   *
   * :param info: What the card shows, such as the partner's label and host and the request.
   * :return: The card's answer, unchanged: "allow", "always" or "decline". The runtime
   *   declines the call when this returns anything else.
   */
  static async consent(info) {
    // defaultConsent() adds the card at once. The card has no role, and the stylesheet
    // hides the status line while it waits, so name the card and focus its title.
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    // Answering the card removes its buttons, so focus may fall to the page body.
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Name the newest consent card after its title, for screen readers. Move focus to that
   * title when focus is in the chat or on the page body, not from the page's own form.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    // A visitor typing in the page's own form keeps focus, and their keystrokes.
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    // tabIndex -1 lets the title take focus. Enter cannot activate a title, so a stray
    // Enter answers nothing.
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Work out what the dialog says for one action: its words from DIALOGS, the readable
   * details and the exact call. This is plain data, so tests can check it.
   *
   * :param item: An action waiting for confirmation, with action, origin, effect and
   *   arguments.
   * :return: The title, sentence, button labels, details, exact call text and the
   *   site's refusal, if any.
   */
  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      // The dialog then opens the exact call, and the visitor decides.
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details: details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Give the readable details of one irreversible action, such as items, total, name,
   * email and what undoing it would cost, from the page's own read-only operations, so
   * no rule is copied here. When the operation's own check refuses the call, return
   * {refusal: reason}, and review() opens no dialog.
   *
   * :param action: The action name.
   * :param args: The action's arguments.
   * :return: Details by label, {refusal: reason}, or {} when the action has none.
   */
  static reviewDetails(action, args) {
    // No action here is irreversible, so there is nothing to review.
    return {};
  }

  /**
   * Open the confirmation dialog: a question, a plain sentence, the readable details,
   * the exact call under "Technical details", and two buttons.
   *
   * :param content: What the dialog says, from dialogContent().
   * :param resolve: Receives true when the visitor confirms, and false otherwise.
   */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      // Without readable details, open the exact call, so the visitor still sees it.
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    // Escape also closes the dialog, without "confirm".
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * Remove the closed dialog and report the visitor's choice.
   *
   * :param dialog: The dialog that just closed.
   * :param resolve: Receives true when the visitor pressed the confirm button.
   */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /**
   * Put focus back in the chat input when a dialog or the consent card left it on the
   * page body. A chat form disables its controls when it is sent, so focus can fall to
   * the body, and the next Tab would start at the top of the page.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
