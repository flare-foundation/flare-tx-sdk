import { describe, it, type TestContext } from "node:test";
import assert from "node:assert";
import type { TestEnvironment } from "./env";
import { Amount, type Network } from "../../src";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { TestAvaxTransactionWallet, TestDigestWallet, TestEthMessageWallet, type TestWallet } from "./wallet";
import { avaxSerial, utils as futils } from "@flarenetwork/flarejs";
import { ethers } from "ethers";

const TEST_VALIDATOR_FILE = path.join("test", "keys", "validator.json");
const submitTx = false;
const autoRenewedPeriod = BigInt(7 * 24 * 60 * 60);

type ValidatorData = {
  privateKey: string;
  nodeId: string;
  popBLSPublicKey: string;
  popBLSSignature: string;
};

export function runAddValidatorOnPTests(env: TestEnvironment): void {
  describe("P chain validator tests", () => {
    const network = env.network;
    const validatorData: ValidatorData | null = existsSync(TEST_VALIDATOR_FILE)
      ? JSON.parse(readFileSync(TEST_VALIDATOR_FILE).toString())
      : null;

    it("validators on P", async () => {
      const validators = await network.getValidatorsOnP();
      if (validators.length > 0) {
        await network.getValidatorStakesOnP(validators[0].nodeId);
      }
    });

    it("add validator on P", async (t) => {
      if (!validatorData) {
        t.skip(`Validator file ${TEST_VALIDATOR_FILE} not provided`);
        return;
      }
      const wallet = new TestDigestWallet(validatorData.privateKey);
      const nodeId = validatorData.nodeId;
      const amount = (await network.getStakeLimits()).minStakeAmountValidator;
      const now = BigInt(Date.now()) / BigInt(1e3);
      const startTimeDelay = BigInt(30);
      const validationPeriod = BigInt(60 * 24 * 60 * 60);
      const startTime = now + startTimeDelay;
      const endTime = startTime + validationPeriod;
      const delegationFee = Amount.percentages(20);

      if (!(await ensureBalanceOnP(network, wallet, amount))) {
        t.skip("Insufficient balance for add validator test");
        return;
      }

      const validatorsBefore = await network.getValidatorsOnP();
      const validatorExists = validatorsBefore.some((s) => s.nodeId === nodeId);

      await submitOrDryRun(network, wallet, !validatorExists && submitTx, () =>
        network.addValidatorOnP(
          wallet,
          amount,
          nodeId,
          startTime,
          endTime,
          delegationFee,
          validatorData.popBLSPublicKey,
          validatorData.popBLSSignature
        )
      );

      if (validatorExists) {
        t.skip(`Validator with node id ${nodeId} already exists`);
        return;
      } else if (submitTx) {
        const publicKey = await wallet.getPublicKey();
        const validatorsAfter = await network.getValidatorsOnP();
        const validator = validatorsAfter.find((s) => s.nodeId === nodeId);
        assert.strictEqual(validator !== undefined, true);
        assert.strictEqual(validator.amount, amount);
        assert.strictEqual(validator.endTime, endTime);
        assert.strictEqual(validator.delegationFee, delegationFee);
        assert.strictEqual(validator.pAddress, network.getPAddress(publicKey));
        assert.strictEqual(validator.nextPeriod, undefined);
      }
    });

    it("add auto-renewed validator on P", async (t) => {
      if (!validatorData) {
        t.skip(`Validator file ${TEST_VALIDATOR_FILE} not provided`);
        return;
      }
      const wallet = new TestDigestWallet(validatorData.privateKey);
      const nodeId = validatorData.nodeId;
      const amount = (await network.getStakeLimits()).minStakeAmountValidator;
      const delegationFee = Amount.percentages(20);

      if (!(await ensureBalanceOnP(network, wallet, amount))) {
        t.skip("Insufficient balance for add auto-renewed validator test");
        return;
      }

      const validatorsBefore = await network.getValidatorsOnP();
      const validatorExists = validatorsBefore.some((s) => s.nodeId === nodeId);

      await submitOrDryRun(network, wallet, !validatorExists && submitTx, () =>
        network.addAutoRenewedValidatorOnP(
          wallet,
          amount,
          nodeId,
          autoRenewedPeriod,
          delegationFee,
          validatorData.popBLSPublicKey,
          validatorData.popBLSSignature
        )
      );

      if (validatorExists) {
        t.skip(`Validator with node id ${nodeId} already exists`);
        return;
      } else if (submitTx) {
        const publicKey = await wallet.getPublicKey();
        const pAddress = network.getPAddress(publicKey);
        const validatorsAfter = await network.getValidatorsOnP();
        const validator = validatorsAfter.find((s) => s.nodeId === nodeId);
        assert.strictEqual(validator !== undefined, true);
        assert.strictEqual(validator.amount, amount);
        assert.strictEqual(validator.delegationFee, delegationFee);
        assert.strictEqual(validator.pAddress, pAddress);
        assert.strictEqual(validator.nextPeriod, autoRenewedPeriod);
        assert.deepStrictEqual(validator.validatorAuthority, [pAddress]);
        assert.strictEqual(validator.validatorAuthorityThreshold, 1);
      }
    });

    if (!validatorData) {
      return;
    }

    const wallets: TestWallet[] = [
      new TestDigestWallet(validatorData.privateKey),
      new TestEthMessageWallet(validatorData.privateKey),
      new TestAvaxTransactionWallet(validatorData.privateKey),
    ];

    for (const wallet of wallets) {
      describe(`validator transactions (not submitted) with ${wallet.getDescription()}`, () => {
        it("add validator on P", async (t) => {
          const amount = (await network.getStakeLimits()).minStakeAmountValidator;
          if (!(await ensureBalanceOnP(network, wallet, amount))) {
            t.skip("Insufficient balance for add validator test");
            return;
          }
          const startTime = BigInt(Date.now()) / BigInt(1e3) + BigInt(30);
          const endTime = startTime + BigInt(60 * 24 * 60 * 60);
          await submitOrDryRun(network, wallet, false, () =>
            network.addValidatorOnP(
              wallet,
              amount,
              validatorData.nodeId,
              startTime,
              endTime,
              Amount.percentages(20),
              validatorData.popBLSPublicKey,
              validatorData.popBLSSignature
            )
          );
        });

        it("add auto-renewed validator on P", async (t) => {
          const amount = (await network.getStakeLimits()).minStakeAmountValidator;
          if (!(await ensureBalanceOnP(network, wallet, amount))) {
            t.skip("Insufficient balance for add auto-renewed validator test");
            return;
          }
          await submitOrDryRun(network, wallet, false, () =>
            network.addAutoRenewedValidatorOnP(
              wallet,
              amount,
              validatorData.nodeId,
              autoRenewedPeriod,
              Amount.percentages(20),
              validatorData.popBLSPublicKey,
              validatorData.popBLSSignature
            )
          );
        });

        it("update auto-renewed validator on P", async (t) => {
          if (!(await isOwnAutoRenewedValidator(t, network, wallet, validatorData.nodeId))) {
            return;
          }
          await submitOrDryRun(network, wallet, false, () =>
            network.updateAutoRenewedValidatorOnP(wallet, validatorData.nodeId, autoRenewedPeriod + BigInt(1))
          );
        });

        it("remove auto-renewed validator on P", async (t) => {
          if (!(await isOwnAutoRenewedValidator(t, network, wallet, validatorData.nodeId))) {
            return;
          }
          await submitOrDryRun(network, wallet, false, () =>
            network.removeAutoRenewedValidatorOnP(wallet, validatorData.nodeId)
          );
        });
      });
    }
  });
}

