export function assertGeminiReviewCallbackToken(expectedHash: string, suppliedHash: string): void {
  if (!expectedHash || expectedHash !== suppliedHash) {
    throw new Error("Gemini review callback token is invalid.");
  }
}

export interface GeminiReviewCallbackResult {
  status: "completed" | "blocked" | "failed";
  responseSha256: string;
  providerEvidence: string;
  conversationId?: string | null;
}

export function assertGeminiReviewCallbackReplay(
  existing: GeminiReviewCallbackResult,
  incoming: GeminiReviewCallbackResult,
): void {
  const sameResult =
    existing.status === incoming.status &&
    existing.responseSha256 === incoming.responseSha256 &&
    existing.providerEvidence === incoming.providerEvidence &&
    (incoming.conversationId === undefined ||
      incoming.conversationId === null ||
      existing.conversationId === incoming.conversationId);

  if (!sameResult) {
    throw new Error("Gemini review has already been completed with a different outcome.");
  }
}
