-- Who changed what through the admin API, when and from where, with the value it replaced. Additive only.

-- CreateTable
CREATE TABLE "admin_audit" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "admin_user_id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "address" TEXT,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" INTEGER,
    "before" TEXT,
    "sent" TEXT,

    CONSTRAINT "admin_audit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_audit_at_idx" ON "admin_audit"("at");
