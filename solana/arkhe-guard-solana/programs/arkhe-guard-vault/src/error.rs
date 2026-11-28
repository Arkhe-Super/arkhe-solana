use solana_program::program_error::ProgramError;

/// Fail-closed error codes for `arkhe-guard-vault`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ArkheGuardError {
    InvalidInstruction = 0xA000,
    InvalidPda = 0xA001,
    AlreadyInitialized = 0xA002,
    UninitializedAccount = 0xA003,
    InvalidAccountOwner = 0xA004,
    InvalidDiscriminator = 0xA005,
    MissingRequiredSignature = 0xA006,
    OnlyOwner = 0xA007,
    UnsupportedMandateProfile = 0xA008,
    MandateWrongVault = 0xA009,
    CallerNotMandatedAgent = 0xA00A,
    InvalidEd25519Instruction = 0xA00B,
    MandateSignatureMismatch = 0xA00C,
    MandateRevoked = 0xA00D,
    MandateNotActive = 0xA00E,
    MandateReceiverListInvalid = 0xA00F,
    ReceiverNotAllowed = 0xA010,
    AssetMismatch = 0xA011,
    AmountExceedsPerCall = 0xA012,
    BudgetOverflow = 0xA013,
    BudgetExhausted = 0xA014,
    InsufficientVaultBalance = 0xA015,
    InvalidPolicyId = 0xA016,
    InvalidTokenProgram = 0xA017,
    UnsupportedCheckpointProfile = 0xA018,
    UnsupportedMmrProfile = 0xA019,
    InvalidLogId = 0xA01A,
    InvalidRootHex = 0xA01B,
    InvalidTimestamp = 0xA01C,
    EmptyLog = 0xA01D,
    CheckpointDoesNotAdvanceCount = 0xA01E,
    CheckpointDoesNotAdvanceTime = 0xA01F,
    CheckpointSignatureMismatch = 0xA020,
    InvalidSysvarInstructions = 0xA021,
    ReceiverAccountMismatch = 0xA022,
}

impl From<ArkheGuardError> for ProgramError {
    fn from(e: ArkheGuardError) -> Self {
        ProgramError::Custom(e as u32)
    }
}
