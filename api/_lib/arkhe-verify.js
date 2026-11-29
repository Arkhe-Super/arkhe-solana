import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as ed25519Verify,
} from "node:crypto";

export const RECEIPT_SCHEMA = "arkhe-receipt/v1";
export const TRUST_SCHEMA = "arkhe-trust/v1";
export const VERDICT_SCHEMA = "arkhe-verdict/v1";
export const ANCHOR_CHECKPOINT_SCHEMA = "arkhe-anchor-checkpoint/v1";
export const ANCHOR_INCLUSION_SCHEMA = "arkhe-anchor-inclusion/v1";
export const DOMAIN = Buffer.from("ARKHE-RECEIPT-V1\n", "utf8");
export const ANCHOR_CHECKPOINT_DOMAIN = Buffer.from(
  "ARKHE-ANCHOR-CHECKPOINT-V1\n",
  "utf8",
);
export const ANCHOR_ENTRY_DOMAIN = Buffer.from(
  "arkhe-anchor-entry/v1\n",
  "utf8",
);
export const SOLANA_CHECKPOINT_PDA_TRANSPORT = "solana:checkpoint-pda/v1";
export const SOLANA_CHECKPOINT_PROFILE = "arkhe-mmr-checkpoint@1";
export const SOLANA_CHECKPOINT_DOMAIN = Buffer.from(
  "AKG:MMR:CHECKPOINT:v1\0",
  "utf8",
);
export const SOLANA_MMR_PROFILE_DIGEST_HEX =
  "bcd07a275061ef385fccdd184030c2358fdd0937477cb0ef30cf8148342f2450";
export const MERKLE_PROFILE = "arkhe-storage-merkle/v1";
export const LLM_OUTPUT_UNVERIFIED = "llm_output_unverified";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function sha256Hex(input) {
  return createHash("sha256").update(input).digest("hex");
}

