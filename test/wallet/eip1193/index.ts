import { describe, it } from "node:test";
import assert from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { EIP1193Wallet, EIP1193WalletController } from "../../../src";
import { TestProvider } from "./provider";
import { ethers, Transaction } from "ethers";

function runSendTransactionParamsTests(): void {
  describe("send transaction params", () => {
    const from = "0x98A6Ed8F0D9b21e38033858c58d3c3e4F332565B";
    const to = "0xcc67F17F319044D723Ffe9Bb70FBC205C90CbA4C";
    const accessList = [{ address: to, storageKeys: [ethers.ZeroHash] }];

    it("transaction of type 2", () => {
      const tx = Transaction.from({
        type: 2,
        chainId: 114,
        nonce: 7,
        to,
        value: BigInt(0),
        data: "0xd0e30db0",
        gasLimit: 21000,
        maxFeePerGas: BigInt(1000e9),
        maxPriorityFeePerGas: BigInt(1),
      });
      assert.deepStrictEqual(EIP1193Wallet.getSendTransactionParams(tx.unsignedSerialized, from), {
        from,
        to,
        gas: "0x5208",
        value: "0x0",
        data: "0xd0e30db0",
        chainId: "0x72",
        type: "0x2",
        maxFeePerGas: "0xe8d4a51000",
        maxPriorityFeePerGas: "0x1",
      });
    });

    it("transaction of type 2 with an access list", () => {
      const tx = Transaction.from({ type: 2, chainId: 114, to, gasLimit: 30000, accessList });
      const params = EIP1193Wallet.getSendTransactionParams(tx.unsignedSerialized, from);
      assert.deepStrictEqual(params.accessList, accessList);
    });

    it("transaction of type 1", () => {
      const tx = Transaction.from({
        type: 1,
        chainId: 14,
        to,
        value: BigInt(5),
        gasLimit: 30000,
        gasPrice: BigInt(25e9),
        accessList,
      });
      const params = EIP1193Wallet.getSendTransactionParams(tx.unsignedSerialized, from);
      assert.strictEqual(params.type, "0x1");
      assert.strictEqual(params.gasPrice, "0x5d21dba00");
      assert.strictEqual(params.maxFeePerGas, undefined);
      assert.deepStrictEqual(params.accessList, accessList);
    });

    it("legacy transaction without a chain id", () => {
      const tx = Transaction.from({ type: 0, to, gasLimit: 21000, gasPrice: BigInt(25e9) });
      const params = EIP1193Wallet.getSendTransactionParams(tx.unsignedSerialized, from);
      assert.strictEqual(params.type, "0x0");
      assert.strictEqual(params.chainId, undefined);
      assert.strictEqual(params.gasPrice, "0x5d21dba00");
    });

    it("contract creation", () => {
      const tx = Transaction.from({ type: 2, chainId: 114, data: "0x6080", gasLimit: 100000 });
      const params = EIP1193Wallet.getSendTransactionParams(tx.unsignedSerialized, from);
      assert.strictEqual("to" in params, false);
    });

    it("no nonce", () => {
      const tx = Transaction.from({ type: 2, chainId: 114, nonce: 9, to, gasLimit: 21000 });
      const params = EIP1193Wallet.getSendTransactionParams(tx.unsignedSerialized, from);
      assert.strictEqual("nonce" in params, false);
    });

    it("unsupported transaction type", () => {
      const tx = Transaction.from({
        type: 4,
        chainId: 114,
        to,
        gasLimit: 50000,
        authorizationList: [
          {
            address: to,
            nonce: BigInt(0),
            chainId: BigInt(114),
            signature: ethers.Signature.from({ r: `0x${"11".repeat(32)}`, s: `0x${"22".repeat(32)}`, yParity: 0 }),
          },
        ],
      });
      assert.throws(() => EIP1193Wallet.getSendTransactionParams(tx.unsignedSerialized, from), /type 4/);
    });
  });
}

async function execute() {
  runSendTransactionParamsTests();

  let accounts: any;
  const TEST_ACCOUNTS_FILE = path.join("test", "keys", "eip1193_accounts.json");
  if (existsSync(TEST_ACCOUNTS_FILE)) {
    accounts = JSON.parse(readFileSync(TEST_ACCOUNTS_FILE).toString());
  } else {
    console.info(
      `To execute tests provide json file ${TEST_ACCOUNTS_FILE} with a list of accounts, each containing 'private_key' and 'address' field.`
    );
    process.exitCode = 1;
    return;
  }

  const provider = new TestProvider(accounts.map((a: { private_key: string }) => a.private_key));
  const controller = new EIP1193WalletController(provider);

  describe("controller", () => {
    it("active wallet", async () => {
      const wallet = await controller.getActiveWallet();
      assert.strictEqual(await wallet.getCAddress(), accounts[0].address);
    });

    it("wallets", async () => {
      const wallets = await controller.getWallets();
      for (let i = 0; i < wallets.length; i++) {
        assert.strictEqual(await wallets[i].getCAddress(), accounts[i].address);
      }
    });

    it("wallet change", async () => {
      let activeWallet = await controller.getActiveWallet();
      assert.strictEqual(await activeWallet.getCAddress(), accounts[0].address);

      controller.onWalletChange((wallet: EIP1193Wallet) => {
        activeWallet = wallet;
      });

      const index = 1;
      provider.changeAccount(index);
      assert.strictEqual(await activeWallet.getCAddress(), accounts[index].address);
    });
  });

  describe("wallet", () => {
    it("public key", async () => {
      const wallet = await controller.getActiveWallet();
      await wallet.getPublicKey();
    });

    it("personal message", async () => {
      const wallet = await controller.getActiveWallet();
      await wallet.signEthMessage("test");
    });

    it("coston transaction", async () => {
      let wallets = await controller.getWallets();
      provider.changeAccount(Math.floor(wallets.length * Math.random()));
      provider.changeAccount(Math.floor(wallets.length * Math.random()));
      wallets = await controller.getWallets();
      const wallet = wallets[0];
      const recipient = await wallets[1].getCAddress();
      const tx = Transaction.from({
        to: recipient,
        value: BigInt(1e15),
        chainId: 16,
        gasLimit: 21000,
        maxFeePerGas: BigInt(500 * 1e9),
        maxPriorityFeePerGas: BigInt(0),
      });
      await wallet.signAndSubmitCTransaction(tx.unsignedSerialized);
    });

    it("coston2 transaction", async () => {
      let wallets = await controller.getWallets();
      provider.changeAccount(Math.floor(wallets.length * Math.random()));
      provider.changeAccount(Math.floor(wallets.length * Math.random()));
      wallets = await controller.getWallets();
      const wallet = wallets[0];
      const recipient = await wallets[1].getCAddress();
      const tx = Transaction.from({
        to: recipient,
        value: BigInt(1e15),
        chainId: 114,
        gasLimit: 21000,
        maxFeePerGas: BigInt(500 * 1e9),
        maxPriorityFeePerGas: BigInt(0),
      });
      await wallet.signAndSubmitCTransaction(tx.unsignedSerialized);
    });
  });
}

execute();
