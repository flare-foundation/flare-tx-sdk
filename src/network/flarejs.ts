import { Context, evm, pvm, info, type Utxo, utils as futils } from "@flarenetwork/flarejs";

/** The maximal number of outputs returned by the node in one response */
const UTXO_PAGE_SIZE = 1024;

export class Flarejs {
  constructor(rpc: string, hrp: string) {
    this._uri = new URL(rpc).origin;
    this._hrp = hrp;
    this.infoApi = new info.InfoApi(this._uri);
    this.evm = evm;
    this.evmApi = new evm.EVMApi(this._uri);
    this.pvm = pvm;
    this.pvmApi = new pvm.PVMApi(this._uri);
  }

  private _uri: string;
  private _hrp: string;

  private _context: Context.Context;

  infoApi: info.InfoApi;

  evm: typeof evm;
  evmApi: evm.EVMApi;

  pvm: typeof pvm;
  pvmApi: pvm.PVMApi;

  private async _initContext(): Promise<void> {
    if (this._context === undefined) {
      this._context = await Context.getContextFromURI(this._uri);
      if (this._context.hrp !== this._hrp) {
        throw new Error(`The HRP of the node's network is ${this._context.hrp} but expected to be ${this._hrp}`);
      }
    }
  }

  async getContext(): Promise<Context.Context> {
    await this._initContext();
    return this._context;
  }

  async getPChainId(): Promise<number> {
    await this._initContext();
    return this._context.networkID;
  }

  async getCBlockchainId(): Promise<string> {
    await this._initContext();
    return this._context.cBlockchainID;
  }

  async getPBlockchainId(): Promise<string> {
    await this._initContext();
    return this._context.pBlockchainID;
  }

  async getAssetId(): Promise<string> {
    await this._initContext();
    return this._context.avaxAssetID;
  }

  async getPUtxos(pAddress: string): Promise<Array<Utxo>> {
    const addresses = [`P-${pAddress}`];
    const utxos = new Map<string, Utxo>();
    let startIndex: { address: string; utxo: string } | undefined;
    while (true) {
      const page = await this.pvmApi.getUTXOs({ addresses, limit: UTXO_PAGE_SIZE, startIndex });
      const count = utxos.size;
      for (const utxo of page.utxos) {
        utxos.set(utxo.ID(), utxo);
      }
      // a page that is not full is the last one, and a page without new outputs
      // (not expected from the node) must not lead to an endless loop
      if (page.utxos.length < UTXO_PAGE_SIZE || utxos.size === count) {
        break;
      }
      startIndex = page.endIndex;
    }
    return [...utxos.values()];
  }

  async getPBalance(pAddress: string): Promise<bigint> {
    const assetId = await this.getAssetId();
    let balance = BigInt(0);
    for (const utxo of await this.getPUtxos(pAddress)) {
      if (utxo.getAssetId() !== assetId) {
        continue;
      }
      const out = utxo.output;
      if (futils.isTransferOut(out) || futils.isStakeableLockOut(out)) {
        balance += out.amount();
      }
    }
    return balance * BigInt(1e9);
  }

  async getBaseTxFee(): Promise<bigint> {
    const feeState = await this.pvmApi.getFeeState();
    return feeState.price * BigInt(1e9);
  }

  async getFeeState(extraRel?: number): Promise<pvm.FeeState> {
    const feeState = await this.pvmApi.getFeeState();
    if (extraRel) {
      feeState.price = BigInt(Math.ceil(Number(feeState.price) * (1 + extraRel)));
    }
    return feeState;
  }
}
