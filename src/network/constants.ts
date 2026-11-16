export type KeyOfType<Type, ValueType> = keyof {
  [Key in keyof Type as Type[Key] extends ValueType ? Key : never]: any;
};

/**
 * Network constants.
 */
export class Constants {
  constructor() {
    this._setCommon();
  }

  /**
   * Network id
   */
  hrp: string;

  /**
   * The RPC address of the node for network connection
   */
  rpc: string;

  /**
   * Time in milliseconds after transaction submission before
   * error is thrown if the transaction is not confirmed
   */
  txConfirmationTimeout: number;

  /**
   * Time in milliseconds that determines the delay between two
   * consecutive checks if a transaction is confirmed
   */
  txConfirmationCheckout: number;

  /**
   * The gas limit used in EVM transfers
   */
  evmTransferGasLimit: bigint;

  /**
   * The share of estimated gas limit to specify as extra in C-chain transactions
   * (does not apply to EVM transfers), which is used in combination with evmGasLimitExtraAbs
   * (the maximum value prevails)
   */
  evmGasLimitExtraRel: number;

  /**
   * The amount of estimated gas limit to specify as extra in C-chain transactions
   * (does not apply to EVM transfers), which is used in combination with evmGasLimitExtraRel
   * (the maximum value prevails)
   */
  evmGasLimitExtraAbs: bigint;

  /**
   * The default base fee in weis used as fallback for C-chain transactions
   */
  evmBaseFee: bigint;

  /**
   * The default max fee per gas in weis used as fallback for C-chain transactions
   */
  evmMaxFeePerGas: bigint;

  /**
   * The default max priority fee per gas in weis used as fallback for C-chain transactions
   */
  evmMaxPriorityFeePerGas: bigint;

  /**
   * The default allocated fee in weis for P-chain transactions
   */
  pvmAllocatedFee: bigint;

  /**
   * The share of current network fee to specify as extra in P-chain transactions
   */
  pvmBaseFeeExtraRel: number;

  /**
   * The address of the FlareContractRegistry contract
   */
  address_FlareContractRegistry: string;

  /**
   * The address of (Gnosis) Safe Proxy factory for creating smart accounts
   */
  address_SafeProxyFactory: string;

  /**
   * The address of (Gnosis) Safe Singleton for creating smart accounts
   */
  address_SafeSingleton: string;

  /**
   * The address of (Gnosis) Safe fallback handler for creating smart accounts
   */
  address_SafeFallbackHandler: string;

  /**
   * The base url of FDC verifiers service
   */
  api_FdcVerifiersBaseUrl: string;

  /**
   * The API key for a FDC verifiers service
   */
  api_FdcVerifiersKey: string;

  /**
   * The base url of a FDC data availability service
   */
  api_FdcDABaseUrl: string;

  /**
   * The API key for a FDC data availability service
   */
  api_FdcDAKey: string;

  /**
   * The base url of a C-chain block explorer with an Etherscan compatible API
   * (used for public key recovery)
   */
  api_ExplorerBaseUrl: string;

  copy(): Constants {
    return Constants.fromJson(this.toJson());
  }

  toJson(): string {
    return JSON.stringify(this, (_, value) => (typeof value === "bigint" ? value.toString() : value));
  }

  static fromJson(json: string): Constants {
    const parsed = JSON.parse(json);
    const constants = new Constants();
    for (const t in parsed) {
      constants[t] = typeof constants[t] === "bigint" ? BigInt(parsed[t]) : parsed[t];
    }
    return constants;
  }

  /**
   * Default constants for the main Flare network.
   */
  static readonly FLARE = this._flare();

  /**
   * Prepares default constants for the main Flare network.
   * @returns Constants of class {@link Constants}.
   */
  protected static _flare(): Constants {
    const constants = new Constants();
    constants.hrp = "flare";
    constants.api_FdcVerifiersBaseUrl = "https://fdc-verifiers-mainnet.flare.network";
    constants.rpc = "https://flare-api.flare.network/ext/bc/C/rpc";
    constants.api_FdcDABaseUrl = "https://flr-data-availability.flare.network";
    constants.api_ExplorerBaseUrl = "https://flare-explorer.flare.network";
    return constants;
  }

  /**
   * Default constants for the canary Flare network.
   */
  static readonly SONGBIRD = this._songbird();

  /**
   * Prepares default constants for the canary Flare network.
   * @returns Constants of class {@link Constants}.
   */
  protected static _songbird(): Constants {
    const constants = new Constants();
    constants.hrp = "songbird";
    constants.rpc = "https://songbird-api.flare.network/ext/bc/C/rpc";
    constants.api_FdcVerifiersBaseUrl = "https://fdc-verifiers-mainnet.flare.network";
    constants.api_FdcDABaseUrl = "https://sgb-data-availability.flare.network";
    constants.api_ExplorerBaseUrl = "https://songbird-explorer.flare.network";
    return constants;
  }

  /**
   * Default constants for the test Flare network.
   */
  static readonly COSTON2 = this._coston2();

  /**
   * Prepares default constants for the test Flare network.
   * @returns Constants of class {@link Constants}.
   */
  protected static _coston2(): Constants {
    const constants = new Constants();
    constants.hrp = "costwo";
    constants.rpc = "https://coston2-api.flare.network/ext/bc/C/rpc";
    constants.api_FdcVerifiersBaseUrl = "https://fdc-verifiers-testnet.flare.network";
    constants.api_FdcDABaseUrl = "https://ctn2-data-availability.flare.network";
    constants.api_ExplorerBaseUrl = "https://coston2-explorer.flare.network";
    return constants;
  }

  /**
   * Default constants for the test canary Flare network.
   */
  static readonly COSTON = this._coston();

  /**
   * Prepares default constants for the test canary Flare network.
   * @returns Constants of class {@link Constants}.
   */
  protected static _coston(): Constants {
    const constants = new Constants();
    constants.hrp = "coston";
    constants.rpc = "https://coston-api.flare.network/ext/bc/C/rpc";
    constants.api_FdcVerifiersBaseUrl = "https://fdc-verifiers-testnet.flare.network";
    constants.api_FdcDABaseUrl = "https://ctn-data-availability.flare.network";
    constants.api_ExplorerBaseUrl = "https://coston-explorer.flare.network";
    return constants;
  }

  protected _setCommon(): void {
    this.txConfirmationTimeout = 60000;
    this.txConfirmationCheckout = 2000;
    this.evmTransferGasLimit = BigInt(42000);
    this.evmGasLimitExtraRel = 0.05;
    this.evmGasLimitExtraAbs = BigInt(75000);
    this.evmBaseFee = BigInt(25 * 1e9);
    this.evmMaxFeePerGas = BigInt(50 * 1e9);
    this.evmMaxPriorityFeePerGas = BigInt(0);
    this.pvmAllocatedFee = BigInt(1e17);
    this.pvmBaseFeeExtraRel = 0.05;
    this.address_FlareContractRegistry = "0xaD67FE66660Fb8dFE9d6b1b4240d8650e30F6019";
    this.address_SafeProxyFactory = "0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67";
    this.address_SafeSingleton = "0x29fcB43b46531BcA003ddC8FCB67FFE91900C762";
    this.address_SafeFallbackHandler = "0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99";
    this.api_FdcVerifiersKey = "00000000-0000-0000-0000-000000000000";
    this.api_FdcDAKey = "00000000-0000-0000-0000-000000000000";
  }
}
