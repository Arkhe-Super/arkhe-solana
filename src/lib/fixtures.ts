export interface DevnetEvidenceItem {
  id: string;
  label: string;
  layer: "Entrega 1 (Guard Vault)" | "Entrega 2 (x402 Verify)" | "Entrega 3 (Anchor PDA)";
  signature: string;
  summary: string;
  outcome: "CONFIRMED" | "REJECTED_ON_CHAIN";
}

export const VERIFIED_DEVNET_EVIDENCE: DevnetEvidenceItem[] = [
  {
    id: "deploy",
    label: "Deploy arkhe-guard-vault SBF",
    layer: "Entrega 1 (Guard Vault)",
    signature:
      "5Ueo2Z7rAThMEZMzsKndKdg2XGDFfnbBAP24e2EBAxfmfeVGPdPbhDGRafaQH6htfe5JAEHtYGgQrSbPo8knyzSh",
    summary:
      "BPFLoaderUpgradeable deploy of 189 KB SBF binary to Program ID 7QC5jYYPHqr19sdiCaMqfTmGBzstJfP8Jp4HJpvYTtwB",
    outcome: "CONFIRMED",
  },
  {
    id: "init-vault",
    label: "InitVault PDA",
    layer: "Entrega 1 (Guard Vault)",
    signature:
      "25UDpd5o8pb4eBZt62z4ZvGcWdVnVnaTDMKwDTU4TYykaHKyBjMW6cZDf8LhWNXXYXRUZc21ExLZvWjuGHG5PxDC",
    summary:
      "Initialized VaultConfig (AKGVLT01) at PDA 2FMdbjfhSdpsUTVurjiTaGz4JfdRpPWC5RuMD2D72egX",
    outcome: "CONFIRMED",
  },
  {
    id: "execute-sol",
    label: "ExecuteSol via Ed25519 Mandate",
    layer: "Entrega 1 (Guard Vault)",
    signature:
      "3Wh5vqiVs1CaknEHSK4KA5rJzJi15U7zRMnojtJ7r7HW4TkGsN5sya8d65GihUqa2LSPHJNr6M6RKHJwjFutWZpq",
    summary:
      "Transferred 0.005 SOL from vault_sol PDA under owner-signed Ed25519 mandate (Sysvar::Instructions precompile check)",
    outcome: "CONFIRMED",
  },
  {
    id: "anchor-checkpoint",
    label: "AnchorCheckpoint MMR PDA",
    layer: "Entrega 3 (Anchor PDA)",
    signature:
      "4X6WxM5qwqC1wJT9HC7v1jLxmvvanE7zMLmkkiBaijmVwqiMWSZiYAem8Ra5Z6PEJvz3ymBpZ2zv1PXW4bsLxffJ",
    summary:
      "Anchored arkhe-mmr-checkpoint@1 root 8fc1af9a…18bb56f on-chain in CheckpointState PDA (AKGCKP01)",
    outcome: "CONFIRMED",
  },
  {
    id: "x402-action",
    label: "x402 Paid Verification (agent-action)",
    layer: "Entrega 2 (x402 Verify)",
    signature:
      "2mxpAKQT63oXcHCyMc74Pgtcd4z3XF1zoHckYmQpJBoAEke11WrA4CAdUx5bKm4bd6vgVre1jwNASNEtcBHRPVzy",
    summary:
      "0.005 SOL paid via Vault -> x402 Gateway -> arkhe-provenance-mcp (overall: PASS, llm_output: PASS)",
    outcome: "CONFIRMED",
  },
  {
    id: "x402-anchor",
    label: "x402 Paid Verification (solana:checkpoint-pda/v1)",
    layer: "Entrega 3 (Anchor PDA)",
    signature:
      "yj7dLsEiZHiGfBL3jcF9KtWGiooAbR7mVDVcni9XJXLRTa3DwYak2CQdYvBXeC4d8qQRJHKkPzasRARzdvsGxUV",
    summary:
      "Paid anchor receipt verified against live Devnet CheckpointState PDA (anchor: PASS, binding: PASS, overall: PASS)",
    outcome: "CONFIRMED",
  },
  {
    id: "revoke-mandate",
    label: "RevokeMandate Kill Switch",
    layer: "Entrega 1 (Guard Vault)",
    signature:
      "jHHb8zWQERYG1guRnkFAnt36N5c4bmnq5udnJq1pbDMuwWgAoR6zy94882nfeG9ur3on7ywf21dHzBKNZ74XBx7",
    summary:
      "Owner revoked mandate on-chain; subsequent ExecuteSol call refused with custom error 0xa00d (MandateRevoked)",
    outcome: "CONFIRMED",
  },
];

