import type { Wallet } from "../../../wallet";
import type { Account } from "../../account";
import { type NetworkCore, NetworkBased } from "../../core";
import { TxType } from "../../txtype";
import { Export } from "./export";
import { Import } from "./import";
import { Utils } from "../../utils";
import { type pvmSerial, TypeSymbols, type UnsignedTx } from "@flarenetwork/flarejs";
import { Delegator } from "./delegator";
import { Transfer } from "./transfer";
import { Validator } from "./validator";
import { AvaxTx } from "../../avax";
import { type TransactionInfo, TransactionStatus } from "../../iotype";

export class Transactions extends NetworkBased {
  constructor(network: NetworkCore) {
    super(network);
    this._transfer = new Transfer(network);
    this._export = new Export(network);
    this._import = new Import(network);
    this._delegator = new Delegator(network);
    this._validator = new Validator(network);
  }

  private _transfer: Transfer;
  private _export: Export;
  private _import: Import;
  private _delegator: Delegator;
  private _validator: Validator;

  async transfer(wallet: Wallet, account: Account, recipient: string, amount?: bigint): Promise<void> {
    let unsignedTx: UnsignedTx;
    if (amount !== undefined && amount !== null) {
      unsignedTx = await this._transfer.getTx(account.pAddress, recipient, amount);
    } else {
      const balance = await this._core.flarejs.getPBalance(account.pAddress);
      const fee = this._core.const.pvmAllocatedFee;
      const amountToTransfer = balance - fee;
      if (amountToTransfer <= BigInt(0)) {
        throw new Error("The balance on the P-chain is too low to cover the transaction fee");
      }
      unsignedTx = await this._transfer.getTx(account.pAddress, recipient, amountToTransfer);
    }
    await this._signAndSubmitAvaxTx(wallet, account, unsignedTx, TxType.TRANSFER_PASSET);
  }

  async exportFromP(wallet: Wallet, account: Account, amount: bigint): Promise<boolean> {
    const unsignedTx = await this._export.getTx(account.pAddress, amount);
    return this._signAndSubmitAvaxTx(wallet, account, unsignedTx, TxType.EXPORT_P);
  }

  async importToP(wallet: Wallet, account: Account): Promise<boolean> {
    const unsignedTx = await this._import.getTx(account.pAddress);
    return this._signAndSubmitAvaxTx(wallet, account, unsignedTx, TxType.IMPORT_P);
  }

  async delegateOnP(
    wallet: Wallet,
    account: Account,
    amount: bigint,
    nodeId: string,
    startTime: bigint,
    endTime: bigint
  ): Promise<void> {
    const unsignedTx = await this._delegator.getTx(account.pAddress, amount, nodeId, startTime, endTime);
    await this._signAndSubmitAvaxTx(wallet, account, unsignedTx, TxType.ADD_DELEGATOR_P);
  }

  async addValidatorOnP(
    wallet: Wallet,
    account: Account,
    amount: bigint,
    nodeId: string,
    startTime: bigint,
    endTime: bigint,
    delegationFee: bigint,
    popBLSPublicKey: string,
    popBLSSignature: string
  ): Promise<void> {
    const unsignedTx = await this._validator.getAddPermissionlessValidatorTx(
      account.pAddress,
      amount,
      nodeId,
      startTime,
      endTime,
      delegationFee,
      popBLSPublicKey,
      popBLSSignature
    );
    await this._signAndSubmitAvaxTx(wallet, account, unsignedTx, TxType.ADD_VALIDATOR_P);
  }

  async addAutoRenewedValidatorOnP(
    wallet: Wallet,
    account: Account,
    amount: bigint,
    nodeId: string,
    period: bigint,
    delegationFee: bigint,
    popBLSPublicKey: string,
    popBLSSignature: string
  ): Promise<void> {
    const unsignedTx = await this._validator.getAddAutoRenewedValidatorTx(
      account.pAddress,
      amount,
      nodeId,
      period,
      delegationFee,
      popBLSPublicKey,
      popBLSSignature
    );
    await this._signAndSubmitAvaxTx(wallet, account, unsignedTx, TxType.ADD_AUTO_RENEWED_VALIDATOR_P);
  }

  async updateAutoRenewedValidatorOnP(
    wallet: Wallet,
    account: Account,
    nodeId: string,
    validatorTxId: string,
    authIndex: number,
    period: bigint
  ): Promise<void> {
    const unsignedTx = await this._validator.getSetAutoRenewedValidatorConfigTx(
      account.pAddress,
      nodeId,
      validatorTxId,
      authIndex,
      period
    );
    await this._signAndSubmitAvaxTx(wallet, account, unsignedTx, TxType.SET_AUTO_RENEWED_VALIDATOR_P);
  }

  async getBaseTxFee(): Promise<bigint> {
    return this._core.flarejs.getBaseTxFee();
  }

