import { describe, it } from "node:test";
import assert from "node:assert";
import { Wallet } from "ethers";
import type { TestEnvironment } from "./env";
import { Constants, Network } from "../../src";

// Coston2 accounts that have sent a transaction of the given type
// (type 1 includes an access list, which block explorers do not return)
const COSTON2_SENDERS = [
  {
    txType: 0,
    cAddress: "0xcc67F17F319044D723Ffe9Bb70FBC205C90CbA4C",
    publicKey:
      "0x04d8224a610c8f8a13f341b89d7311d553097655f0c46900065d9e4ed9a498abb0c85b53b9e220535c66f0321a57688d59207a6438819b45aa8c31ac5d6aac1418",
  },
  {
    txType: 1,
    cAddress: "0xb18276d01097aADA82be83d30fAd63c54181d6Be",
    publicKey:
      "0x04b463970489041e65184b6891e8e891fa3524a4e9183103fc6b7435c951545966e077251f4f899c38ad263efe23ba3396179819f9b59491d8887683ea3a4b42d7",
  },
  {
    txType: 2,
    cAddress: "0x98A6Ed8F0D9b21e38033858c58d3c3e4F332565B",
    publicKey:
      "0x0444192e2414dfcb687c69680846818c4154549e1f2ecb1338e5398422f8d21f11f25fa1a938610b69eab5da49997a1971a4dc97b00c47781236ac003eb971084e",
  },
];

export function runRecoverPublicKeyTests(env: TestEnvironment): void {
  const network = env.network;

  describe("Public key recovery tests", () => {
    it("recover public key of the test account", async () => {
      const publicKey = await network.recoverPublicKey(env.getCAddress());
      assert.strictEqual(publicKey, env.getPublicKey(), "incorrect public key");
    });

    if (network === Network.COSTON2) {
      for (const sender of COSTON2_SENDERS) {
        it(`recover public key from transaction of type ${sender.txType}`, async () => {
          const publicKey = await network.recoverPublicKey(sender.cAddress);
          assert.strictEqual(publicKey, sender.publicKey, "incorrect public key");
        });
      }
    }

    it("recover public key of an address without transactions", async () => {
      const publicKey = await network.recoverPublicKey(Wallet.createRandom().address);
      assert.strictEqual(publicKey, null, "public key should not be recovered");
    });

    it("recover public key of a contract address", async () => {
      const publicKey = await network.recoverPublicKey(Constants.COSTON2.address_FlareContractRegistry);
      assert.strictEqual(publicKey, null, "public key should not be recovered");
    });

    it("recover public key of an invalid address", async () => {
      await assert.rejects(network.recoverPublicKey("0x1234"));
    });

    it("recover public key with an unreachable block explorer", async () => {
      const constants = Constants.COSTON2.copy();
      constants.api_ExplorerBaseUrl = "http://127.0.0.1:1";
      const unreachable = new Network(constants);
      await assert.rejects(unreachable.recoverPublicKey(env.getCAddress()), /not reachable/);
    });
  });
}
