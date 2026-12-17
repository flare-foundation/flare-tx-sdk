import {
  type avaxSerial,
  type Common,
  messageHashFromUnsignedTx,
  type UnsignedTx,
  utils as futils,
} from "@flarenetwork/flarejs";
import { ethers } from "ethers";
import type { Wallet } from "../wallet";
import { Account } from "./account";
import type { AfterTxSubmission } from "./callback";
import type { NetworkCore } from "./core";
import { QR } from "./qrcode";
import { Signature } from "./sign";

/**
 * Helper functions for transactions in the Avalanche encoding (P-chain transactions and
 * C-chain export and import transactions).
 */
export class AvaxTx {
  /**
   * Computes the id of a signed transaction.
   * @param signedTx The signed transaction in the hexadecimal encoding or as bytes.
   * @returns The transaction id in the CB58 encoding (base58 with a checksum).
   */
  static getTxId(signedTx: string | Uint8Array): string {
    const hash = ethers.getBytes(ethers.sha256(signedTx));
    return futils.base58.encode(futils.addChecksum(hash));
  }

  /**
   * Checks if the given value is a transaction id in the CB58 encoding.
   * @param value The value to check.
   * @returns `true` if `value` encodes 32 bytes with a valid checksum, and `false` otherwise.
   */
  static isTxId(value: string): boolean {
    let bytes: Uint8Array;
    try {
      bytes = futils.base58.decode(value);
    } catch {
      return false;
    }
    if (bytes.length !== 36) {
      return false;
    }
    return ethers.hexlify(futils.addChecksum(bytes.slice(0, 32))) === ethers.hexlify(bytes);
  }

  /**
   * Returns the unsigned part of a transaction in the hexadecimal encoding, which is the same
   * encoding as the one used for the property `unsignedTxHex` of a signature request.
   * @param tx The transaction (e.g., the property `unsignedTx` of a signed transaction).
   * @returns The unsigned transaction in the hexadecimal encoding.
   */
  static getUnsignedTxHex(tx: Common.Transaction): string {
    return ethers.hexlify(futils.packTx(tx));
  }

  /**
   * Returns the hexadecimal encodings of a signed transaction and its unsigned part, after checking
   * that the signed transaction has the given id.
   * @param txId The expected transaction id.
   * @param signedTx The signed transaction.
   * @returns The signed and the unsigned transaction in the hexadecimal encoding.
   */
  static getTxHexes(txId: string, signedTx: avaxSerial.SignedTx): { signedTxHex: string; unsignedTxHex: string } {
    const signedTxHex = ethers.hexlify(signedTx.toBytes());
    const signedTxId = AvaxTx.getTxId(signedTxHex);
    if (signedTxId !== txId) {
      throw new Error(`The transaction returned by the node has id ${signedTxId} instead of ${txId}`);
    }
    const unsignedTxHex = AvaxTx.getUnsignedTxHex(signedTx.unsignedTx);
    return { signedTxHex, unsignedTxHex };
  }

  /**
   * Signs the transaction with the wallet and invokes the callbacks before the signature and before the submission.
   * @param core The network core with the callbacks.
   * @param wallet The wallet that signs the transaction.
   * @param account The signer's account.
   * @param unsignedTx The unsigned transaction.
   * @param txType The transaction type.
   * @returns The data on the signed transaction for the callbacks after the submission, or `null` if a callback
   * stopped the execution.
   */
  static async sign(
    core: NetworkCore,
    wallet: Wallet,
    account: Account,
    unsignedTx: UnsignedTx,
    txType: string
  ): Promise<AfterTxSubmission | null> {
    const unsignedTxHex = ethers.hexlify(unsignedTx.toBytes());
    const txRequestId = ethers.hexlify(messageHashFromUnsignedTx(unsignedTx));

    if (core.beforeTxSignature) {
      const verificationQRCode = await QR.generateCodeForTxVerification(unsignedTxHex);
      const proceed = await core.beforeTxSignature({ txType, txRequestId, unsignedTxHex, verificationQRCode });
      if (!proceed) {
        return null;
      }
    }

    const signature = await Signature.signAvaxTx(wallet, unsignedTxHex, txRequestId, account.publicKey);
    AvaxTx.addSignature(unsignedTx, account.publicKey, signature);
    const signedTxHex = ethers.hexlify(unsignedTx.getSignedTx().toBytes());
    const txId = AvaxTx.getTxId(signedTxHex);

    if (core.beforeTxSubmission) {
      const proceed = await core.beforeTxSubmission({ txType, txRequestId, unsignedTxHex, signedTxHex, txId });
      if (!proceed) {
        return null;
      }
    }

    return { txType, txRequestId, unsignedTxHex, signedTxHex, txId, txChangedFromRequest: false };
  }

  /**
   * Returns the signed transaction in the encoding for submission to the node (with a checksum).
   * @param signedTxHex The signed transaction in the hexadecimal encoding.
   * @returns The transaction for submission.
   */
  static getTxForSubmission(signedTxHex: string): string {
    return ethers.hexlify(futils.addChecksum(ethers.getBytes(signedTxHex)));
  }

  /**
   * Checks that the id of the submitted transaction returned by the node is the expected one.
   * @param txId The expected transaction id.
   * @param submittedTxId The transaction id returned by the node.
   */
  static checkSubmittedTxId(txId: string, submittedTxId: string): void {
    if (submittedTxId !== txId) {
      throw new Error(`The node returned the id ${submittedTxId} of the submitted transaction instead of ${txId}`);
    }
  }

  /**
   * Adds a signature to the unsigned transaction at all positions that require the signature of
   * the given public key.
   * @param unsignedTx The unsigned transaction.
   * @param publicKey The signer's public key in the hexadecimal encoding.
   * @param signature The signature in the hexadecimal encoding.
   */
  static addSignature(unsignedTx: UnsignedTx, publicKey: string, signature: string): void {
    const compressedPublicKey = Account.getPublicKey(publicKey, true);
    const coordinates = unsignedTx.getSigIndicesForPubKey(ethers.getBytes(compressedPublicKey));
    if (coordinates) {
      const sig = ethers.Signature.from(signature);
      const sigBytes = ethers.getBytes(ethers.concat([sig.r, sig.s, `0x0${sig.yParity}`]));
      coordinates.forEach(([index, subIndex]) => {
        unsignedTx.addSignatureAt(sigBytes, index, subIndex);
      });
    }
  }
}
