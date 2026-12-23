-- Google sign-in tokens already exchanged for a session, so each works once. Additive only.

-- CreateTable
CREATE TABLE "used_google_tokens" (
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "used_google_tokens_pkey" PRIMARY KEY ("token_hash")
);

-- CreateIndex
CREATE INDEX "used_google_tokens_expires_at_idx" ON "used_google_tokens"("expires_at");
