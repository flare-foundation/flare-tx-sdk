// The property `txRequestId` identifies the signature request across all callbacks: it is the digest of
// the unsigned transaction prepared by the SDK (the hash that is signed), i.e., keccak256 of `unsignedTxHex`
// of `BeforeTxSignature` for C-chain transactions and sha256 of it for P-chain transactions and C-chain
// export and import transactions.

export type BeforeTxSignature = {
  txType: string;
  txRequestId: string;
  unsignedTxHex: string; // the unsigned transaction prepared by the SDK
  verificationQRCode: string | null; // data URL encoded image of a QR code that can be used for transaction verification (null if the transaction could not be encoded)
};
export type BeforeTxSignatureCallback = ((data: BeforeTxSignature) => Promise<boolean>) | null;

export type BeforeTxSubmission = {
  txType: string;
  txRequestId: string;
  unsignedTxHex: string; // the unsigned part of the signed transaction (equal to the prepared one)
  signedTxHex: string;
  txId: string;
};
export type BeforeTxSubmissionCallback = ((data: BeforeTxSubmission) => Promise<boolean>) | null;

export type AfterTxSubmission = {
  txType: string;
  txRequestId: string;
  unsignedTxHex: string; // the unsigned part of the submitted transaction
  signedTxHex: string; // the submitted transaction
  txId: string;
  txChangedFromRequest: boolean; // true if `unsignedTxHex` differs from the requested one, i.e., `unsignedTxHex` of `BeforeTxSignature` (e.g., if a wallet changed the nonce or the fees before signing)
};
export type AfterTxSubmissionCallback = ((data: AfterTxSubmission) => Promise<boolean>) | null;

export type AfterTxConfirmation = {
  txType: string;
  txRequestId: string;
  unsignedTxHex: string; // the unsigned part of the submitted transaction
  signedTxHex: string; // the submitted transaction
  txId: string;
  txChangedFromRequest: boolean; // true if `unsignedTxHex` differs from the requested one, i.e., `unsignedTxHex` of `BeforeTxSignature`
  txStatus: boolean;
};
export type AfterTxConfirmationCallback = ((data: AfterTxConfirmation) => Promise<void>) | null;
