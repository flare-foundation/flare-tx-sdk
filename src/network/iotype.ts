/**
 * The type used for returning account balance information.
 * @remark All provided amounts are in weis.
 */
export type Balance = {
  availableOnC: bigint;
  availableOnP: bigint;
  wrappedOnC: bigint;
  stakedOnP: bigint;
  notImportedToC: bigint;
  notImportedToP: bigint;
};

/**
 * The type used for returning basic RNat project information
 */
export type RNatProject = {
  id: number;
  name: string;
  claimingDisabled: boolean;
};

/**
 * The type used for returning basic RNat project information together with the claimable reward
 */
export type RNatProjectAndClaimableReward = RNatProject & {
  claimableReward: bigint; // reward in wei claimable by the owner
};

/**
 * The type used for returning detailed RNat project information
 */
export type RNatProjectInfo = {
  name: string; // project name
  distributor: string; // address of the distributor of the rewards for the project
  currentMonthDistributionEnabled: boolean; // if reward distribution is possible for the current month
  distributionDisabled: boolean; // if distribution of the rewards is disabled
  claimingDisabled: boolean; // if claiming of rewards is disabled
  totalAssignedRewards: bigint; // total rewards awarded by Flare for this project
  totalDistributedRewards: bigint; // total distributed amount of assigned rewards by the distributor
  totalClaimedRewards: bigint; // total claimed amount of the distributed rewards by the users
  totalUnassignedUnclaimedRewards: bigint; // total rewards that are claimed back by Flare if distribution and claiming is permanently disabled for the project
  monthsWithRewards: Array<bigint>; // list of months with claimable rewards
};

/**
 * The type used for returning RNat account balance
 */
export type RNatAccountBalance = {
  wNatBalance: bigint;
  rNatBalance: bigint;
  lockedBalance: bigint;
};

/**
 * The type used for returning foundation proposal information
 */
export type FoundationProposalInfo = {
  proposer: string; // address of the proposal submitter
  accept: boolean; // type of the proposal - accept or reject
  votePowerBlock: bigint; // block number used to determine the vote powers in voting process
  voteStartTime: bigint; // start time (in seconds from epoch) of the proposal voting
  voteEndTime: bigint; // end time (in seconds from epoch) of the proposal voting
  thresholdConditionBP: bigint; // percentage in base points of the total vote power required for the proposal "quorum"
  majorityConditionBP: bigint; // percentage in base points of the proper relation between FOR and AGAINST votes
  circulatingSupply: bigint; // circulating supply at votePowerBlock
  description: string; // description of the proposal
  state: FoundationProposalState; // state of the proposal
  votePowerFor: bigint; // accumulated vote power for the proposal
  votePowerAgainst: bigint; // accumulated vote power against the proposal
};

/**
 * Foundation proposal states
 */
export enum FoundationProposalState {
  PENDING = 0,
  ACTIVE = 1,
  DEFEATED = 2,
  SUCCEEDED = 3,
  QUEUED = 4,
  EXPIRED = 5,
  EXECUTED = 6,
  CANCELED = 7,
}

/**
 * Foundation proposal support
 */
export enum FoundationProposalSupport {
  AGAINST = 0,
  FOR = 1,
}

/**
 * FTSO reward claim types
 */
export enum ClaimType {
  DIRECT = 0,
  FEE = 1,
  WNAT = 2,
  MIRROR = 3,
  CCHAIN = 4,
}

/**
 * The type used for returning FTSO reward state information
 */
export type FtsoRewardState = {
  rewardEpochId: bigint;
  beneficiary: string; // C-chain address or node id (if claimType is MIRROR)
  amount: bigint; // in weis
  claimType: ClaimType;
  initialised: boolean;
};

/**
 * The type used for specifying FTSO reward claims
 */
export type FtsoRewardClaim = {
  rewardEpochId: bigint;
  beneficiary: string; // C-chain address or node id (if claimType is MIRROR)
  amount: bigint; // in weis
  claimType: ClaimType;
};

/**
 * The type used for specifying FTSO reward claims with Merkle proofs
 */
export type FtsoRewardClaimWithProof = {
  merkleProof: string[];
  body: FtsoRewardClaim;
};

/**
 * The type used for returning FTSO delegate information
 */
export type FtsoDelegate = {
  address: string;
  shareBP: bigint;
};

/**
 * Source networks in FDC protocol
 */
export enum FdcSourceNetwork {
  ETH = "ETH",
  FLR = "FLR",
  SGB = "SGB",
  BTC = "BTC",
  DOGE = "DOGE",
  XRP = "XRP",
}

/**
 * The type used for describing FDC attestation request
 */
export type FdcAttestationRequest = {
  data: string;
  votingRoundId: number | null; // null if the request was not submitted (e.g., only approved by a smart account owner)
};

/**
 * The type used for describing FDC attestation
 */
export type FdcAttestation = {
  response: {
    attestationType: string;
    sourceId: string;
    votingRound: number;
    lowestUsedTimestamp: bigint;
    requestBody: any;
    responseBody: any;
  };
  proof: Array<string>;
};

/**
 * The type used for returning information on stakes on the P-chain
 */
export type Stake = {
  txId: string; // stake transaction id
  type: StakeType; // stake type
  pAddress: string; // stake reward owner
  nodeId: string; // code of the validator node
  startTime: bigint; // in seconds from unix
  endTime: bigint; // in seconds from unix
  amount: bigint; // staked amount in weis
  delegationFee?: bigint; // percentage in base points provided if type == `validator`
  nextPeriod?: bigint; // in seconds, provided if the validator is auto-renewed (0 if not renewed after `endTime`)
  validatorAuthority?: Array<string>; // P-chain addresses that can update the configuration, provided if the validator is auto-renewed
  validatorAuthorityThreshold?: number; // number of addresses from `validatorAuthority` required to sign, provided if the validator is auto-renewed
};

/**
 * Stake types
 */
export enum StakeType {
  DELEGATOR = "delegator",
  VALIDATOR = "validator",
}

/**
 * The type used for returning information on stake limits
 */
export type StakeLimits = {
  minStakeDuration: bigint; // in seconds
  maxStakeDuration: bigint; // in seconds
  minStakeAmountDelegator: bigint; // in weis
  minStakeAmountValidator: bigint; // in weis
  maxStakeAmount: bigint; // in weis
};

/**
 * The type used for representing a Safe smart account
 */
export type SafeSmartAccount = {
  address: string;
  owners: Array<string>;
  threshold: bigint;
};

/**
 * The type used for returning information on a transaction
 */
export type TransactionInfo = {
  chain: "C" | "P"; // the chain on which the transaction is executed (C-chain export and import transactions are on the C-chain)
  unsignedTxHex: string | null; // the unsigned transaction in the hexadecimal encoding (null if the node does not provide the transaction)
  signedTxHex: string | null; // the signed transaction in the hexadecimal encoding (null if the node does not provide the transaction)
  status: TransactionStatus; // the transaction status
  blockNumber?: number; // number of the block that includes the transaction, provided for included C-chain transactions
  blockTimestamp?: number; // timestamp of the block that includes the transaction in seconds from unix, provided for included C-chain transactions
};

/**
 * Transaction statuses
 */
export enum TransactionStatus {
  PENDING = "pending", // submitted but not yet accepted
  SUCCESS = "success", // accepted and executed successfully
  FAILED = "failed", // accepted but reverted (C-chain), or aborted or dropped (P-chain)
}
