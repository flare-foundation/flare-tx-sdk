import { Export } from "./export";
import { Import } from "./import";
import { type NetworkCore, NetworkBased } from "../../core";
import { Account } from "../../account";
import { Signature } from "../../sign";
import { Utils } from "../../utils";
import { TxType } from "../../txtype";
import type { Wallet } from "../../../wallet";
import { ethers, Transaction as EvmTx, type TransactionReceipt } from "ethers";
import type { EVMUnsignedTx, evm } from "@flarenetwork/flarejs";
import type { ContractRegistry } from "../contract/registry";
import { GenericContract } from "../contract/generic";
import { Constants } from "../../constants";
import {
  type FtsoRewardClaimWithProof,
  type FoundationProposalSupport,
  type FdcSourceNetwork,
  type FdcAttestationRequest,
  type TransactionInfo,
  TransactionStatus,
} from "../../iotype";
import { SafeProxyFactory } from "../contract/safe_proxy_factory";
import { Evm } from "./evm";
import { FdcVerifiers } from "../fdc/verifiers";
import { QR } from "../../qrcode";
import { AvaxTx } from "../../avax";

// the interval in milliseconds for checking if a transaction submitted by the wallet is known to the node
const SUBMITTED_TX_CHECKOUT = 250;

export class Transactions extends NetworkBased {
  constructor(network: NetworkCore, registry: ContractRegistry) {
    super(network);
    this._registry = registry;
    this._evm = new Evm(network);
    this._export = new Export(network);
    this._import = new Import(network);
  }

  private _registry: ContractRegistry;
  // false once the node is found not to provide the method `eth_getRawTransactionByHash`
  private _rawEvmTxAvailable = true;
  private _evm: Evm;
  private _export: Export;
  private _import: Import;

