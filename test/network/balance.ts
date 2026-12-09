import { describe, it } from "node:test";
import assert from "node:assert";
import { type Balance, Network } from "../../src";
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

    it("balance wrapped on C", async () => {
      await network.getBalanceWrappedOnC(await wallet.getPublicKey());
    });

    it("balance staked on P", async () => {
      await network.getBalanceStakedOnP(await wallet.getPublicKey());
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
