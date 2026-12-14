import type {
  Claim,
  Conflict,
  EvidenceItem,
  ModelOutput,
} from '../shared/schemas.js';

export interface VerificationResult {
  output: ModelOutput;
  citations: Record<string, EvidenceItem>;
  droppedClaims: number;
  invalidRefs: string[];
  incompleteWarning?: string;
}

/**
 * Deterministic provenance check: ensures every citation ID belongs to the
 * selected patient and was actually retrieved for this question.
 * Invalid claims are stripped; if any are dropped, callers may retry once
 * or surface `incompleteWarning`.
 */
export function verifyModelOutput(
  patientId: string,
  raw: ModelOutput,
  retrieved: EvidenceItem[],
): VerificationResult {
  const allowed = new Map<string, EvidenceItem>();
  for (const item of retrieved) {
    if (item.patientId === patientId) {
      allowed.set(item.refId, item);
    }
  }

  const invalidRefs = new Set<string>();
  const usedCitations: Record<string, EvidenceItem> = {};
  let droppedClaims = 0;

  const isRefValid = (refId: string): boolean => {
    const item = allowed.get(refId);
    if (!item) {
      invalidRefs.add(refId);
      return false;
    }
    usedCitations[refId] = item;
    return true;
  };

  const filterClaims = (claims: Claim[]): Claim[] => {
    const kept: Claim[] = [];
    for (const claim of claims) {
      if (claim.citationIds.length === 0) {
        droppedClaims++;
        continue;
      }
      const allValid = claim.citationIds.every(isRefValid);
      if (allValid) {
        kept.push(claim);
      } else {
        droppedClaims++;
      }
    }
    return kept;
  };

  const filterConflicts = (conflicts: Conflict[]): Conflict[] => {
    const kept: Conflict[] = [];
    for (const conflict of conflicts) {
      if (conflict.citationIds.length > 0 && conflict.citationIds.every(isRefValid)) {
        kept.push(conflict);
      } else {
        droppedClaims++;
      }
    }
    return kept;
  };

  const verifiedOutput: ModelOutput = {
    kind: raw.kind,
    refusalReason: raw.refusalReason,
    claims: filterClaims(raw.claims),
    conflicts: filterConflicts(raw.conflicts),
    gaps: raw.gaps,
    contextItems: filterClaims(raw.contextItems),
  };

  const incompleteWarning =
    droppedClaims > 0
      ? `${droppedClaims} unverified statement(s) were omitted because their citations could not be confirmed in this patient's retrieved chart evidence.`
      : undefined;

  return {
    output: verifiedOutput,
    citations: usedCitations,
    droppedClaims,
    invalidRefs: Array.from(invalidRefs),
    incompleteWarning,
  };
}