  async transfer(wallet: Wallet, cAddress: string, recipient: string, amount?: bigint): Promise<void> {
    const evm = new Evm(this._core);
    let gasLimit: bigint;
    const amountUndefined = amount === undefined || amount === null;
    if (wallet.smartAccount) {
      gasLimit = undefined;
      if (amountUndefined) {
        amount = await this._core.ethers.getBalance(wallet.smartAccount);
      }
    } else {
      gasLimit = this._core.const.evmTransferGasLimit;
    }
    const unsignedTx = await evm.getTx(cAddress, wallet.smartAccount, recipient, undefined, amount, gasLimit);
    if (!wallet.smartAccount && amountUndefined) {
      const balance = await this._core.ethers.getBalance(cAddress);
      amount = balance - gasLimit * unsignedTx.maxFeePerGas;
      if (amount < 0) {
        throw new Error("Balance too low to execute transfer");
      }
      unsignedTx.value = amount;
    }
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.TRANSFER_NAT);
  }

  async wrap(wallet: Wallet, cAddress: string, amount: bigint): Promise<void> {
    const wnat = await this._registry.getWNat();
    const data = wnat.wrap();
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, wnat.address, data, amount);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.WRAP_NAT);
  }

  async unwrap(wallet: Wallet, cAddress: string, amount: bigint): Promise<void> {
    const wnat = await this._registry.getWNat();
    const data = wnat.withdraw(amount);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, wnat.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.UNWRAP_NAT);
  }

  async transferWrapped(wallet: Wallet, cAddress: string, recipient: string, amount: bigint): Promise<void> {
    const wnat = await this._registry.getWNat();
    const data = wnat.transfer(recipient, amount);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, wnat.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.TRANSFER_WNAT);
  }

  async claimStakingReward(
    wallet: Wallet,
    cAddress: string,
    rewardOwner: string,
    recipient: string,
    wrap: boolean
  ): Promise<void> {
    const manager = await this._registry.getValidatorRewardManager();
    const state = await manager.getStateOfRewards(rewardOwner);
    const rewardAmount = state[0] - state[1];
    const data = manager.claim(rewardOwner, recipient, rewardAmount, wrap);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, manager.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.CLAIM_REWARD_STAKING);
  }

  async claimFtsoReward(
    wallet: Wallet,
    cAddress: string,
    rewardOwner: string,
    recipient: string,
    wrap: boolean,
    proofs: Array<FtsoRewardClaimWithProof>
  ): Promise<void> {
    const manager = await this._registry.getRewardManager();
    let rewardEpochId: bigint;
    if (proofs.length === 0) {
      const states = await manager.getStateOfRewards(rewardOwner);
      rewardEpochId = BigInt(-1);
      for (const epochStates of states) {
        if (epochStates.length === 0) {
          continue;
        }
        if (epochStates.some((s) => !s.initialised)) {
          break;
        }
        rewardEpochId = epochStates[0].rewardEpochId;
      }
      if (rewardEpochId < BigInt(0)) {
        throw new Error("The reward owner has no claimable rewards in initialised reward epochs");
      }
    } else {
      rewardEpochId = proofs.reduce((v, p) => {
        const id = p.body.rewardEpochId;
        // biome-ignore lint/complexity/useMathMinMax: Math.max does not support bigint
        return id > v ? id : v;
      }, BigInt(0));
    }
    const data = manager.claim(rewardOwner, recipient, rewardEpochId, wrap, proofs);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, manager.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.CLAIM_REWARD_FTSO);
  }

  async delegateToFtso(
    wallet: Wallet,
    cAddress: string,
    delegates: Array<string>,
    sharesBP: Array<bigint>
  ): Promise<void> {
    const wnat = await this._registry.getWNat();
    if (this._core.hrp === Constants.SONGBIRD.hrp || this._core.hrp === Constants.COSTON.hrp) {
      const current = await wnat.delegatesOf(cAddress);
      if (current.length > 0) {
        await this.undelegateFromFtso(wallet, cAddress);
      }
      for (let i = 0; i < delegates.length; i++) {
        const data = wnat.delegate(delegates[i], sharesBP[i]);
        const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, wnat.address, data);
        await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.DELEGATE_FTSO);
      }
    } else {
      const data = wnat.batchDelegate(delegates, sharesBP);
      const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, wnat.address, data);
      await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.DELEGATE_FTSO);
    }
  }

  async undelegateFromFtso(wallet: Wallet, cAddress: string): Promise<void> {
    const wnat = await this._registry.getWNat();
    const data = wnat.undelegateAll();
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, wnat.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.UNDELEGATE_FTSO);
  }

  async claimRNatReward(wallet: Wallet, cAddress: string, projectIds: Array<number>): Promise<void> {
    const rnat = await this._registry.getRNat();
    const month = await rnat.getCurrentMonth();
    const data = rnat.claimRewards(projectIds, month);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, rnat.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.CLAIM_REWARD_RNAT);
  }

  async withdrawFromRNatAccount(wallet: Wallet, cAddress: string, amount: bigint, wrap: boolean): Promise<void> {
    const rnat = await this._registry.getRNat();
    const data = rnat.withdraw(amount, wrap);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, rnat.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.WITHDRAW_RNAT);
  }

  async withdrawAllFromRNatAccount(wallet: Wallet, cAddress: string, wrap: boolean): Promise<void> {
    const rnat = await this._registry.getRNat();
    const data = rnat.withdrawAll(wrap);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, rnat.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.WITHDRAW_RNAT);
  }

  async createSafeSmartAccount(
    wallet: Wallet,
    cAddress: string,
    owners: Array<string>,
    threshold: bigint
  ): Promise<string> {
    const proxyFactory = new SafeProxyFactory(this._core, this._core.const.address_SafeProxyFactory);
    const singleton = this._core.const.address_SafeSingleton;
    const fallbackHandler = this._core.const.address_SafeFallbackHandler;
    const saltNonce = BigInt(ethers.hexlify(ethers.randomBytes(32)));
    const data = proxyFactory.createProxy(singleton, owners, threshold, fallbackHandler, saltNonce);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, proxyFactory.address, data);
    const receipt = await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.CREATE_SAFE_SMART_ACCOUNT);
    if (!receipt) {
      return null;
    }
    const topic = ethers.id("ProxyCreation(address,address)");
    const log = receipt.logs.find(
      (l) => l.address.toLowerCase() === proxyFactory.address.toLowerCase() && l.topics[0] === topic
    );
    if (!log) {
      return null;
    }
    return ethers.getAddress(ethers.dataSlice(log.topics[1], 12));
  }

  async castVoteForFoundationProposal(
    wallet: Wallet,
    cAddress: string,
    proposalId: bigint,
    support: FoundationProposalSupport
  ): Promise<void> {
    const polling = await this._registry.getPollingFoundation();
    const data = polling.castVote(proposalId, support);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, polling.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.FOUNDATION_PROPOSAL_VOTE);
  }

  async delegateGovernanceVotePower(wallet: Wallet, cAddress: string, delegate: string): Promise<void> {
    const vp = await this._registry.getGovernanceVotePower();
    const data = vp.delegate(delegate);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, vp.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.DELEGATE_GOVERNANCE_VOTE_POWER);
  }

  async undelegateGovernanceVotePower(wallet: Wallet, cAddress: string): Promise<void> {
    const vp = await this._registry.getGovernanceVotePower();
    const data = vp.undelegate();
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, vp.address, data);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.UNDELEGATE_GOVERNANCE_VOTE_POWER);
  }

  async submitFdcAttestationRequestForEvmTransaction(
    wallet: Wallet,
    cAddress: string,
    source: FdcSourceNetwork,
    txId: string
  ): Promise<FdcAttestationRequest> {
    const verifiers = new FdcVerifiers(this._core);
    const data = await verifiers.prepareEvmTransactionRequest(source, txId);
    const votingRoundId = await this._submitFdcAttestationRequest(wallet, cAddress, data);
    return { data, votingRoundId };
  }

  async submitFdcAttestationRequestForPayment(
    wallet: Wallet,
    cAddress: string,
    source: FdcSourceNetwork,
    txId: string,
    senderUtxo?: number | string,
    recipientUtxo?: number | string
  ): Promise<FdcAttestationRequest> {
    const verifiers = new FdcVerifiers(this._core);
    const data = await verifiers.preparePaymentRequest(source, txId, senderUtxo, recipientUtxo);
    const votingRoundId = await this._submitFdcAttestationRequest(wallet, cAddress, data);
    return { data, votingRoundId };
  }

  async submitFdcAttestationRequestForAddressValidity(
    wallet: Wallet,
    cAddress: string,
    source: FdcSourceNetwork,
    address: string
  ): Promise<FdcAttestationRequest> {
    const verifiers = new FdcVerifiers(this._core);
    const data = await verifiers.prepareAddressValidityRequest(source, address);
    const votingRoundId = await this._submitFdcAttestationRequest(wallet, cAddress, data);
    return { data, votingRoundId };
  }

  async submitFdcAttestationRequestForWeb2Json(
    wallet: Wallet,
    cAddress: string,
    url: string,
    httpMethod: string,
    headers: string,
    queryParams: string,
    body: string,
    postProcessJq: string,
    abiSignature: string
  ): Promise<FdcAttestationRequest> {
    const verifiers = new FdcVerifiers(this._core);
    const data = await verifiers.prepareWeb2JsonRequest(
      url,
      httpMethod,
      headers,
      queryParams,
      body,
      postProcessJq,
      abiSignature
    );
    const votingRoundId = await this._submitFdcAttestationRequest(wallet, cAddress, data);
    return { data, votingRoundId };
  }

  async _submitFdcAttestationRequest(wallet: Wallet, cAddress: string, request: string): Promise<number | null> {
    const hub = await this._registry.getFdcHub();
    const data = hub.requestAttestation(request);
    const conf = await this._registry.getFdcRequestFeeConfigurations();
    const fee = await conf.getRequestFee(request);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, hub.address, data, fee);
    const receipt = await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.SUBMIT_ATTESTATION_REQUEST);
    // The request is submitted only if the hub emitted the event (e.g., not when a smart account only approved it).
    const topic = ethers.id("AttestationRequest(bytes,uint256)");
    const submitted = receipt?.logs.some(
      (l) => l.address.toLowerCase() === hub.address.toLowerCase() && l.topics[0] === topic
    );
    if (submitted) {
      const block = await receipt.getBlock();
      const fsm = await this._registry.getFlareSystemManager();
      const votingStart = Number(await fsm.firstVotingRoundStartTs());
      const votingEpochDuration = Number(await fsm.votingEpochDurationSeconds());
      return Math.floor((block.timestamp - votingStart) / votingEpochDuration);
    }
    return null;
  }

  async invokeContractMethod(
    wallet: Wallet,
    cAddress: string,
    contract: string,
    abi: string,
    method: string,
    value: bigint,
    ...params: any[]
  ): Promise<void> {
    const contractAddress = Account.isCAddress(contract) ? contract : await this._registry.getAddress(contract);
    if (Utils.isZeroHex(contractAddress)) {
      throw new Error("Unidentifiable contract address");
    }
    const generic = new GenericContract(this._core, contractAddress);
    const data = generic.getData(abi, method, ...params);
    const unsignedTx = await this._evm.getTx(cAddress, wallet.smartAccount, generic.address, data, value);
    await this._signAndSubmitEvmTx(wallet, cAddress, unsignedTx, TxType.CUSTOM_CONTRACT_C);
  }

  async exportFromC(wallet: Wallet, account: Account, amount: bigint, baseFee?: bigint): Promise<boolean> {
    baseFee = baseFee ?? (await this.getBaseFee());
    const unsignedTx = await this._export.getTx(account.cAddress, account.pAddress, amount, baseFee);
    return this._signAndSubmitAvaxTx(wallet, account, unsignedTx, TxType.EXPORT_C);
  }

  async importToC(wallet: Wallet, account: Account, baseFee?: bigint): Promise<boolean> {
    baseFee = baseFee ?? (await this.getBaseFee());
    const unsignedTx = await this._import.getTx(account.cAddress, account.pAddress, baseFee);
    return this._signAndSubmitAvaxTx(wallet, account, unsignedTx, TxType.IMPORT_C);
  }

  async getEvmTransactionInfo(txId: string): Promise<TransactionInfo | null> {
    const tx = await this._getSignedEvmTx(txId);
    if (!tx) {
      return null;
    }
    const info: TransactionInfo = {
      chain: "C",
      unsignedTxHex: tx.unsignedSerialized,
      signedTxHex: tx.serialized,
      status: TransactionStatus.PENDING,
    };
    const receipt = await this._core.ethers.getTransactionReceipt(txId);
    if (receipt) {
      info.status = receipt.status === 1 ? TransactionStatus.SUCCESS : TransactionStatus.FAILED;
      info.blockNumber = receipt.blockNumber;
      info.blockTimestamp = await this._getBlockTimestamp(receipt.blockHash);
    }
    return info;
  }

  async getAtomicTransactionInfo(txId: string): Promise<TransactionInfo | null> {
    const response = await this._getAtomicTx(txId);
    if (!response) {
      return null;
    }
    if (response.blockHeight === undefined || response.blockHeight === null) {
      return { chain: "C", ...AvaxTx.getTxHexes(txId, response.tx), status: TransactionStatus.PENDING };
    }
    const blockNumber = Number(response.blockHeight);
    return {
      chain: "C",
      ...AvaxTx.getTxHexes(txId, response.tx),
      status: TransactionStatus.SUCCESS,
      blockNumber,
      blockTimestamp: await this._getBlockTimestamp(blockNumber),
    };
  }

  async getBaseFee(): Promise<bigint> {
    const feeData = await this._core.ethers.getFeeData();
    const gasPrice = feeData.gasPrice ?? this._core.const.evmBaseFee;
    const gwei = BigInt(1e9);
    const up = gasPrice % gwei === BigInt(0) ? BigInt(0) : BigInt(1);
    return (gasPrice / gwei + up) * gwei;
  }

  private async _signAndSubmitEvmTx(
    wallet: Wallet,
    cAddress: string,
    unsignedTx: EvmTx,
    txType: string
  ): Promise<TransactionReceipt | null> {
    const unsignedTxHex = unsignedTx.unsignedSerialized;
    const txRequestId = unsignedTx.unsignedHash;

    if (this._core.beforeTxSignature) {
      const verificationQRCode = await QR.generateCodeForTxVerification(unsignedTxHex);
      const proceed = await this._core.beforeTxSignature({ txType, txRequestId, unsignedTxHex, verificationQRCode });
      if (!proceed) {
        return null;
      }
    }

    // the signed transaction that is submitted to the network
    let tx: EvmTx;
    // the time until which the transaction is to be confirmed
    let deadline: number;
    if (wallet.signAndSubmitCTransaction) {
      // the number of the signer's accepted transactions prior to the request, which is the lowest
      // nonce that a transaction submitted for this request can have
      const minNonce = await this._core.ethers.getTransactionCount(cAddress, "latest");
      const txId = await wallet.signAndSubmitCTransaction(unsignedTxHex);
      if (!ethers.isHexString(txId, 32)) {
        throw new Error(`The function 'signAndSubmitCTransaction' returned an invalid transaction id (${txId})`);
      }
      deadline = Date.now() + this._core.const.txConfirmationTimeout;
      tx = await this._waitForSubmittedEvmTx(txId, txType, deadline);
      this._checkSubmittedEvmTx(tx, unsignedTx, cAddress, minNonce);
    } else {
      const signature = await Signature.signEvmTx(wallet, unsignedTxHex, txRequestId, cAddress);
      tx = EvmTx.from({ signature, ...unsignedTx.toJSON() });

      if (this._core.beforeTxSubmission) {
        const signedTxHex = tx.serialized;
        const proceed = await this._core.beforeTxSubmission({
          txType,
          txRequestId,
          unsignedTxHex,
          signedTxHex,
          txId: tx.hash,
        });
        if (!proceed) {
          return null;
        }
      }

      await this._core.ethers.broadcastTransaction(tx.serialized);
      deadline = Date.now() + this._core.const.txConfirmationTimeout;
    }

    const txId = tx.hash;
    const submitted = {
      txType,
      txRequestId,
      unsignedTxHex: tx.unsignedSerialized,
      signedTxHex: tx.serialized,
      txId,
      txChangedFromRequest: tx.unsignedSerialized !== unsignedTxHex,
    };

    if (this._core.afterTxSubmission) {
      // the time spent in the callback does not count towards the timeout
      const callbackStart = Date.now();
      const proceed = await this._core.afterTxSubmission({ ...submitted });
      if (!proceed) {
        return null;
      }
      deadline += Date.now() - callbackStart;
    }

    // the receipt is checked at least once, also if the deadline has already passed
    let receipt: TransactionReceipt | null = null;
    let receiptError: unknown;
    try {
      receipt = await this._core.ethers.getTransactionReceipt(txId);
    } catch (e) {
      // since the transaction is already submitted, an error of the node (e.g., a temporary failure)
      // does not stop the waiting, unless there is no time left
      receiptError = e;
    }
    const remaining = deadline - Date.now();
    if (!receipt && remaining > 0) {
      try {
        receipt = await this._core.ethers.waitForTransaction(txId, null, remaining);
      } catch (e) {
        if (!ethers.isError(e, "TIMEOUT")) {
          throw e;
        }
      }
    } else if (receiptError) {
      throw receiptError;
    }
    if (!receipt) {
      throw new Error(
        `Transaction ${txType} with id ${txId} not confirmed within timeout and it may still be accepted`
      );
    }
    const txStatus = receipt.status === 1;
    if (this._core.afterTxConfirmation) {
      await this._core.afterTxConfirmation({ ...submitted, txStatus });
    }
    if (!txStatus) {
      throw new Error(`Transaction ${txType} with id ${txId} failed`);
    }
    return receipt;
  }

  /**
   * Waits until the transaction submitted by the wallet is known to the node and returns it.
   * Since the transaction is already submitted, an error of the node (e.g., a temporary failure)
   * does not stop the waiting, but a transaction with another id does.
   */
  private async _waitForSubmittedEvmTx(txId: string, txType: string, deadline: number): Promise<EvmTx> {
    while (true) {
      let tx: EvmTx | null = null;
      let error: unknown;
      try {
        tx = await this._fetchSignedEvmTx(txId);
      } catch (e) {
        error = e;
      }
      if (tx) {
        // checked outside of the waiting, since another id is not a temporary failure
        this._checkEvmTxId(tx, txId);
        return tx;
      }
      if (Date.now() >= deadline) {
        const reason = error ? ` (${error instanceof Error ? error.message : String(error)})` : "";
        throw new Error(
          `Transaction ${txType} with id ${txId} returned by 'signAndSubmitCTransaction' not found on the node within timeout and it may still be accepted${reason}`
        );
      }
      await Utils.sleep(SUBMITTED_TX_CHECKOUT);
    }
  }

  /**
   * Checks that the transaction submitted by the wallet is the requested transaction. The wallet may change
   * the nonce, the gas limit, the fees, the transaction type and the access list, but not the other properties,
   * and it may not add or change an authorization list (EIP-7702). The nonce must be at least `minNonce`
   * (the number of the signer's accepted transactions prior to the request), since a transaction with
   * a lower nonce was submitted before the request.
   */
  private _checkSubmittedEvmTx(tx: EvmTx, requestedTx: EvmTx, cAddress: string, minNonce: number): void {
    const differences: string[] = [];
    if (tx.chainId !== requestedTx.chainId) {
      differences.push("chain id");
    }
    if (tx.from !== cAddress) {
      differences.push("signer");
    }
    if ((tx.to ?? null) !== (requestedTx.to ?? null)) {
      differences.push("recipient");
    }
    if (tx.value !== requestedTx.value) {
      differences.push("value");
    }
    if (tx.data.toLowerCase() !== requestedTx.data.toLowerCase()) {
      differences.push("data");
    }
    if (this._encodeAuthorizations(tx) !== this._encodeAuthorizations(requestedTx)) {
      differences.push("authorization list");
    }
    if (differences.length > 0) {
      throw new Error(
        `The transaction ${tx.hash} submitted by 'signAndSubmitCTransaction' does not match the requested transaction (it differs in ${differences.join(", ")})`
      );
    }
    if (tx.nonce < minNonce) {
      throw new Error(
        `The transaction ${tx.hash} returned by 'signAndSubmitCTransaction' was submitted before the request (its nonce ${tx.nonce} is lower than ${minNonce})`
      );
    }
  }

  private _encodeAuthorizations(tx: EvmTx): string {
    return (tx.authorizationList ?? [])
      .map((a) => [a.address.toLowerCase(), a.chainId, a.nonce, a.signature.serialized].join(":"))
      .join(",");
  }

  /**
   * Returns the signed C-chain transaction with the given id, or `null` if the node does not know it.
   */
  private async _getSignedEvmTx(txId: string): Promise<EvmTx | null> {
    const tx = await this._fetchSignedEvmTx(txId);
    if (tx) {
      this._checkEvmTxId(tx, txId);
    }
    return tx;
  }

  /**
   * Returns the signed C-chain transaction that the node provides for the given id (not checked to have
   * this id), or `null` if the node does not know it. The transaction is obtained by
   * `eth_getRawTransactionByHash`, and by the standard method `eth_getTransactionByHash` if the node does
   * not provide the former.
   */
  private async _fetchSignedEvmTx(txId: string): Promise<EvmTx | null> {
    if (this._rawEvmTxAvailable) {
      try {
        return await this._getSignedEvmTxFromRaw(txId);
      } catch {
        // an error of the standard method is thrown
        const tx = await this._getSignedEvmTxFromFields(txId);
        // the standard method works, so the other one is not used anymore
        this._rawEvmTxAvailable = false;
        return tx;
      }
    }
    return this._getSignedEvmTxFromFields(txId);
  }

  private _checkEvmTxId(tx: EvmTx, txId: string): void {
    if (tx.hash !== txId.toLowerCase()) {
      throw new Error(`The transaction returned by the node has id ${tx.hash} instead of ${txId}`);
    }
  }

  private async _getSignedEvmTxFromRaw(txId: string): Promise<EvmTx | null> {
    const signedTxHex: string | null = await this._core.ethers.send("eth_getRawTransactionByHash", [txId]);
    if (!signedTxHex || signedTxHex === "0x") {
      return null;
    }
    return EvmTx.from(signedTxHex);
  }

  private async _getSignedEvmTxFromFields(txId: string): Promise<EvmTx | null> {
    const response = await this._core.ethers.getTransaction(txId);
    if (!response) {
      return null;
    }
    // the transaction is built from the signed fields only (its id is checked by the caller)
    const { hash: _hash, from: _from, ...fields } = response;
    return EvmTx.from(fields);
  }

  private async _signAndSubmitAvaxTx(
    wallet: Wallet,
    account: Account,
    unsignedTx: EVMUnsignedTx,
    txType: string
  ): Promise<boolean> {
    const submitted = await AvaxTx.sign(this._core, wallet, account, unsignedTx, txType);
    if (!submitted) {
      return false;
    }
    const { txId } = submitted;

    const txIssueResponse = await this._core.flarejs.evmApi.issueTx({
      tx: AvaxTx.getTxForSubmission(submitted.signedTxHex),
    });
    AvaxTx.checkSubmittedTxId(txId, txIssueResponse.txID);

    if (this._core.afterTxSubmission) {
      const proceed = await this._core.afterTxSubmission({ ...submitted });
      if (!proceed) {
        return false;
      }
    }

    const start = Date.now();
    while (Date.now() - start < this._core.const.txConfirmationTimeout) {
      let response: evm.GetAtomicTxResponse | null = null;
      try {
        response = await this._getAtomicTx(txId);
      } catch {
        // since the transaction is already submitted, an error of the node (e.g., a temporary
        // failure) does not stop the waiting
      }
      if (!response || response.blockHeight === undefined || response.blockHeight === null) {
        await Utils.sleep(this._core.const.txConfirmationCheckout);
        continue;
      }
      if (this._core.afterTxConfirmation) {
        await this._core.afterTxConfirmation({ ...submitted, txStatus: true });
      }
      return true;
    }
    throw new Error(`Transaction ${txType} with id ${txId} not confirmed within timeout and it may still be accepted`);
  }

  /**
   * Returns the export or import transaction with the given id, or `null` if the node does not know it.
   * The node currently provides only accepted transactions (with the block height), and since go-flare
   * v1.15.2 no status of pending transactions.
   */
  private async _getAtomicTx(txId: string): Promise<evm.GetAtomicTxResponse | null> {
    try {
      return await this._core.flarejs.evmApi.getAtomicTx({ txID: txId });
    } catch (e) {
      if (e instanceof Error && e.message.includes("not found")) {
        return null;
      }
      throw e;
    }
  }

  private async _getBlockTimestamp(blockTag: string | number): Promise<number> {
    const block = await this._core.ethers.getBlock(blockTag);
    if (!block) {
      throw new Error(`Block ${blockTag} not found on the node`);
    }
    return block.timestamp;
  }
}
