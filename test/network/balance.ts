import { describe, it, type TestContext } from "node:test";
import assert from "node:assert";
import {
  avaxSerial,
  BigIntPr,
  Id,
  Int,
  OutputOwners,
  pvmSerial,
  TransferOutput,
  Utxo,
  utils as futils,
} from "@flarenetwork/flarejs";
import { type Balance, Network } from "../../src";
import type { NetworkCore } from "../../src/network/core";
import type { TestEnvironment } from "./env";

export function runBalanceTests(env: TestEnvironment): void {
  const network = env.network;
  const wallet = env.getDigestWallet();

  describe("Balance tests", () => {
    it("balance on C", async () => {
      await network.getBalanceOnC(await wallet.getPublicKey());
    });

    it("balance on P", async () => {
      await network.getBalanceOnP(await wallet.getPublicKey());
    });

    it("balance on P of outputs in several responses", async (t) => {
      const pAddress = env.getPAddress();
      const assetId = await getAssetId();
      const owners = OutputOwners.fromNative([futils.bech32ToBytes(`P-${pAddress}`)]);
      const utxos: Utxo[] = [];
      const getUTXOs = mockUtxosOnP(t, utxos);

      // the node returns at most 1024 outputs in one response
      const cases = [
        { outputs: 0, requests: 1 },
        { outputs: 1023, requests: 1 },
        { outputs: 1024, requests: 2 },
        { outputs: 2500, requests: 3 },
      ];
      for (const { outputs, requests } of cases) {
        while (utxos.length < outputs) {
          const amount = BigInt(utxos.length + 1);
          utxos.push(getUtxo(utxos.length, assetId, new TransferOutput(new BigIntPr(amount), owners)));
        }
        const expected = BigInt((outputs * (outputs + 1)) / 2) * BigInt(1e9);
        getUTXOs.mock.resetCalls();
        assert.strictEqual(await network.getBalanceOnP(pAddress), expected, `balance of ${outputs} outputs`);
        assert.strictEqual(getUTXOs.mock.callCount(), requests, `requests for ${outputs} outputs`);
      }
    });

    it("balance on P of outputs of different kinds", async (t) => {
      const pAddress = env.getPAddress();
      const assetId = await getAssetId();
      const otherAssetId = new Id(new Uint8Array(32).fill(1));
      const address = futils.bech32ToBytes(`P-${pAddress}`);
      const lockTime = BigInt(Math.floor(Date.now() / 1000) + 3600);
      const owners = OutputOwners.fromNative([address]);
      const lockedOwners = OutputOwners.fromNative([address], lockTime);
      const getOutput = (amount: number, owners: OutputOwners) =>
        new TransferOutput(new BigIntPr(BigInt(amount)), owners);
      const utxos = [
        getUtxo(0, assetId, getOutput(1, owners)),
        // an output that cannot be spent yet
        getUtxo(1, assetId, getOutput(2, lockedOwners)),
        // an output that can only be staked for now
        getUtxo(2, assetId, new pvmSerial.StakeableLockOut(new BigIntPr(lockTime), getOutput(4, owners))),
        // an output of another asset
        getUtxo(3, otherAssetId, getOutput(8, owners)),
      ];
      mockUtxosOnP(t, utxos);

      // the locked outputs are included in the balance and the other asset is not
      assert.strictEqual(await network.getBalanceOnP(pAddress), BigInt(7e9));
    });

    it("balance wrapped on C", async () => {
      await network.getBalanceWrappedOnC(await wallet.getPublicKey());
    });

    it("balance staked on P", async () => {
      await network.getBalanceStakedOnP(await wallet.getPublicKey());
    });

    it("balance staked on P of validations and delegations", async (t) => {
      const pAddress = env.getPAddress(0);
      const otherPAddress = env.getPAddress(1);
      const validators = [
        // a validation and a delegation rewarded to the address
        {
          weight: 1000,
          reward: pAddress,
          delegators: [
            { weight: 100, reward: pAddress },
            { weight: 200, reward: otherPAddress },
          ],
          listedWithAll: true,
        },
        // a delegation rewarded to the address, to a validator rewarded to another address
        { weight: 2000, reward: otherPAddress, delegators: [{ weight: 30, reward: pAddress }], listedWithAll: true },
        // a delegation that the node does not list with all validators
        { weight: 3000, reward: otherPAddress, delegators: [{ weight: 4, reward: pAddress }], listedWithAll: false },
        // a validator without delegators
        { weight: 5000, reward: otherPAddress, delegators: [], listedWithAll: true },
      ];
      const getCurrentValidators = mockValidatorsOnP(t, validators);

      // a stake is counted for the owner of its reward
      assert.strictEqual(await network.getBalanceStakedOnP(pAddress), BigInt(1134e9));
      assert.strictEqual(await network.getBalanceStakedOnP(otherPAddress), BigInt(10200e9));
      // for each balance, a request for all validators and one for the validator listed without its delegators
      assert.strictEqual(getCurrentValidators.mock.callCount(), 4);
    });

    it("stakes on P", async () => {
      const publicKey = await wallet.getPublicKey();
      const stakes = await network.getStakesOnP(publicKey);
      const balance = await network.getBalanceStakedOnP(publicKey);
      const amount = stakes.map((s) => s.amount).reduce((sum, value) => sum + value, BigInt(0));
      assert.strictEqual(balance, amount, "staked amounts do not sum to the staked balance");
    });

    it("balance not imported to C", async () => {
      await network.getBalanceNotImportedToC(await wallet.getPublicKey());
    });

    it("balance not imported to P", async () => {
      await network.getBalanceNotImportedToP(await wallet.getPublicKey());
    });

    it("balance", async () => {
      const publicKey = await wallet.getPublicKey();
      const balance = await network.getBalance(publicKey);
      assert.deepStrictEqual(balance, await getSeparateBalances(publicKey, publicKey));
    });

    it("balance of addresses", async () => {
      const publicKey = await wallet.getPublicKey();
      const cAddress = network.getCAddress(publicKey);
      const pAddress = network.getPAddress(publicKey);
      const balance = await network.getBalance(cAddress, pAddress);
      assert.deepStrictEqual(balance, await network.getBalance(publicKey));
      assert.deepStrictEqual(balance, await getSeparateBalances(cAddress, pAddress));
    });

    it("balance of addresses in other forms", async () => {
      const cAddress = env.getCAddress();
      const pAddress = env.getPAddress();
      const balance = await network.getBalance(cAddress, pAddress);
      assert.deepStrictEqual(await network.getBalance(cAddress.toLowerCase(), pAddress), balance);
      assert.deepStrictEqual(await network.getBalance(cAddress, `P-${pAddress}`), balance);
    });

    it("balance of addresses of different public keys", async () => {
      const cAddress = env.getCAddress(0);
      const pAddress = env.getPAddress(1);
      const balance = await network.getBalance(cAddress, pAddress);
      assert.deepStrictEqual(balance, await getSeparateBalances(cAddress, pAddress));
    });

    it("balance of invalid addresses", async () => {
      const publicKey = env.getPublicKey();
      const cAddress = env.getCAddress();
      const pAddress = env.getPAddress();
      const invalidCAddress = /Invalid C-chain address/;
      const invalidPAddress = /Invalid P-chain address/;

      // the addresses in the wrong order
      await assert.rejects(network.getBalance(pAddress, cAddress), invalidCAddress);
      // a public key in place of the C-chain address
      await assert.rejects(network.getBalance(publicKey, pAddress), invalidCAddress);
      // a C-chain address without the prefix, of a wrong length and with an invalid checksum
      await assert.rejects(network.getBalance(cAddress.slice(2), pAddress), invalidCAddress);
      await assert.rejects(network.getBalance(cAddress.slice(0, -2), pAddress), invalidCAddress);
      await assert.rejects(network.getBalance(swapCaseOfLastLetter(cAddress), pAddress), invalidCAddress);

      // a C-chain address or a public key in place of the P-chain address
      await assert.rejects(network.getBalance(cAddress, cAddress), invalidPAddress);
      await assert.rejects(network.getBalance(cAddress, publicKey), invalidPAddress);
      // a P-chain address of another network and with an invalid checksum
      const otherNetwork = network === Network.FLARE ? Network.COSTON2 : Network.FLARE;
      await assert.rejects(network.getBalance(cAddress, otherNetwork.getPAddress(publicKey)), invalidPAddress);
      await assert.rejects(network.getBalance(cAddress, pAddress.slice(0, -1)), invalidPAddress);
      // an empty P-chain address is not considered as omitted
      await assert.rejects(network.getBalance(cAddress, ""), invalidPAddress);

      // a single address is not a public key
      await assert.rejects(network.getBalance(cAddress));
      await assert.rejects(network.getBalance(pAddress));
    });
  });

  function getFlarejs(): NetworkCore["flarejs"] {
    return (network as unknown as { _core: NetworkCore })._core.flarejs;
  }

  async function getAssetId(): Promise<Id> {
    return Id.fromString(await getFlarejs().getAssetId());
  }

  function getUtxo(index: number, assetId: Id, output: TransferOutput | pvmSerial.StakeableLockOut): Utxo {
    const txId = new Id(new Uint8Array(32));
    return new Utxo(new avaxSerial.UTXOID(txId, new Int(index)), assetId, output);
  }

  /**
   * Replaces the node's P-chain outputs by the given ones for the duration of the test.
   * As the node, it returns at most 1024 outputs that follow the output given as the start index.
   */
  function mockUtxosOnP(t: TestContext, utxos: Utxo[]) {
    const pvmApi = getFlarejs().pvmApi;
    type GetUtxos = typeof pvmApi.getUTXOs;
    const getUTXOs: GetUtxos = async (input) => {
      const start = input.startIndex ? utxos.findIndex((u) => u.ID() === input.startIndex.utxo) + 1 : 0;
      const page = utxos.slice(start, start + Math.min(input.limit ?? 1024, 1024));
      const last = page.length > 0 ? page[page.length - 1].ID() : (input.startIndex?.utxo ?? "");
      return {
        utxos: page,
        numFetched: page.length,
        endIndex: { address: input.addresses[0], utxo: last },
        encoding: "hex",
      };
    };
    return t.mock.method(pvmApi, "getUTXOs", getUTXOs);
  }

  type MockedValidator = {
    weight: number;
    reward: string;
    delegators: Array<{ weight: number; reward: string }>;
    listedWithAll: boolean;
  };

  /**
   * Replaces the node's current validators by the given ones for the duration of the test.
   * The delegators of a validator are always listed in the response for its node, and in the response
   * for all validators only if the validator is marked so.
   */
  function mockValidatorsOnP(t: TestContext, validators: MockedValidator[]) {
    const pvmApi = getFlarejs().pvmApi;
    type GetCurrentValidators = typeof pvmApi.getCurrentValidators;
    const owner = (pAddress: string) => ({ locktime: "0", threshold: "1", addresses: [`P-${pAddress}`] });
    const getValidator = (validator: MockedValidator, index: number, withDelegators: boolean) => {
      const nodeID = `NodeID-${index}`;
      const stake = (txID: string, weight: number) => ({
        txID,
        nodeID,
        startTime: "1",
        endTime: "2",
        weight: String(weight),
        potentialReward: "0",
      });
      const delegators = validator.delegators.map((d, i) => ({
        ...stake(`delegator-${index}-${i}`, d.weight),
        rewardOwner: owner(d.reward),
      }));
      return {
        ...stake(`validator-${index}`, validator.weight),
        validationRewardOwner: owner(validator.reward),
        delegationRewardOwner: owner(validator.reward),
        delegationFee: "10",
        delegatorCount: String(delegators.length),
        delegators: withDelegators ? delegators : undefined,
      };
    };
    const getCurrentValidators: GetCurrentValidators = async (input) => {
      const nodeIDs = input?.nodeIDs;
      const response = validators
        .map((v, i) => (nodeIDs ? getValidator(v, i, true) : getValidator(v, i, v.listedWithAll)))
        .filter((v) => !nodeIDs || nodeIDs.includes(v.nodeID));
      return { validators: response } as unknown as Awaited<ReturnType<GetCurrentValidators>>;
    };
    return t.mock.method(pvmApi, "getCurrentValidators", getCurrentValidators);
  }

  async function getSeparateBalances(publicKeyOrCAddress: string, publicKeyOrPAddress: string): Promise<Balance> {
    return {
      availableOnC: await network.getBalanceOnC(publicKeyOrCAddress),
      availableOnP: await network.getBalanceOnP(publicKeyOrPAddress),
      wrappedOnC: await network.getBalanceWrappedOnC(publicKeyOrCAddress),
      stakedOnP: await network.getBalanceStakedOnP(publicKeyOrPAddress),
      notImportedToC: await network.getBalanceNotImportedToC(publicKeyOrPAddress),
      notImportedToP: await network.getBalanceNotImportedToP(publicKeyOrPAddress),
    };
  }

  function swapCaseOfLastLetter(cAddress: string): string {
    const index = cAddress.search(/[a-fA-F][0-9]*$/);
    assert.ok(index >= 2, "the address has no letters");
    const letter = cAddress[index];
    const swapped = letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase();
    return cAddress.slice(0, index) + swapped + cAddress.slice(index + 1);
  }
}