// Real Gate 0 cryptographic fixtures from `packaging/core/fixtures/gate0/`
export const GATE0_TRUST = {
  schema: "arkhe-trust/v1",
  purpose: "gate0-lab",
  keys: {
    anchor: "ed4928c628d1c2c6eae90338905995612959273a5c63f93636c14614ac8737d1",
    flow: "8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c",
    invariant: "ca93ac1705187071d67b83c7ff0efe8108e8ec4530575d7726879333dbdabe7c",
    storage: "8139770ea87d175f56a35466c34c7ecccb8d8a91b4ee37a25df60f5b8fc9b394",
  },
};

export const GATE0_ADMISSION_RECEIPT = {
  schema: "arkhe-receipt/v1",
  id: "a29d516e73a9d40d8fe35540bfd181eaf4101ecafe90fd1b35cf2a324ca74691",
  body: {
    issuer: "flow",
    kind: "admission",
    operation: "record",
    policy_sha256:
      "4b56a24ba1471939c97bff97d4e036a15ac73c56d0bda7d5b608f3eb2e97aee2",
    subject_sha256:
      "f503f19340ddda94272e202aa204fff3898a605c6633b32916ae17adddda3c09",
    tenant: "gate0",
  },
  signer: "8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c",
  signature:
    "e0121438b3c923a632b4fa12fffd4165f83e58c83bf8e8627244814111aee6f223134abdbced7f8ea0bcf3534dad7efb9bb2684682c02169349d633d634db903",
};

export const GATE0_ACTION_RECEIPT = {
  schema: "arkhe-receipt/v1",
  id: "1fe5ac28deb3dce24e59cfb80271bb4de58784209967719449e4f922d6b0b49e",
  body: {
    agent_id: "claude.computer-use",
    axiom: "llm_output_unverified",
    issuer: "flow",
    kind: "agent-action",
    model_sha256:
      "b00fef0d9e0a11d7c89116055c067fe58cacc87895c78087c9f5238068865161",
    output_sha256:
      "dadc8350a15f7c676fc0bdd78cd437bafebdcadb52182cfc2f44acaeedf79300",
    plan_sha256:
      "3194b22b4b83ad34769d4b5cc0361ad46f514929f7fc8251383541ca17340c36",
  },
  signer: "8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c",
  signature:
    "be5ed1c4bb9c0a1618609137c0c96b60c92b4388ad1e6b5865c9ef2e359ef16404e40369e3d8d9bfa7ca2d4cdc7efca0870985dc619cc6df0f2c70a59e94ad0c",
};

export const GATE0_INVARIANT_RECEIPT = {
  schema: "arkhe-receipt/v1",
  id: "c4bc6e92b5ac150d62d65a33a656546d14a5f1f69a981535f740565b9ded4d07",
  body: {
    action_id:
      "1fe5ac28deb3dce24e59cfb80271bb4de58784209967719449e4f922d6b0b49e",
    held: true,
    invariant_id: "invariant.valor-present",
    invariant_version: "1.0.0",
    issuer: "invariant",
    kind: "invariant",
    output_sha256:
      "dadc8350a15f7c676fc0bdd78cd437bafebdcadb52182cfc2f44acaeedf79300",
  },
  signer: "ca93ac1705187071d67b83c7ff0efe8108e8ec4530575d7726879333dbdabe7c",
  signature:
    "88921a1cee1ac49b9cfe8a493e6e3b916fba328035794fa36bdbc498e741017d75034ced11ddaca2305db6f05861e6d56687f31a28b21bc5c00d14ba437fbe0f",
};

