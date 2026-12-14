import { describe, it, before, after, type TestContext } from "node:test";
import assert from "node:assert";
import { ethers } from "ethers";
import {
  avaxSerial,
  BigIntPr,
  Id,
  Int,
  OutputOwners,
  TransferOutput,
  Utxo,
  utils as futils,
} from "@flarenetwork/flarejs";
import type { TestEnvironment } from "./env";
import { TestDigestWallet, type TestWallet } from "./wallet";
import {
  Amount,
  type AfterTxConfirmation,
  type AfterTxSubmission,
  type BeforeTxSignature,
  type BeforeTxSubmission,
  Network,
  type TransactionInfo,
  TransactionStatus,
} from "../../src";
import { AvaxTx } from "../../src/network/avax";
import type { NetworkCore } from "../../src/network/core";

// the callback data of a transaction request
type Request = {
  beforeSignature?: BeforeTxSignature;
  beforeSubmission?: BeforeTxSubmission;
  afterSubmission?: AfterTxSubmission;
  afterConfirmation?: AfterTxConfirmation;
};

function cb58TxId(signedTxHex: string): string {
  return futils.base58.encode(futils.addChecksum(ethers.getBytes(ethers.sha256(signedTxHex))));
}

export function runTransactionInfoTests(env: TestEnvironment): void {
  describe("Transaction info and callback tests", () => {
    const network = env.network;
    // the network internals (for the tests that need them)
    const core = (network as unknown as { _core: NetworkCore })._core;
    const wallet = env.getDigestWallet();
    const testAmount = Amount.nats(1);

    // the value returned by the callback after submission
    let awaitConfirmation = true;
    // the function invoked on a signature request (after the transaction is prepared)
    let onSignatureRequest: (() => Promise<void>) | null = null;

    // the callback data recorded by request id
    const requests = new Map<string, Request>();
    const record = (txRequestId: string): Request => {
      if (!requests.has(txRequestId)) {
        requests.set(txRequestId, {});
      }
      return requests.get(txRequestId);
    };

    before(() => {
      network.setBeforeTxSignatureCallback(async (data) => {
        record(data.txRequestId).beforeSignature = data;
        if (onSignatureRequest) {
          await onSignatureRequest();
        }
        return true;
      });
      network.setBeforeTxSubmissionCallback(async (data) => {
        record(data.txRequestId).beforeSubmission = data;
        return true;
      });
      network.setAfterTxSubmissionCallback(async (data) => {
        record(data.txRequestId).afterSubmission = data;
        return awaitConfirmation;
      });
      network.setAfterTxConfirmationCallback(async (data) => {
        record(data.txRequestId).afterConfirmation = data;
      });
    });

    after(() => {
      network.setBeforeTxSignatureCallback(null);
      network.setBeforeTxSubmissionCallback(null);
      network.setAfterTxSubmissionCallback(null);
      network.setAfterTxConfirmationCallback(null);
    });

    /**
     * Executes an action with a single transaction and checks the callback data against each other and
     * against the transaction info.
     */
    async function submitAndGetInfo(
      action: () => Promise<unknown>,
      submittedByWallet = false
    ): Promise<[string, TransactionInfo, Request]> {
      requests.clear();
      await action();
      assert.strictEqual(requests.size, 1, "exactly one transaction should be requested");
      const [txRequestId, request] = [...requests.entries()][0];
      const { beforeSignature, beforeSubmission, afterSubmission, afterConfirmation } = request;
      assert.ok(beforeSignature && afterSubmission && afterConfirmation, "a callback was not invoked");
      const txId = afterSubmission.txId;
      const isEvm = txId.startsWith("0x");

      // request id
      const digest = isEvm
        ? ethers.keccak256(beforeSignature.unsignedTxHex)
        : ethers.sha256(beforeSignature.unsignedTxHex);
      assert.strictEqual(txRequestId, digest, "request id is not the digest of the prepared transaction");

      // before submission
      if (submittedByWallet) {
        assert.strictEqual(beforeSubmission, undefined, "callback before submission should not be invoked");
      } else {
        assert.strictEqual(beforeSubmission.unsignedTxHex, beforeSignature.unsignedTxHex, "incorrect unsigned tx");
        assert.strictEqual(beforeSubmission.signedTxHex, afterSubmission.signedTxHex, "incorrect signed tx");
        assert.strictEqual(beforeSubmission.txId, txId, "incorrect id");
      }

      // after submission and confirmation
      for (const data of [afterSubmission, afterConfirmation]) {
        assert.strictEqual(data.txType, beforeSignature.txType, "incorrect tx type");
        assert.strictEqual(data.txId, txId, "incorrect id");
        assert.strictEqual(data.unsignedTxHex, afterSubmission.unsignedTxHex, "incorrect unsigned tx");
        assert.strictEqual(data.signedTxHex, afterSubmission.signedTxHex, "incorrect signed tx");
        assert.strictEqual(
          data.txChangedFromRequest,
          data.unsignedTxHex !== beforeSignature.unsignedTxHex,
          "incorrect change flag"
        );
      }
      const signedTxId = isEvm ? ethers.keccak256(afterSubmission.signedTxHex) : cb58TxId(afterSubmission.signedTxHex);
      assert.strictEqual(signedTxId, txId, "signed transaction does not match the id");
      assert.strictEqual(afterConfirmation.txStatus, true, "incorrect confirmation status");

      // transaction info
      const info = await network.getTransactionInfo(txId);
      assert.notStrictEqual(info, null, "transaction info should be provided");
      assert.strictEqual(info.status, TransactionStatus.SUCCESS, "incorrect status");
      assert.strictEqual(info.unsignedTxHex, afterSubmission.unsignedTxHex, "unsigned tx differs from the submitted");
      assert.strictEqual(info.signedTxHex, afterSubmission.signedTxHex, "signed tx differs from the submitted");
      return [txId, info, request];
    }

    function checkBlockOnC(info: TransactionInfo): void {
      assert.strictEqual(info.chain, "C", "incorrect chain");
      assert.strictEqual(Number.isInteger(info.blockNumber) && info.blockNumber > 0, true, "incorrect block number");
      const now = Date.now() / 1000;
      assert.strictEqual(
        info.blockTimestamp > now - 3600 && info.blockTimestamp < now + 60,
        true,
        "incorrect timestamp"
      );
    }

    const transferOnC = (w: TestWallet) => () =>
      network.transferNative(w, env.getCAddress(1), testAmount / BigInt(100));

    // the internal check of a transaction submitted by the wallet
    const cchainTransactions = (network as unknown as { _cchain: { tx: unknown } })._cchain.tx;
    const checkSubmittedEvmTx = (
      tx: ethers.Transaction,
      requestedTx: ethers.Transaction,
      cAddress: string,
      minNonce: number
    ): void =>
      (
        cchainTransactions as {
          _checkSubmittedEvmTx(
            tx: ethers.Transaction,
            requestedTx: ethers.Transaction,
            cAddress: string,
            minNonce: number
          ): void;
        }
      )._checkSubmittedEvmTx(tx, requestedTx, cAddress, minNonce);

    it("C-chain transaction", async () => {
      const [, info, request] = await submitAndGetInfo(transferOnC(wallet));
      assert.strictEqual(request.afterSubmission.txChangedFromRequest, false, "transaction should not change");
      checkBlockOnC(info);
    });

    it("C-chain transaction submitted by the wallet", async () => {
      const [, info, request] = await submitAndGetInfo(transferOnC(env.getEvmSubmitWallet()), true);
      assert.strictEqual(request.afterSubmission.txChangedFromRequest, false, "transaction should not change");
      checkBlockOnC(info);
    });

    it("C-chain transaction submitted by the wallet with changed fees", async () => {
      const changeFees = (tx: ethers.Transaction) => {
        tx.maxFeePerGas += Amount.gweis(1);
      };
      const [, , request] = await submitAndGetInfo(transferOnC(env.getEvmSubmitWallet(changeFees)), true);
      assert.strictEqual(request.afterSubmission.txChangedFromRequest, true, "transaction should change");
      const prepared = ethers.Transaction.from(request.beforeSignature.unsignedTxHex);
      const submitted = ethers.Transaction.from(request.afterSubmission.signedTxHex);
      assert.strictEqual(submitted.maxFeePerGas, prepared.maxFeePerGas + Amount.gweis(1), "incorrect fee");
    });

    it("C-chain transaction submitted by the wallet with changed value", async () => {
      const changeValue = (tx: ethers.Transaction) => {
        tx.value += BigInt(1);
      };
      requests.clear();
      await assert.rejects(transferOnC(env.getEvmSubmitWallet(changeValue))(), /differs in value/);
      const [request] = [...requests.values()];
      assert.strictEqual(request.afterSubmission, undefined, "callback after submission should not be invoked");
    });

    it("C-chain transaction not submitted by the wallet", async () => {
      const constants = core.const.copy();
      constants.txConfirmationTimeout = 2000;
      const shortTimeoutNetwork = new Network(constants);
      const w = env.getNonSubmittingEvmSubmitWallet();
      await assert.rejects(
        shortTimeoutNetwork.transferNative(w, env.getCAddress(1), testAmount / BigInt(100)),
        /not found on the node within timeout/
      );
    });

    it("C-chain transaction submitted by the wallet with an added authorization list", () => {
      const sender = ethers.Wallet.createRandom();
      const to = env.getCAddress(1);
      const requested = ethers.Transaction.from({ type: 2, chainId: 114, to, gasLimit: 50000 });
      const authorization = sender.authorizeSync({ address: to, nonce: 0, chainId: 114 });
      const sign = (tx: ethers.Transaction) => {
        tx.signature = sender.signingKey.sign(tx.unsignedHash);
        return tx;
      };
      const tx = sign(ethers.Transaction.from({ ...requested.toJSON(), type: 4, authorizationList: [authorization] }));
      assert.doesNotThrow(() => checkSubmittedEvmTx(sign(requested.clone()), requested, sender.address, 0));
      assert.throws(() => checkSubmittedEvmTx(tx, requested, sender.address, 0), /differs in authorization list/);

      // an authorization list of the same length with a different authorization
      const requestedWithList = ethers.Transaction.from({
        ...tx.toJSON(),
        authorizationList: [authorization],
      });
      const otherAuthorization = sender.authorizeSync({ address: to, nonce: 1, chainId: 114 });
      const txWithOtherList = sign(
        ethers.Transaction.from({ ...tx.toJSON(), authorizationList: [otherAuthorization] })
      );
      assert.doesNotThrow(() => checkSubmittedEvmTx(tx, requestedWithList, sender.address, 0));
      assert.throws(
        () => checkSubmittedEvmTx(txWithOtherList, requestedWithList, sender.address, 0),
        /differs in authorization list/
      );
    });

    it("C-chain transaction submitted before the request", () => {
      const sender = ethers.Wallet.createRandom();
      const requested = ethers.Transaction.from({
        type: 2,
        chainId: 114,
        nonce: 5,
        to: env.getCAddress(1),
        gasLimit: 21000,
      });
      const tx = requested.clone();
      tx.signature = sender.signingKey.sign(tx.unsignedHash);
      // the signer had 5 accepted transactions prior to the request
      assert.doesNotThrow(() => checkSubmittedEvmTx(tx, requested, sender.address, 5));
      // the signer had 6 accepted transactions prior to the request, so the nonce 5 was already used
      assert.throws(() => checkSubmittedEvmTx(tx, requested, sender.address, 6), /submitted before the request/);
    });

    it("C-chain transaction submitted by the wallet with another id on the node", async (t) => {
      const sender = ethers.Wallet.createRandom();
      const other = ethers.Transaction.from({ type: 2, chainId: 114, to: env.getCAddress(1), gasLimit: 21000 });
      other.signature = sender.signingKey.sign(other.unsignedHash);
      // the node provides the other transaction for the id returned by the wallet
      t.mock.method(core.ethers, "send", async () => other.serialized);
      const waitForSubmittedEvmTx = (txId: string, deadline: number): Promise<ethers.Transaction> =>
        (
          cchainTransactions as {
            _waitForSubmittedEvmTx(txId: string, txType: string, deadline: number): Promise<ethers.Transaction>;
          }
        )._waitForSubmittedEvmTx(txId, "test", deadline);
      const txId = ethers.keccak256("0x1234");
      const mismatch = /^Error: The transaction returned by the node has id 0x[0-9a-f]{64} instead of 0x[0-9a-f]{64}$/;
      const start = Date.now();
      // the mismatch is reported at once, not as a transaction not found within the timeout
      await assert.rejects(waitForSubmittedEvmTx(txId, start + 5000), mismatch);
      assert.ok(Date.now() - start < 1000, "the mismatch should not be retried");
      await assert.rejects(network.getTransactionInfo(txId), mismatch);
    });

    it("C-chain transaction provided by the node without the raw transaction method", async () => {
      const [txId, info] = await submitAndGetInfo(transferOnC(wallet));
      const transactions = cchainTransactions as unknown as { _rawEvmTxAvailable: boolean };
      transactions._rawEvmTxAvailable = false;
      try {
        assert.deepStrictEqual(await network.getTransactionInfo(txId), info, "transaction info should be the same");
      } finally {
        transactions._rawEvmTxAvailable = true;
      }
    });

    it("C-chain transaction while the previous one is pending", async (t) => {
      // The nonce of the second transaction is determined before its signature request, so if the first
      // transaction is pending at the signature request, it was pending also when the nonce was determined.
      // The test is repeated if the first transaction is accepted too soon.
      let pendingAtRequest = false;
      for (let attempt = 0; attempt < 5 && !pendingAtRequest; attempt++) {
        requests.clear();
        awaitConfirmation = false;
        try {
          await transferOnC(wallet)();
        } finally {
          awaitConfirmation = true;
        }
        const [first] = [...requests.values()];
        const firstTxId = first.afterSubmission.txId;
        onSignatureRequest = async () => {
          const firstInfo = await network.getTransactionInfo(firstTxId);
          pendingAtRequest = firstInfo?.status === TransactionStatus.PENDING;
        };
        let second: Request;
        try {
          [, , second] = await submitAndGetInfo(transferOnC(wallet));
        } finally {
          onSignatureRequest = null;
        }
        const firstTx = ethers.Transaction.from(first.afterSubmission.signedTxHex);
        const secondTx = ethers.Transaction.from(second.afterSubmission.signedTxHex);
        assert.strictEqual(secondTx.nonce, firstTx.nonce + 1, "the pending transaction should be taken into account");
        const firstInfo = await network.getTransactionInfo(firstTxId);
        assert.strictEqual(firstInfo.status, TransactionStatus.SUCCESS, "the first transaction should be accepted");
      }
      if (!pendingAtRequest) {
        t.skip("the first transaction was always accepted before the second one was prepared");
      }
    });

    it("C-chain export transaction", async () => {
      const [, info] = await submitAndGetInfo(() => network.exportFromC(wallet, testAmount));
      checkBlockOnC(info);
    });

    it("P-chain import transaction", async () => {
      const [txId, info] = await submitAndGetInfo(() => network.importToP(wallet));
      assert.strictEqual(info.chain, "P", "incorrect chain");
      assert.strictEqual(info.blockNumber, undefined, "block number should not be provided");
      assert.strictEqual(info.blockTimestamp, undefined, "block timestamp should not be provided");

      // the signed transaction provided by the node is accepted only for its own id
      const signedTx = await core.flarejs.pvmApi.getTx({ txID: txId });
      assert.doesNotThrow(() => AvaxTx.getTxHexes(txId, signedTx));
      assert.throws(() => AvaxTx.getTxHexes(cb58TxId("0x1234"), signedTx), /instead of/);
    });

    it("P-chain export transaction", async () => {
      const balanceOnP = await network.getBalanceOnP(await wallet.getPublicKey());
      const [, info] = await submitAndGetInfo(() => network.exportFromP(wallet, balanceOnP - Amount.gweis(1e8)));
      assert.strictEqual(info.chain, "P", "incorrect chain");
    });

    it("C-chain import transaction", async () => {
      const [, info] = await submitAndGetInfo(() => network.importToC(wallet));
      checkBlockOnC(info);
    });

    /**
     * Returns a P-chain transfer from a new account on a network with short confirmation intervals, whose node
     * provides an output of the account, accepts the transaction without submitting it to the network and
     * reports the transaction status by the given function of the number of the status check.
     */
    async function mockTransferOnP(
      t: TestContext,
      getTxStatus: (check: number) => Promise<{ status: string; reason?: string }>
    ) {
      const constants = core.const.copy();
      constants.txConfirmationTimeout = 1000;
      constants.txConfirmationCheckout = 10;
      const mockedNetwork = new Network(constants);
      const flarejs = (mockedNetwork as unknown as { _core: NetworkCore })._core.flarejs;
      const pvmApi = flarejs.pvmApi;
      const sender = new TestDigestWallet(ethers.Wallet.createRandom().privateKey);
      const pAddress = mockedNetwork.getPAddress(await sender.getPublicKey());

      const owners = OutputOwners.fromNative([futils.bech32ToBytes(`P-${pAddress}`)]);
      const output = new TransferOutput(new BigIntPr(BigInt(1e12)), owners);
      const utxoId = new avaxSerial.UTXOID(new Id(new Uint8Array(32)), new Int(0));
      const utxo = new Utxo(utxoId, Id.fromString(await flarejs.getAssetId()), output);
      t.mock.method(pvmApi, "getUTXOs", async (input: Parameters<typeof pvmApi.getUTXOs>[0]) => ({
        utxos: [utxo],
        numFetched: 1,
        endIndex: { address: input.addresses[0], utxo: utxo.ID() },
        encoding: "hex",
      }));
      // the submitted transaction ends with a checksum of 4 bytes
      t.mock.method(pvmApi, "issueTx", async (input: Parameters<typeof pvmApi.issueTx>[0]) => ({
        txID: AvaxTx.getTxId(ethers.getBytes(input.tx).slice(0, -4)),
      }));
      let checks = 0;
      const statusMock = t.mock.method(pvmApi, "getTxStatus", async () => ({
        reason: "",
        ...(await getTxStatus(checks++)),
      }));

      const confirmations: boolean[] = [];
      mockedNetwork.setAfterTxConfirmationCallback(async (data) => {
        confirmations.push(data.txStatus);
      });
      const transfer = () => mockedNetwork.transferOnP(sender, env.getPAddress(1), testAmount);
      return { transfer, statusMock, confirmations };
    }

    it("P-chain transaction confirmed after errors of the node", async (t) => {
      // the first two status checks fail
      const { transfer, statusMock, confirmations } = await mockTransferOnP(t, async (check) => {
        if (check < 2) {
          throw new Error("temporary failure");
        }
        return { status: "Committed" };
      });
      await transfer();
      assert.strictEqual(statusMock.mock.callCount(), 3, "incorrect number of status checks");
      assert.deepStrictEqual(confirmations, [true], "incorrect confirmation status");
    });

    it("P-chain transaction not confirmed because of errors of the node", async (t) => {
      // the status checks fail after the first one
      const { transfer, statusMock, confirmations } = await mockTransferOnP(t, async (check) => {
        if (check < 1) {
          return { status: "Processing" };
        }
        throw new Error("temporary failure");
      });
      await assert.rejects(
        transfer(),
        /not confirmed within timeout \(status Processing\) and it may still be accepted \(temporary failure\)$/
      );
      assert.ok(statusMock.mock.callCount() > 2, "the status should be checked until the timeout");
      assert.deepStrictEqual(confirmations, [], "callback after confirmation should not be invoked");
    });

    // the reason of the node that is behind the node that accepted the transaction
    const dropReason = "failed verification: missing UTXO";

    it("P-chain transaction confirmed after being dropped by the node", async (t) => {
      // the first two status checks report the transaction as dropped
      const { transfer, statusMock, confirmations } = await mockTransferOnP(t, async (check) =>
        check < 2 ? { status: "Dropped", reason: dropReason } : { status: "Committed" }
      );
      await transfer();
      assert.strictEqual(statusMock.mock.callCount(), 3, "incorrect number of status checks");
      assert.deepStrictEqual(confirmations, [true], "incorrect confirmation status");
    });

    it("P-chain transaction dropped by the node until the timeout", async (t) => {
      const { transfer, statusMock, confirmations } = await mockTransferOnP(t, async () => ({
        status: "Dropped",
        reason: dropReason,
      }));
      await assert.rejects(
        transfer(),
        /not confirmed within timeout \(status Dropped: failed verification: missing UTXO\) and it may still be accepted$/
      );
      assert.ok(statusMock.mock.callCount() > 2, "the status should be checked until the timeout");
      assert.deepStrictEqual(confirmations, [], "callback after confirmation should not be invoked");
    });

    it("info of P-chain transactions by the node's status", async (t) => {
      const txId = cb58TxId("0x1234");
      let response = { status: "", reason: "" };
      t.mock.method(core.flarejs.pvmApi, "getTxStatus", async () => response);
      const getInfo = async (status: string, reason = "") => {
        response = { status, reason };
        return network.getTransactionInfo(txId);
      };
      const noHexes = { chain: "P", signedTxHex: null, unsignedTxHex: null };
      assert.deepStrictEqual(await getInfo("Processing"), { ...noHexes, status: TransactionStatus.PENDING });
      assert.deepStrictEqual(await getInfo("Aborted"), { ...noHexes, status: TransactionStatus.FAILED });
      // a dropped transaction may still be accepted
      assert.strictEqual(await getInfo("Dropped", dropReason), null);
      assert.strictEqual(await getInfo("Unknown"), null);
    });

    it("info of unknown transactions", async () => {
      assert.strictEqual(await network.getTransactionInfo(ethers.ZeroHash), null);
      assert.strictEqual(await network.getTransactionInfo(cb58TxId("0x1234")), null);
    });

    it("info of invalid transaction ids", async () => {
      await assert.rejects(network.getTransactionInfo("0x1234"), /should be a transaction id/);
      await assert.rejects(network.getTransactionInfo(`${cb58TxId("0x1234")}x`), /should be a transaction id/);
      await assert.rejects(network.getTransactionInfo(undefined), /should be a transaction id/);
    });
  });
}
