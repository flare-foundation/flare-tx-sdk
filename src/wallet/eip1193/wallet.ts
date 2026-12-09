import type { Wallet } from "../";
import { type AccessList, ethers, JsonRpcProvider, SigningKey, Transaction } from "ethers";
import { EIP1193Based, type EIP1193Core } from "./core";
import { Chain } from "./chain";

/**
 * The transaction fields of an `eth_sendTransaction` request, with quantities in the hexadecimal encoding.
 */
export type EthSendTransactionParams = {
  from: string;
  to?: string; // omitted for contract creation
  gas: string;
  value: string;
  data: string;
  chainId?: string; // omitted for legacy transactions without a chain id
  type: string;
  nonce?: string; // not set by getSendTransactionParams (the wallet determines the nonce)
  gasPrice?: string; // provided for transactions of type 0 and 1
  maxFeePerGas?: string; // provided for transactions of type 2
  maxPriorityFeePerGas?: string; // provided for transactions of type 2
  accessList?: AccessList; // provided if not empty
};

/**
 * The class that implements {@link Wallet} and represents an EIP-1193 account.
 */
export class EIP1193Wallet extends EIP1193Based implements Wallet {
  constructor(core: EIP1193Core, address: string) {
    super(core);
    this._address = address;
  }

  protected _address: string;
  protected _publicKey: string;

  /**
   * Returns the C-chain address of the wallet.
   * @returns The C-chain address in the hexadecimal encoding.
   */
  async getCAddress(): Promise<string> {
    return this._address;
  }

  /**
   * Returns the public key of the wallet.
   * @returns The public key in the hexadecimal encoding.
   * @remark When called for the first time, the function requests a message signature,
   * from which the public key is recovered.
   */
  async getPublicKey(): Promise<string> {
    if (!this._publicKey) {
      this._publicKey = await this._recoverPublicKeyFromTx();
    }
    if (!this._publicKey) {
      this._publicKey = await this._recoverPublicKeyFromMsg();
    }
    return this._publicKey;
  }

  /**
   * Signs a message with ETH prefix.
   * @param message UTF8 encoded message.
   * @returns The signature in hexadecimal encoding.
   */
  async signEthMessage(message: string): Promise<string> {
    const request = {
      method: "personal_sign",
      params: [this._hexUtf8(message), this._address],
    };
    const signature = await this._core.requestSignature(request, this._address);
    return String(signature);
  }

  /**
   * Signs and submits a C-chain (Ethereum Virtual Machine) transaction.
   * @param tx Unsigned C-chain (EVM) transaction in hexadecimal encoding.
   * @returns The transaction id in hexadecimal encoding.
   * @remark The wallet determines the nonce (see {@link EIP1193Wallet.getSendTransactionParams}).
   */
  async signAndSubmitCTransaction(tx: string): Promise<string> {
    const transaction = EIP1193Wallet.getSendTransactionParams(tx, this._address);
    const sendTransactionRequest = {
      method: "eth_sendTransaction",
      params: [transaction],
    };
    await this._core.switchChain(Transaction.from(tx).chainId);
    const txId = await this._core.requestSignature(sendTransactionRequest, this._address);
    return String(txId);
  }

  /**
   * Converts an unsigned C-chain (EVM) transaction to the transaction fields of an `eth_sendTransaction` request.
   * @param unsignedTxHex Unsigned C-chain (EVM) transaction of type 0, 1 or 2 in hexadecimal encoding.
   * @param from The address of the sender.
   * @returns The transaction fields.
   * @remark The nonce is not included, since wallets that submit transactions keep track of the nonces of their
   * accounts (including the transactions not yet known to the network) and assign the nonce when the transaction
   * is approved. If the wallet should use the nonce of the unsigned transaction, add it to the result as
   * `nonce: ethers.toQuantity(Transaction.from(unsignedTxHex).nonce)`.
   */
  static getSendTransactionParams(unsignedTxHex: string, from: string): EthSendTransactionParams {
    const tx = Transaction.from(unsignedTxHex);
    if (tx.type !== 0 && tx.type !== 1 && tx.type !== 2) {
      throw new Error(`A transaction of type ${tx.type} cannot be submitted with 'eth_sendTransaction'`);
    }
    return {
      from,
      ...(tx.to ? { to: tx.to } : {}),
      gas: ethers.toQuantity(tx.gasLimit),
      value: ethers.toQuantity(tx.value),
      data: tx.data,
      ...(tx.chainId !== BigInt(0) ? { chainId: ethers.toQuantity(tx.chainId) } : {}),
      type: ethers.toQuantity(tx.type),
      ...(tx.type === 2
        ? {
            maxFeePerGas: ethers.toQuantity(tx.maxFeePerGas),
            maxPriorityFeePerGas: ethers.toQuantity(tx.maxPriorityFeePerGas),
          }
        : { gasPrice: ethers.toQuantity(tx.gasPrice) }),
      ...(tx.type !== 0 && tx.accessList?.length > 0 ? { accessList: tx.accessList } : {}),
    };
  }

  protected async _recoverPublicKeyFromTx(): Promise<string> {
    for (const chainId of Chain.getChainIds()) {
      const chainNumber = BigInt(parseInt(chainId, 16));
      const chainData = Chain.getChainData(chainNumber);
      if (chainData.blockExplorerUrls.length === 0) {
        continue;
      }
      if (chainData.rpcUrls.length === 0) {
        continue;
      }

      let response: any;
      try {
        const explorerUrl = chainData.blockExplorerUrls[0];
        const data = await fetch(`${explorerUrl}api?module=account&action=txlist&address=${this._address}`);
        response = await data.json();
      } catch {
        continue;
      }
      if (response.status !== "1") {
        continue;
      }
      const txsResponse = response.result as Array<any>;
      const txs = txsResponse
        .filter((tx: { from: string }) => ethers.getAddress(tx.from) === ethers.getAddress(this._address))
        .map((tx: { hash: any }) => tx.hash);
      if (txs.length === 0) {
        continue;
      }

      const provider = new JsonRpcProvider(chainData.rpcUrls[0]);
      let tx: Transaction;
      try {
        const txResponse = await provider.getTransaction(txs[0]);
        tx = Transaction.from(txResponse);
      } catch {
        continue;
      }
      const publicKey = tx.fromPublicKey;
      if (ethers.computeAddress(publicKey) !== ethers.getAddress(this._address)) {
        continue;
      }
      return publicKey;
    }
    return null;
  }

  protected async _recoverPublicKeyFromMsg(): Promise<string> {
    const msg = "Please sign this message in order to obtain the public key associated with your account.";
    const signature = await this.signEthMessage(msg);
    const ethMsg = `\x19Ethereum Signed Message:\n${msg.length}${msg}`;
    const digest = ethers.id(ethMsg);
    const publicKey = SigningKey.recoverPublicKey(digest, signature);
    if (ethers.computeAddress(publicKey) !== ethers.getAddress(this._address)) {
      return null;
    }
    return publicKey;
  }

  protected _hexUtf8(utf8String: string): string {
    return ethers.hexlify(ethers.toUtf8Bytes(utf8String));
  }
}
