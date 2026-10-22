import { ethers } from "ethers";
import { NetworkBased } from "../core";

/**
 * Client for the Etherscan compatible API of a C-chain block explorer.
 */
export class Explorer extends NetworkBased {
  private static REQUEST_TIMEOUT_MS = 20000;
  // Listing transactions of a busy address over the whole chain may time out on the explorer,
  // so the search starts with the most recent blocks and widens until the genesis block.
  private static SEARCH_WINDOWS = [50000, 1000000];

  /**
   * Returns the hash of the most recent transaction sent from the given address.
   * @param cAddress A C-chain address in hexadecimal encoding.
   * @param currentBlock The number of the current block on the C-chain.
   * @returns The transaction hash or null if the explorer does not list any transaction sent from the address.
   */
  async getLastTxHashSentFrom(cAddress: string, currentBlock: number): Promise<string | null> {
    for (const window of [...Explorer.SEARCH_WINDOWS, currentBlock]) {
      const startBlock = Math.max(currentBlock - window, 0);
      const txs = await this._getTxList(cAddress, startBlock);
      const sent = txs.find((tx) => ethers.getAddress(tx.from) === ethers.getAddress(cAddress));
      if (sent) {
        return sent.hash;
      }
      if (startBlock === 0) {
        break;
      }
    }
    return null;
  }

  private async _getTxList(cAddress: string, startBlock: number): Promise<Array<{ hash: string; from: string }>> {
    const baseUrl = this._core.const.api_ExplorerBaseUrl;
    if (!baseUrl) {
      throw new Error("The block explorer url (api_ExplorerBaseUrl) is not set");
    }
    const params = new URLSearchParams({
      module: "account",
      action: "txlist",
      address: cAddress,
      startblock: startBlock.toString(),
      filter_by: "from",
      sort: "desc",
      page: "1",
      offset: "1",
    });
    let response: Response;
    let json: any;
    try {
      response = await fetch(`${baseUrl}/api?${params}`, {
        signal: AbortSignal.timeout(Explorer.REQUEST_TIMEOUT_MS),
      });
      json = await response.json();
    } catch (e) {
      throw new Error(
        response
          ? `The block explorer responded with status ${response.status} (${e})`
          : `The block explorer is not reachable (${e})`
      );
    }
    if (json?.status === "1" && Array.isArray(json.result)) {
      return json.result;
    }
    if (json?.status === "0" && Array.isArray(json.result) && json.result.length === 0) {
      return [];
    }
    throw new Error(`The block explorer returned an error: ${json?.message ?? "unknown response"}`);
  }
}