async function ensureBalanceOnP(network: Network, wallet: TestWallet, amount: bigint): Promise<boolean> {
  const publicKey = await wallet.getPublicKey();
  const balanceOnP = await network.getBalanceOnP(publicKey);
  if (balanceOnP > amount) {
    return true;
  }
  const minToKeepOnC = Amount.nats(10);
  const extraForFees = Amount.nats(1);
  const balanceOnC = await network.getBalanceOnC(publicKey);
  if (balanceOnP + balanceOnC - minToKeepOnC - extraForFees < amount) {
    return false;
  }
  await network.transferToP(wallet, amount - balanceOnP + extraForFees);
  return true;
}

async function isOwnAutoRenewedValidator(
  t: TestContext,
  network: Network,
  wallet: TestWallet,
  nodeId: string
): Promise<boolean> {
  const pAddress = network.getPAddress(await wallet.getPublicKey());
  const validators = await network.getValidatorsOnP();
  const validator = validators.find((s) => s.nodeId === nodeId);
  if (!validator || validator.nextPeriod === undefined) {
    t.skip(`Auto-renewed validator with node id ${nodeId} does not exist`);
    return false;
  }
  assert.deepStrictEqual(validator.validatorAuthority, [pAddress]);
  assert.strictEqual(validator.validatorAuthorityThreshold, 1);
  return true;
}

/**
 * Executes the action and checks that each credential of the signed transaction is signed by the wallet.
 * The transaction is submitted only if `submit` is true.
 */
async function submitOrDryRun(
  network: Network,
  wallet: TestWallet,
  submit: boolean,
  action: () => Promise<void>
): Promise<void> {
  let unsignedTxHex: string | undefined;
  let signedTxHex: string | undefined;
  network.setBeforeTxSignatureCallback(async (data) => {
    unsignedTxHex = data.unsignedTxHex;
    return true;
  });
  network.setBeforeTxSubmissionCallback(async (data) => {
    signedTxHex = data.signedTxHex;
    return submit;
  });
  try {
    await action();
  } finally {
    network.setBeforeTxSignatureCallback(null);
    network.setBeforeTxSubmissionCallback(null);
  }

  assert.notStrictEqual(unsignedTxHex, undefined);
  assert.notStrictEqual(signedTxHex, undefined);
  // a signature is valid for the digest or for the Ethereum signed message of the digest in hexadecimal notation
  const digest = ethers.sha256(unsignedTxHex);
  const ethMessageDigest = ethers.hashMessage(digest.slice(2));
  const publicKey = ethers.SigningKey.computePublicKey(await wallet.getPublicKey(), false);
  const signedTx = futils.getManagerForVM("PVM").unpack(ethers.getBytes(signedTxHex), avaxSerial.SignedTx);
  const signatures = signedTx.getAllSignatures();
  assert.strictEqual(signedTx.getCredentials().length > 0, true);
  for (const signature of signatures) {
    const bytes = ethers.getBytes(signature);
    const sig = ethers.Signature.from({
      r: ethers.hexlify(bytes.slice(0, 32)),
      s: ethers.hexlify(bytes.slice(32, 64)),
      v: 27 + bytes[64],
    });
    const recovered = [
      ethers.SigningKey.recoverPublicKey(digest, sig),
      ethers.SigningKey.recoverPublicKey(ethMessageDigest, sig),
    ];
    assert.strictEqual(recovered.includes(publicKey), true);
  }
}