export const GATE0_ANCHOR_PENDING_RECEIPT = {
  schema: "arkhe-receipt/v1",
  id: "54fd3f114a978592aae58373d0e61dbf719164ff19408a56ed84eae8296afc83",
  body: {
    commit_id:
      "120c77b572d9ff2bbdf655b9ef6068811e31a5d72ebf21cacc8c2ba29403cd37",
    issuer: "anchor",
    kind: "anchor",
    observed: "pending",
    reference: "",
    transport: "none",
  },
  signer: "ed4928c628d1c2c6eae90338905995612959273a5c63f93636c14614ac8737d1",
  signature:
    "f80c17efe0feecce6aec0247012414604f3585c8820f803e90bdf6dd1e6f7b3115effdb725ae6061bf93c56c7e9f052a90302d1ac7a8c8c969c7d1f9028ced0b",
};

export const RECEIPT_PRESETS = {
  admissionPass: {
    label: "Admission Receipt (PASS)",
    description: "Bound to exact subject & policy digests under Gate 0 trust roster.",
    payload: {
      receipt: GATE0_ADMISSION_RECEIPT,
      trust: GATE0_TRUST,
      expect_purpose: "gate0-lab",
      subject_sha256:
        "f503f19340ddda94272e202aa204fff3898a605c6633b32916ae17adddda3c09",
      policy_sha256:
        "4b56a24ba1471939c97bff97d4e036a15ac73c56d0bda7d5b608f3eb2e97aee2",
    },
  },
  agentActionInconclusive: {
    label: "Agent Action without Invariant (INCONCLUSIVE — I6)",
    description:
      "Signed by flow, all digests match, yet llm_output_unverified stands because no independent invariant discharged it.",
    payload: {
      receipt: GATE0_ACTION_RECEIPT,
      trust: GATE0_TRUST,
      expect_purpose: "gate0-lab",
      plan_sha256:
        "3194b22b4b83ad34769d4b5cc0361ad46f514929f7fc8251383541ca17340c36",
      output_sha256:
        "dadc8350a15f7c676fc0bdd78cd437bafebdcadb52182cfc2f44acaeedf79300",
      model_sha256:
        "b00fef0d9e0a11d7c89116055c067fe58cacc87895c78087c9f5238068865161",
      artifact_sha256:
        "dadc8350a15f7c676fc0bdd78cd437bafebdcadb52182cfc2f44acaeedf79300",
    },
  },
  agentActionDischarged: {
    label: "Agent Action + Invariant Discharge (PASS — I7)",
    description:
      "Separate `invariant` signer role discharges `llm_output_unverified` for `invariant.valor-present`.",
    payload: {
      receipt: GATE0_ACTION_RECEIPT,
      trust: GATE0_TRUST,
      expect_purpose: "gate0-lab",
      plan_sha256:
        "3194b22b4b83ad34769d4b5cc0361ad46f514929f7fc8251383541ca17340c36",
      output_sha256:
        "dadc8350a15f7c676fc0bdd78cd437bafebdcadb52182cfc2f44acaeedf79300",
      model_sha256:
        "b00fef0d9e0a11d7c89116055c067fe58cacc87895c78087c9f5238068865161",
      artifact_sha256:
        "dadc8350a15f7c676fc0bdd78cd437bafebdcadb52182cfc2f44acaeedf79300",
      invariant: GATE0_INVARIANT_RECEIPT,
      expect_invariant: "invariant.valor-present",
      expect_invariant_version: "1.0.0",
    },
  },
  anchorPending: {
    label: "Anchor Pending (INCONCLUSIVE — I8)",
    description:
      "Pending anchor without an auditor-configured checkpoint and inclusion proof never reports PASS.",
    payload: {
      receipt: GATE0_ANCHOR_PENDING_RECEIPT,
      trust: GATE0_TRUST,
      expect_purpose: "gate0-lab",
      commit_id:
        "120c77b572d9ff2bbdf655b9ef6068811e31a5d72ebf21cacc8c2ba29403cd37",
    },
  },
};
