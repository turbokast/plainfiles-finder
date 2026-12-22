// The actions this site shares with other agent sites, through its action bridge.
// The build names this file in bridge/agent-manifest.json. When another site's assistant
// calls the Plainfiles Finder, the bridge loads this file in a hidden frame on this site's
// origin, which has no page. Only the names in the manifest's "actions.agentTools" reach
// a partner's agents.
//
// Both reads return only what the public plainfiles.co.uk pages already show (titles,
// prices, links, short descriptions), and nothing about any visitor, so they are shared
// with every site ("*"). There are no writes: the Finder can sell and change nothing.
import { FinderActions } from "../site-actions.js";

/**
 * Shares the catalogue search and the one-item read with the sites that call this network.
 */
class BridgeActions {
  /**
   * Every site on the web: the reads return only what the public pages show.
   */
  static EVERY_SITE = ["*"];

  /**
   * Register the two shared reads, under the same names and inputs as the page's own
   * actions, so the network's instructions fit both.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    const placeholder = { search: null };
    for (const definition of [FinderActions.searchAction(placeholder), FinderActions.itemAction(placeholder)]) {
      const run = definition.execute;
      actions.register({
        ...definition,
        availability: "bridge",
        callerOrigins: BridgeActions.EVERY_SITE,
        execute: BridgeActions.loadThen.bind(null, run),
      });
    }
  }

  /**
   * Load the catalogue snapshot from this site once, then run the read.
   *
   * :param run: The page's own read function.
   * :param args: The validated arguments.
   * :return: The read's result.
   */
  static async loadThen(run, args) {
    if (!FinderActions.search) {
      FinderActions.useCatalogue(await FinderActions.load());
    }
    return run(args);
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