  async getTransactionInfo(txId: string): Promise<TransactionInfo | null> {
    const { status } = await this._getTxStatus(txId);
    let txStatus: TransactionStatus;
    if (status === "Committed") {
      txStatus = TransactionStatus.SUCCESS;
    } else if (status === "Processing") {
      txStatus = TransactionStatus.PENDING;
    } else if (status === "Aborted") {
      txStatus = TransactionStatus.FAILED;
    } else {
      // a transaction dropped by the node is not known to the node and may still be accepted
      return null;
    }
    // the node provides only committed transactions
    let hexes: { signedTxHex: string | null; unsignedTxHex: string | null } = {
      signedTxHex: null,
      unsignedTxHex: null,
    };
    if (txStatus === TransactionStatus.SUCCESS) {
      const signedTx = await this._core.flarejs.pvmApi.getTx({ txID: txId });
      hexes = AvaxTx.getTxHexes(txId, signedTx);
    }
    return { chain: "P", ...hexes, status: txStatus };
  }

  async getStakeTx(
    txId: string
  ): Promise<
    | pvmSerial.AddDelegatorTx
    | pvmSerial.AddValidatorTx
    | pvmSerial.AddPermissionlessDelegatorTx
    | pvmSerial.AddPermissionlessValidatorTx
    | pvmSerial.AddAutoRenewedValidatorTx
  > {
    const tx = await this._core.flarejs.pvmApi.getTx({ txID: txId });
    const utx = tx.unsignedTx;
    let stx:
      | pvmSerial.AddDelegatorTx
      | pvmSerial.AddValidatorTx
      | pvmSerial.AddPermissionlessDelegatorTx
      | pvmSerial.AddPermissionlessValidatorTx
      | pvmSerial.AddAutoRenewedValidatorTx;
    if (utx._type === TypeSymbols.AddDelegatorTx) {
      stx = utx as pvmSerial.AddDelegatorTx;
    } else if (utx._type === TypeSymbols.AddValidatorTx) {
      stx = utx as pvmSerial.AddValidatorTx;
    } else if (utx._type === TypeSymbols.AddPermissionlessDelegatorTx) {
      stx = utx as pvmSerial.AddPermissionlessDelegatorTx;
    } else if (utx._type === TypeSymbols.AddPermissionlessValidatorTx) {
      stx = utx as pvmSerial.AddPermissionlessValidatorTx;
    } else if (utx._type === TypeSymbols.AddAutoRenewedValidatorTx) {
      stx = utx as pvmSerial.AddAutoRenewedValidatorTx;
    } else {
      throw new Error(`Transaction ${txId} is of type ${utx._type} (not a stake transaction)`);
    }
    return stx;
  }

  private async _signAndSubmitAvaxTx(
    wallet: Wallet,
    account: Account,
    unsignedTx: UnsignedTx,
    txType: string
  ): Promise<boolean> {
    const submitted = await AvaxTx.sign(this._core, wallet, account, unsignedTx, txType);
    if (!submitted) {
      return false;
    }
    const { txId } = submitted;

    const txIssueResponse = await this._core.flarejs.pvmApi.issueTx({
      tx: AvaxTx.getTxForSubmission(submitted.signedTxHex),
    });
    AvaxTx.checkSubmittedTxId(txId, txIssueResponse.txID);

    if (this._core.afterTxSubmission) {
      const proceed = await this._core.afterTxSubmission({ ...submitted });
      if (!proceed) {
        return false;
      }
    }

    let status: TxStatus = { status: "Unknown", reason: "", final: false };
    // the error of the last status check, if it failed
    let error: unknown;
    const start = Date.now();
    while (Date.now() - start < this._core.const.txConfirmationTimeout) {
      try {
        status = await this._getTxStatus(txId);
        error = undefined;
      } catch (e) {
        // since the transaction is already submitted, an error of the node (e.g., a temporary
        // failure) does not stop the waiting
        error = e;
      }
      if (status.final) {
        break;
      }
      await Utils.sleep(this._core.const.txConfirmationCheckout);
    }
    const { final, reason } = status;
    if (final && this._core.afterTxConfirmation) {
      await this._core.afterTxConfirmation({ ...submitted, txStatus: status.status === "Committed" });
    }
    if (status.status !== "Committed") {
      const statusWithReason = `status ${status.status}${reason ? `: ${reason}` : ""}`;
      const errorReason = error ? ` (${error instanceof Error ? error.message : String(error)})` : "";
      throw new Error(
        final
          ? `Transaction ${txType} with id ${txId} failed (${statusWithReason})`
          : `Transaction ${txType} with id ${txId} not confirmed within timeout (${statusWithReason}) and it may still be accepted${errorReason}`
      );
    }
    return true;
  }

  /**
   * Returns the status of a P-chain transaction. The final statuses are Committed and Aborted (the latter
   * only for proposal transactions). The other statuses mean that the outcome is not known yet: Processing,
   * Unknown, and Dropped (with a reason), which means that the node recently rejected the transaction, but
   * it may still be accepted (e.g., if the node is behind the other nodes that have the transaction).
   */
  private async _getTxStatus(txId: string): Promise<TxStatus> {
    const response = await this._core.flarejs.pvmApi.getTxStatus({ txID: txId });
    const status = response.status;
    const final = status === "Committed" || status === "Aborted";
    return { status, reason: response.reason ?? "", final };
  }
}

type TxStatus = { status: string; reason: string; final: boolean };
