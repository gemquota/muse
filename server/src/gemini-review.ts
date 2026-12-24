export function assertGeminiReviewCallbackToken(expectedHash: string, suppliedHash: string): void {
  if (!expectedHash || expectedHash !== suppliedHash) {
    throw new Error("Gemini review callback token is invalid.");
  }
}
