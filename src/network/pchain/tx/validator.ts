import { Address, type UnsignedTx, utils as futils, networkIDs } from "@flarenetwork/flarejs";
import { NetworkBased } from "../../core";

export class Validator extends NetworkBased {
  async getAddPermissionlessValidatorTx(
    pAddress: string,
    amount: bigint,
    nodeId: string,
    start: bigint,
    end: bigint,
    delegationFee: bigint,
    popBLSPublicKey: string,
    popBLSSignature: string
  ): Promise<UnsignedTx> {
    const context = await this._core.flarejs.getContext();

    const pAddressForP = `P-${pAddress}`;
    const pAddressBytes = futils.bech32ToBytes(pAddressForP);
    const fromAddressesBytes = [pAddressBytes];
    const rewardAddresses = [pAddressBytes];
    const delegatorRewardsOwner = [pAddressBytes];
    const changeAddressesBytes = [pAddressBytes];
    const subnetId = networkIDs.PrimaryNetworkID.toString();
    const utxosData = await this._core.flarejs.pvmApi.getUTXOs({ addresses: [pAddressForP] });
    const utxos = utxosData.utxos;
    const weight = amount / BigInt(1e9);
    const shares = Number(delegationFee) * 1e2;
    const locktime = BigInt(0);
    const threshold = 1;
    const publicKey = futils.hexToBuffer(popBLSPublicKey);
    const signature = futils.hexToBuffer(popBLSSignature);
    const feeState = await this._core.flarejs.getFeeState(this._core.const.pvmBaseFeeExtraRel);

    return this._core.flarejs.pvm.newAddPermissionlessValidatorTx(
      {
        feeState,
        fromAddressesBytes,
        subnetId,
        nodeId,
        start,
        end,
        weight,
        rewardAddresses,
        delegatorRewardsOwner,
        changeAddressesBytes,
        utxos,
        shares,
        threshold,
        locktime,
        publicKey,
        signature,
      },
      context
    );
  }

  async getAddAutoRenewedValidatorTx(
    pAddress: string,
    amount: bigint,
    nodeId: string,
    period: bigint,
    delegationFee: bigint,
    popBLSPublicKey: string,
    popBLSSignature: string
  ): Promise<UnsignedTx> {
    const context = await this._core.flarejs.getContext();

    const pAddressForP = `P-${pAddress}`;
    const pAddressBytes = futils.bech32ToBytes(pAddressForP);
    const fromAddressesBytes = [pAddressBytes];
    const rewardAddresses = [pAddressBytes];
    const delegatorRewardsOwner = [pAddressBytes];
    const ownerAddresses = [pAddressBytes];
    const changeAddressesBytes = [pAddressBytes];
    const utxosData = await this._core.flarejs.pvmApi.getUTXOs({ addresses: [pAddressForP] });
    const utxos = utxosData.utxos;
    const weight = amount / BigInt(1e9);
    const shares = Number(delegationFee) * 1e2;
    const autoCompoundRewardShares = 0;
    const locktime = BigInt(0);
    const threshold = 1;
    const publicKey = futils.hexToBuffer(popBLSPublicKey);
    const signature = futils.hexToBuffer(popBLSSignature);
    const feeState = await this._core.flarejs.getFeeState(this._core.const.pvmBaseFeeExtraRel);

    return this._core.flarejs.pvm.newAddAutoRenewedValidatorTx(
      {
        feeState,
        fromAddressesBytes,
        nodeId,
        period,
        weight,
        rewardAddresses,
        delegatorRewardsOwner,
        ownerAddresses,
        changeAddressesBytes,
        utxos,
        shares,
        autoCompoundRewardShares,
        threshold,
        locktime,
        publicKey,
        signature,
      },
      context
    );
  }

  async getSetAutoRenewedValidatorConfigTx(
    pAddress: string,
    nodeId: string,
    validatorTxId: string,
    authIndex: number,
    period: bigint
  ): Promise<UnsignedTx> {
    const context = await this._core.flarejs.getContext();

    const pAddressForP = `P-${pAddress}`;
    const pAddressBytes = futils.bech32ToBytes(pAddressForP);
    const fromAddressesBytes = [pAddressBytes];
    const changeAddressesBytes = [pAddressBytes];
    const utxosData = await this._core.flarejs.pvmApi.getUTXOs({ addresses: [pAddressForP] });
    const utxos = utxosData.utxos;
    const auth = [authIndex];
    // the auto-compound reward shares are kept as currently set for the validator
    const validatorsData = await this._core.flarejs.pvmApi.getCurrentValidators({ nodeIDs: [nodeId] });
    const validator = validatorsData.validators.find((v) => v.nodeID === nodeId) as any;
    if (validator?.autoCompoundRewardShares === undefined) {
      throw new Error("Auto-renewed validator with the specified node id does not exist");
    }
    const autoCompoundRewardShares = Number(validator.autoCompoundRewardShares);
    const feeState = await this._core.flarejs.getFeeState(this._core.const.pvmBaseFeeExtraRel);

    const unsignedTx = this._core.flarejs.pvm.newSetAutoRenewedValidatorConfigTx(
      {
        feeState,
        fromAddressesBytes,
        changeAddressesBytes,
        utxos,
        validatorTxId,
        auth,
        autoCompoundRewardShares,
        period,
      },
      context
    );
    // the builder maps only the inputs to addresses, so the address of the validator authority
    // is mapped to the signature index of the last credential here
    unsignedTx.addressMaps.push(new futils.AddressMap([[new Address(pAddressBytes), 0]]));
    return unsignedTx;
  }
}