export function isHex64(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

export function isHex128(value) {
  return typeof value === "string" && /^[0-9a-f]{128}$/.test(value);
}

export function canonicalJson(value) {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(",")}}`;
  }
  throw new Error(`unsupported JSON value type: ${typeof value}`);
}

function signedPreimage(body) {
  return Buffer.concat([DOMAIN, Buffer.from(canonicalJson(body), "utf8")]);
}

export function computeReceiptId(body) {
  return sha256Hex(signedPreimage(body));
}

function verifyEd25519Hex(pubHex, preimage, sigHex) {
  if (!isHex64(pubHex)) return { ok: false, error: "public key must be 64 lowercase hex" };
  if (!isHex128(sigHex)) return { ok: false, error: "signature must be 128 lowercase hex" };
  try {
    const pubDer = Buffer.concat([
      ED25519_SPKI_PREFIX,
      Buffer.from(pubHex, "hex"),
    ]);
    const keyObj = createPublicKey({ key: pubDer, format: "der", type: "spki" });
    const ok = ed25519Verify(null, preimage, keyObj, Buffer.from(sigHex, "hex"));
    return ok
      ? { ok: true }
      : { ok: false, error: "signature does not verify under the signer key" };
  } catch (err) {
    return { ok: false, error: err?.message || "ed25519 verification error" };
  }
}

function requireExactKeys(obj, expectedKeys) {
  const actual = Object.keys(obj).sort();
  const expected = [...expectedKeys].sort();
  if (actual.length !== expected.length) {
    throw new Error(
      `closed field set mismatch (expected [${expected.join(", ")}])`,
    );
  }
  for (let i = 0; i < expected.length; i++) {
    if (actual[i] !== expected[i]) {
      throw new Error(`unexpected or missing field: ${actual[i]} vs ${expected[i]}`);
    }
  }
}

function requireStr(obj, key, minLen = 1, maxLen = 128) {
  const val = obj[key];
  if (typeof val !== "string" || val.length < minLen || val.length > maxLen) {
    throw new Error(`${key} must be a string of length ${minLen}..${maxLen}`);
  }
  return val;
}

function requireHex(obj, key) {
  const val = obj[key];
  if (!isHex64(val)) {
    throw new Error(`${key} must be 64 lowercase hex characters`);
  }
  return val;
}

function validateBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("body must be an object");
  }
  const kind = requireStr(body, "kind", 1, 64);
  const issuer = requireStr(body, "issuer", 1, 64);

  switch (kind) {
    case "admission":
      requireExactKeys(body, [
        "issuer",
        "kind",
        "operation",
        "policy_sha256",
        "subject_sha256",
        "tenant",
      ]);
      if (issuer !== "flow") throw new Error("admission issuer must be flow");
      requireStr(body, "tenant", 1, 128);
      requireStr(body, "operation", 1, 128);
      requireHex(body, "subject_sha256");
      requireHex(body, "policy_sha256");
      return;

    case "commit":
      requireExactKeys(body, [
        "admission_id",
        "issuer",
        "kind",
        "leaf_index",
        "previous_root",
        "root",
      ]);
      if (issuer !== "storage") throw new Error("commit issuer must be storage");
      requireHex(body, "admission_id");
      requireHex(body, "previous_root");
      requireHex(body, "root");
      if (
        !Number.isInteger(body.leaf_index) ||
        body.leaf_index < 0 ||
        body.leaf_index > 1_000_000
      ) {
        throw new Error("leaf_index is out of range");
      }
      return;

    case "anchor":
      requireExactKeys(body, [
        "commit_id",
        "issuer",
        "kind",
        "observed",
        "reference",
        "transport",
      ]);
      if (issuer !== "anchor") throw new Error("anchor issuer must be anchor");
      requireHex(body, "commit_id");
      requireStr(body, "transport", 1, 64);
      requireStr(body, "reference", 0, 256);
      if (body.observed !== "pending" && body.observed !== "confirmed") {
        throw new Error("observed must be pending or confirmed");
      }
      return;

    case "artifact":
      requireExactKeys(body, [
        "artifact_sha256",
        "data_sha256",
        "issuer",
        "kind",
        "leaf_index",
        "merkle_profile",
        "merkle_proof",
        "merkle_root",
        "model_sha256",
        "pipeline_sha256",
      ]);
      if (issuer !== "storage") throw new Error("artifact issuer must be storage");
      for (const k of [
        "artifact_sha256",
        "data_sha256",
        "merkle_root",
        "model_sha256",
        "pipeline_sha256",
      ]) {
        requireHex(body, k);
      }
      if (body.merkle_profile !== MERKLE_PROFILE) {
        throw new Error("merkle_profile is not arkhe-storage-merkle/v1");
      }
      if (
        !Number.isInteger(body.leaf_index) ||
        body.leaf_index < 0 ||
        body.leaf_index > 1_000_000
      ) {
        throw new Error("leaf_index is out of range");
      }
      if (!Array.isArray(body.merkle_proof) || body.merkle_proof.length > 64) {
        throw new Error("merkle_proof must be an array");
      }
      return;

    case "agent-action":
      requireExactKeys(body, [
        "agent_id",
        "axiom",
        "issuer",
        "kind",
        "model_sha256",
        "output_sha256",
        "plan_sha256",
      ]);
      if (issuer !== "flow") throw new Error("agent-action issuer must be flow");
      if (body.axiom !== LLM_OUTPUT_UNVERIFIED) {
        throw new Error("agent-action must carry axiom llm_output_unverified");
      }
      requireStr(body, "agent_id", 1, 128);
      requireHex(body, "plan_sha256");
      requireHex(body, "output_sha256");
      requireHex(body, "model_sha256");
      return;

    case "invariant":
      requireExactKeys(body, [
        "action_id",
        "held",
        "invariant_id",
        "invariant_version",
        "issuer",
        "kind",
        "output_sha256",
      ]);
      if (issuer !== "invariant") {
        throw new Error("invariant issuer must be invariant");
      }
      if (typeof body.held !== "boolean") {
        throw new Error("held must be a boolean");
      }
      requireHex(body, "action_id");
      requireHex(body, "output_sha256");
      requireStr(body, "invariant_id", 1, 128);
      requireStr(body, "invariant_version", 1, 128);
      return;

    default:
      throw new Error(`unknown receipt kind: ${kind}`);
  }
}

function labeledSha(label, left, right = "") {
  const h = createHash("sha256");
  h.update(label);
  h.update("\n");
  h.update(left);
  if (right.length > 0 || label === "node") {
    h.update("\n");
    h.update(right);
  }
  return h.digest("hex");
}

function artifactStatement(artifact, model, data, pipeline) {
  return sha256Hex(
    `arkhe-storage-leaf/v1\n${artifact}\n${model}\n${data}\n${pipeline}`,
  );
}

function foldMerkle(statement, index, proof) {
  let acc = labeledSha("leaf", statement, "");
  let cursor = BigInt(index);
  for (const step of proof) {
    if (typeof step !== "string") throw new Error("merkle proof step malformed");
    const colon = step.indexOf(":");
    if (colon !== 1) throw new Error("merkle proof step malformed");
    const side = step[0];
    const sibling = step.slice(2);
    if ((side !== "L" && side !== "R") || !isHex64(sibling)) {
      throw new Error("merkle proof step malformed");
    }
    const siblingIsLeft = (cursor & 1n) === 1n;
    if ((side === "L") !== siblingIsLeft) {
      throw new Error("merkle proof side does not match the index");
    }
    acc =
      side === "L"
        ? labeledSha("node", sibling, acc)
        : labeledSha("node", acc, sibling);
    cursor >>= 1n;
  }
  return acc;
}

function commitRoot(previousRoot, admissionId) {
  return sha256Hex(`${previousRoot}\n${admissionId}`);
}

export function anchorEntryBytes(commitId, reference) {
  return Buffer.concat([
    ANCHOR_ENTRY_DOMAIN,
    Buffer.from(`${commitId}\n${reference}`, "utf8"),
  ]);
}

function rfc6962LeafHash(data) {
  return createHash("sha256")
    .update(Buffer.from([0x00]))
    .update(data)
    .digest();
}

function rfc6962NodeHash(left, right) {
  return createHash("sha256")
    .update(Buffer.from([0x01]))
    .update(left)
    .update(right)
    .digest();
}

export function rfc6962VerifyInclusion(
  leafData,
  leafIndex,
  treeSize,
  hashes,
  expectedRootHex,
) {
  if (!Number.isInteger(treeSize) || treeSize <= 0) {
    throw new Error("inclusion tree_size must be positive");
  }
  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= treeSize) {
    throw new Error("inclusion leaf_index out of range for tree_size");
  }
  if (!isHex64(expectedRootHex)) {
    throw new Error("expected checkpoint root_sha256 is malformed");
  }
  if (!Array.isArray(hashes)) {
    throw new Error("inclusion proof hashes must be an array");
  }
  let fnIdx = BigInt(leafIndex);
  let snIdx = BigInt(treeSize - 1);
  let r = rfc6962LeafHash(leafData);
  for (const hHex of hashes) {
    if (!isHex64(hHex)) throw new Error("inclusion proof hash is malformed");
    const hBytes = Buffer.from(hHex, "hex");
    if (snIdx === 0n) throw new Error("inclusion proof has extraneous hashes");
    if ((fnIdx & 1n) === 1n || fnIdx === snIdx) {
      r = rfc6962NodeHash(hBytes, r);
      while (fnIdx !== 0n && (fnIdx & 1n) === 0n) {
        fnIdx >>= 1n;
        snIdx >>= 1n;
      }
    } else {
      r = rfc6962NodeHash(r, hBytes);
    }
    fnIdx >>= 1n;
    snIdx >>= 1n;
  }
  if (snIdx !== 0n) throw new Error("inclusion proof is truncated");
  if (r.toString("hex") !== expectedRootHex) {
    throw new Error("inclusion proof root does not match configured checkpoint");
  }
}

export function solanaPdaCheckpointPreimage(sc) {
  const body = {
    issued_at: sc.issued_at,
    leaf_count: sc.leaf_count,
    log_id: sc.log_id,
    mmr_profile_digest: sc.mmr_profile_digest,
    profile: sc.profile,
    root_hex: sc.root_hex,
  };
  return Buffer.concat([
    SOLANA_CHECKPOINT_DOMAIN,
    Buffer.from(canonicalJson(body), "utf8"),
  ]);
}

function anchorCheckpointPreimage(cp) {
  const body = {
    origin: cp.origin,
    root_sha256: cp.root_sha256,
    schema: cp.schema,
    transport: cp.transport,
    tree_size: cp.tree_size,
  };
  return Buffer.concat([
    ANCHOR_CHECKPOINT_DOMAIN,
    Buffer.from(canonicalJson(body), "utf8"),
  ]);
}

function isValidLogId(s) {
  return (
    typeof s === "string" &&
    s.length >= 1 &&
    s.length <= 64 &&
    /^[A-Za-z0-9._:@/-]+$/.test(s)
  );
}

function isValidUtcTimestamp(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s);
}

function verifyAnchorCheckpoint(cp, transport) {
  if (!cp || typeof cp !== "object") {
    return "anchor checkpoint must be an object";
  }
  if (cp.schema !== ANCHOR_CHECKPOINT_SCHEMA) {
    return "anchor checkpoint schema is not arkhe-anchor-checkpoint/v1";
  }
  if (cp.transport !== transport) {
    return "anchor checkpoint transport does not match receipt transport";
  }
  if (typeof cp.origin !== "string" || cp.origin.length === 0 || cp.origin.length > 256) {
    return "anchor checkpoint origin is out of range";
  }
  if (!Number.isInteger(cp.tree_size) || cp.tree_size <= 0 || !isHex64(cp.root_sha256)) {
    return "anchor checkpoint tree_size or root_sha256 is invalid";
  }
  if (cp.transport === SOLANA_CHECKPOINT_PDA_TRANSPORT) {
    const sc = cp.solana_checkpoint;
    if (!sc || typeof sc !== "object") {
      return "solana:checkpoint-pda/v1 requires solana_checkpoint payload";
    }
    if (sc.profile !== SOLANA_CHECKPOINT_PROFILE) {
      return "solana checkpoint profile is not arkhe-mmr-checkpoint@1";
    }
    if (sc.mmr_profile_digest !== SOLANA_MMR_PROFILE_DIGEST_HEX) {
      return "solana checkpoint mmr_profile_digest does not match frozen profile";
    }
    if (!isValidLogId(sc.log_id)) {
      return "solana checkpoint log_id is invalid";
    }
    if (!isHex64(sc.root_hex) || sc.root_hex !== cp.root_sha256) {
      return "solana checkpoint root_hex does not match root_sha256";
    }
    if (!Number.isInteger(sc.leaf_count) || sc.leaf_count <= 0 || sc.leaf_count !== cp.tree_size) {
      return "solana checkpoint leaf_count does not match tree_size";
    }
    if (!isValidUtcTimestamp(sc.issued_at)) {
      return "solana checkpoint issued_at is not YYYY-MM-DDTHH:MM:SSZ";
    }
    if (!cp.origin.startsWith("solana:") || !cp.origin.endsWith(`:${sc.log_id}`)) {
      return "solana checkpoint origin must start with solana: and bind log_id";
    }
    if (!cp.log_public_key_hex || !cp.checkpoint_signature) {
      return "solana:checkpoint-pda/v1 requires log_public_key_hex and checkpoint_signature";
    }
    const sigCheck = verifyEd25519Hex(
      cp.log_public_key_hex,
      solanaPdaCheckpointPreimage(sc),
      cp.checkpoint_signature,
    );
    if (!sigCheck.ok) return `solana checkpoint Ed25519 signature invalid: ${sigCheck.error}`;
    return null;
  }
  if (cp.solana_checkpoint != null) {
    return "solana_checkpoint is only valid with transport solana:checkpoint-pda/v1";
  }
  if (cp.log_public_key_hex && cp.checkpoint_signature) {
    const sigCheck = verifyEd25519Hex(
      cp.log_public_key_hex,
      anchorCheckpointPreimage(cp),
      cp.checkpoint_signature,
    );
    if (!sigCheck.ok) return `checkpoint signature invalid: ${sigCheck.error}`;
  } else if (cp.log_public_key_hex || cp.checkpoint_signature) {
    return "anchor checkpoint must specify both log_public_key_hex and checkpoint_signature or neither";
  }
  return null;
}

function baseComponents() {
  return {
    anchor: "NOT_APPLICABLE",
    artifact: "NOT_APPLICABLE",
    binding: "NOT_APPLICABLE",
    data: "NOT_APPLICABLE",
    held: "NOT_APPLICABLE",
    llm_output: "NOT_APPLICABLE",
    merkle: "NOT_APPLICABLE",
    model: "NOT_APPLICABLE",
    output: "NOT_APPLICABLE",
    pipeline: "NOT_APPLICABLE",
    plan: "NOT_APPLICABLE",
    policy: "NOT_APPLICABLE",
    produced: "NOT_APPLICABLE",
    purpose: "NOT_APPLICABLE",
    recompute: "NOT_APPLICABLE",
    schema: "NOT_APPLICABLE",
    signature: "NOT_APPLICABLE",
    signer: "NOT_APPLICABLE",
    subject: "NOT_APPLICABLE",
  };
}

function finishVerdict(receipt, kind, components, notes) {
  const values = Object.values(components);
  let overall = "PASS";
  if (values.includes("FAIL")) overall = "FAIL";
  else if (values.includes("INCONCLUSIVE") || values.includes("NOT_PERFORMED")) {
    overall = "INCONCLUSIVE";
  }
  const out = {
    schema: VERDICT_SCHEMA,
    receipt_id: typeof receipt?.id === "string" ? receipt.id : "",
    kind,
    overall,
    components,
    persistence: "NOT_PERFORMED",
  };
  if (notes.length > 0) out.notes = notes;
  return out;
}

function checkSigner(receipt, trust) {
  if (!trust || trust.schema !== TRUST_SCHEMA || !trust.keys) {
    return "trust schema is not arkhe-trust/v1";
  }
  const issuer = receipt.body?.issuer;
  const expected = trust.keys[issuer];
  if (!expected) return `trust has no key for ${issuer}`;
  if (expected !== receipt.signer || !isHex64(expected)) {
    return "signer is not the trusted key for this issuer";
  }
  return null;
}

function bindHash(name, stated, supplied, components, notes, missingNote) {
  if (supplied != null && supplied !== "") {
    if (stated === supplied && isHex64(supplied)) {
      components[name] = "PASS";
    } else {
      components[name] = "FAIL";
      notes.push(`${name} digest does not match the receipt`);
    }
  } else {
    components[name] = "NOT_PERFORMED";
    notes.push(missingNote);
  }
}

function dischargeAxiom(input, actionOutput, outputBinding) {
  const verdict = input.invariant;
  if (!verdict) {
    return {
      status: "INCONCLUSIVE",
      note: `receipt carries ${LLM_OUTPUT_UNVERIFIED} and no invariant verdict was supplied, so the output is signed, not verified`,
    };
  }
  if (!input.expect_invariant) {
    return {
      status: "INCONCLUSIVE",
      note: "a verdict was supplied but the caller did not name the invariant this action must satisfy",
    };
  }
  if (outputBinding === "FAIL") {
    return {
      status: "FAIL",
      note: "invariant verdict refused: the artifact in hand is not the output this action declares",
    };
  }
  if (outputBinding !== "PASS") {
    return {
      status: "INCONCLUSIVE",
      note: "the output was not supplied, so a verdict about its digest cannot be confirmed against anything you hold",
    };
  }
  if (verdict.schema !== RECEIPT_SCHEMA) {
    return { status: "FAIL", note: "invariant verdict refused: schema is not arkhe-receipt/v1" };
  }
  try {
    validateBody(verdict.body);
  } catch (err) {
    return { status: "FAIL", note: `invariant verdict refused: ${err.message}` };
  }
  if (verdict.body.kind !== "invariant") {
    return { status: "FAIL", note: "invariant verdict refused: receipt is not kind invariant" };
  }
  if (computeReceiptId(verdict.body) !== verdict.id) {
    return { status: "FAIL", note: "invariant verdict refused: id does not match body hash" };
  }
  const sig = verifyEd25519Hex(
    verdict.signer,
    signedPreimage(verdict.body),
    verdict.signature,
  );
  if (!sig.ok) {
    return { status: "FAIL", note: `invariant verdict refused: ${sig.error}` };
  }
  const signerErr = checkSigner(verdict, input.trust);
  if (signerErr) {
    return { status: "FAIL", note: `invariant verdict refused: ${signerErr}` };
  }
  if (verdict.body.action_id !== input.receipt.id) {
    return { status: "FAIL", note: "invariant verdict refused: verdict is about another agent action" };
  }
  if (verdict.body.output_sha256 !== actionOutput) {
    return { status: "FAIL", note: "invariant verdict refused: verdict checked another output" };
  }
  if (verdict.body.held !== true) {
    return { status: "FAIL", note: "invariant verdict refused: invariant did not hold" };
  }
  if (verdict.body.invariant_id !== input.expect_invariant) {
    return {
      status: "FAIL",
      note: `invariant verdict refused: verdict is from ${verdict.body.invariant_id} and caller requires ${input.expect_invariant}`,
    };
  }
  if (
    input.expect_invariant_version &&
    verdict.body.invariant_version !== input.expect_invariant_version
  ) {
    return {
      status: "FAIL",
      note: `invariant verdict refused: version ${verdict.body.invariant_version} != ${input.expect_invariant_version}`,
    };
  }
  return {
    status: "PASS",
    note: `${LLM_OUTPUT_UNVERIFIED} discharged by a signed verdict from invariant ${verdict.body.invariant_id}`,
  };
}

/**
 * Pure cryptographic verifier matching `packaging/core/crates/arkhe-flow/src/lib.rs` (I1-I9).
 * Never receives secrets or performs external side effects.
 */
export function verifyArkheReceipt(input) {
  const components = baseComponents();
  const notes = [];
  const receipt = input?.receipt;
  const trust = input?.trust;
  const kind = typeof receipt?.body?.kind === "string" ? receipt.body.kind : "";

  if (!receipt || receipt.schema !== RECEIPT_SCHEMA) {
    components.schema = "FAIL";
    notes.push("receipt schema is not arkhe-receipt/v1");
    return finishVerdict(receipt, kind, components, notes);
  }
  try {
    validateBody(receipt.body);
  } catch (err) {
    components.schema = "FAIL";
    notes.push(err.message);
    return finishVerdict(receipt, kind, components, notes);
  }
  if (computeReceiptId(receipt.body) !== receipt.id) {
    components.schema = "FAIL";
    notes.push("receipt id is not the hash of the signed body");
    return finishVerdict(receipt, kind, components, notes);
  }
  components.schema = "PASS";

  const sigCheck = verifyEd25519Hex(
    receipt.signer,
    signedPreimage(receipt.body),
    receipt.signature,
  );
  if (!sigCheck.ok) {
    components.signature = "FAIL";
    notes.push(sigCheck.error);
    return finishVerdict(receipt, kind, components, notes);
  }
  components.signature = "PASS";

  const signerErr = checkSigner(receipt, trust);
  if (signerErr) {
    components.signer = "FAIL";
    notes.push(signerErr);
    return finishVerdict(receipt, kind, components, notes);
  }
  components.signer = "PASS";

  if (input.expect_purpose) {
    if (
      input.expect_purpose === trust.purpose &&
      trust.schema === TRUST_SCHEMA
    ) {
      components.purpose = "PASS";
    } else {
      components.purpose = "FAIL";
      notes.push("trust purpose or schema does not match the expected value");
    }
  } else {
    components.purpose = "NOT_PERFORMED";
    notes.push("caller did not name the trust purpose");
  }

  const body = receipt.body;
  switch (kind) {
    case "admission":
      bindHash("subject", body.subject_sha256, input.subject_sha256, components, notes, "subject file was not supplied");
      bindHash("policy", body.policy_sha256, input.policy_sha256, components, notes, "policy file was not supplied");
      break;

    case "commit":
      if (body.root === commitRoot(body.previous_root, body.admission_id)) {
        components.recompute = "PASS";
      } else {
        components.recompute = "FAIL";
        notes.push("storage root does not match the recomputed preimage");
      }
      if (input.admission_id) {
        if (input.admission_id === body.admission_id) {
          components.binding = "PASS";
        } else {
          components.binding = "FAIL";
          notes.push("linked admission id does not match the commit");
        }
      } else {
        components.binding = "NOT_PERFORMED";
        notes.push("admission receipt was not supplied");
      }
      break;

    case "anchor":
      if (input.commit_id) {
        if (input.commit_id === body.commit_id) {
          components.binding = "PASS";
        } else {
          components.binding = "FAIL";
          notes.push("linked commit id does not match the anchor");
        }
      } else {
        components.binding = "NOT_PERFORMED";
        notes.push("commit receipt was not supplied");
      }
      if (body.transport === "none" && body.observed === "confirmed") {
        components.anchor = "FAIL";
        notes.push("transport none cannot be observed as confirmed");
      } else if (body.observed === "pending") {
        components.anchor = "INCONCLUSIVE";
        notes.push("pending anchor stays inconclusive until inclusion is proved against an independently configured checkpoint");
      } else if (body.observed === "confirmed") {
        const cp = input.anchor_checkpoint;
        const proof = input.anchor_inclusion;
        if (cp && proof) {
          const cpErr = verifyAnchorCheckpoint(cp, body.transport);
          if (cpErr) {
            components.anchor = "FAIL";
            notes.push(cpErr);
          } else if (proof.schema !== ANCHOR_INCLUSION_SCHEMA) {
            components.anchor = "FAIL";
            notes.push("anchor inclusion proof schema is not arkhe-anchor-inclusion/v1");
          } else if (proof.tree_size !== cp.tree_size) {
            components.anchor = "FAIL";
            notes.push("anchor inclusion proof tree_size does not match configured checkpoint");
          } else {
            try {
              const entry = anchorEntryBytes(body.commit_id, body.reference);
              rfc6962VerifyInclusion(
                entry,
                proof.leaf_index,
                proof.tree_size,
                proof.hashes,
                cp.root_sha256,
              );
              components.anchor = "PASS";
            } catch (err) {
              components.anchor = "FAIL";
              notes.push(err.message);
            }
          }
        } else {
          components.anchor = "INCONCLUSIVE";
          notes.push("observed confirmed without both an auditor-configured checkpoint and an inclusion proof stays inconclusive");
        }
      }
      break;

    case "artifact": {
      bindHash("artifact", body.artifact_sha256, input.artifact_sha256, components, notes, "artifact file was not supplied");
      bindHash("model", body.model_sha256, input.model_sha256, components, notes, "model manifest was not supplied");
      bindHash("data", body.data_sha256, input.data_sha256, components, notes, "data manifest was not supplied");
      bindHash("pipeline", body.pipeline_sha256, input.pipeline_sha256, components, notes, "pipeline manifest was not supplied");
      try {
        const stmt = artifactStatement(
          body.artifact_sha256,
          body.model_sha256,
          body.data_sha256,
          body.pipeline_sha256,
        );
        const folded = foldMerkle(stmt, body.leaf_index, body.merkle_proof);
        if (folded === body.merkle_root) {
          components.merkle = "PASS";
        } else {
          components.merkle = "FAIL";
          notes.push("merkle proof does not fold to the stated root");
        }
      } catch (err) {
        components.merkle = "FAIL";
        notes.push(err.message);
      }
      break;
    }

    case "agent-action": {
      bindHash("plan", body.plan_sha256, input.plan_sha256, components, notes, "plan was not supplied");
      bindHash("output", body.output_sha256, input.output_sha256, components, notes, "agent output was not supplied");
      bindHash("model", body.model_sha256, input.model_sha256, components, notes, "model manifest was not supplied");
      const d = dischargeAxiom(input, body.output_sha256, components.output);
      components.llm_output = d.status;
      notes.push(d.note);
      if (input.artifact_sha256) {
        if (input.artifact_sha256 === body.output_sha256 && isHex64(input.artifact_sha256)) {
          components.produced = "PASS";
        } else {
          components.produced = "FAIL";
          notes.push("committed artifact digest is not the output this agent action signed");
        }
      } else {
        components.produced = "NOT_PERFORMED";
        notes.push("no committed artifact digest was supplied to link this action to storage");
      }
      break;
    }

    case "invariant":
      bindHash("output", body.output_sha256, input.output_sha256, components, notes, "agent output was not supplied");
      if (input.action_id) {
        if (input.action_id === body.action_id) {
          components.binding = "PASS";
        } else {
          components.binding = "FAIL";
          notes.push("linked agent action id does not match this verdict");
        }
      } else {
        components.binding = "NOT_PERFORMED";
        notes.push("agent action receipt was not supplied");
      }
      if (body.held === true) {
        components.held = "PASS";
      } else {
        components.held = "FAIL";
        notes.push("invariant did not hold; this output needs a human");
      }
      break;
  }

  return finishVerdict(receipt, kind, components, notes);
}

// Stateless HMAC-signed x402 challenge tokens (safe across Vercel serverless instances)
function resolveChallengeSecret(override) {
  return (
    override ||
    process.env.ARKHE_X402_CHALLENGE_SECRET ||
    "arkhe-devnet-x402-stateless-challenge-v1"
  );
}

export function createX402Challenge({
  network,
  asset,
  amount,
  payTo,
  resource,
  ttlSec = 300,
  secret,
}) {
  const nonce = randomBytes(16).toString("hex");
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSec;
  const payload = {
    x402Version: 2,
    resource,
    accepts: [
      {
        scheme: "exact",
        network,
        asset,
        amount: String(amount),
        payTo,
        maxTimeoutSeconds: ttlSec,
        extra: {
          nonce,
          expiresAt,
          purpose: "arkhe-verify-fee-only",
          invariantI2: "payment settles verification fee only; verdict never authorizes external effects",
        },
      },
    ],
  };
  const mac = createHmac("sha256", resolveChallengeSecret(secret))
    .update(`${nonce}|${expiresAt}|${network}|${asset}|${amount}|${payTo}`)
    .digest("hex");
  payload.accepts[0].extra.mac = mac;
  return payload;
}

export function verifyX402ChallengeMac({
  nonce,
  expiresAt,
  mac,
  network,
  asset,
  amount,
  payTo,
  secret,
}) {
  if (!nonce || !expiresAt || !mac) return false;
  if (Math.floor(Date.now() / 1000) > Number(expiresAt)) return false;
  const expected = createHmac("sha256", resolveChallengeSecret(secret))
    .update(`${nonce}|${expiresAt}|${network}|${asset}|${amount}|${payTo}`)
    .digest("hex");
  if (expected.length !== mac.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(mac));
}
