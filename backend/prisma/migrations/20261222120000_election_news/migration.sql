-- CreateEnum
CREATE TYPE "ElectionNewsRelation" AS ENUM ('ABOUT', 'MAYBE', 'NOT_RELATED');

-- CreateEnum
CREATE TYPE "ElectionNewsLabelSource" AS ENUM ('CODE', 'AI', 'ADMIN');

-- AlterEnum
ALTER TYPE "AgentKind" ADD VALUE 'ELECTION_NEWS_LABELS';

-- CreateTable
CREATE TABLE "election_news_articles" (
    "id" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "headline" TEXT NOT NULL,
    "snippet" TEXT,
    "outlet" TEXT NOT NULL,
    "outlet_domain" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "published_at" TIMESTAMP(3) NOT NULL,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "queries" TEXT[],
    "ingestion_run_id" TEXT NOT NULL,
    "raw_artifact_id" TEXT NOT NULL,

    CONSTRAINT "election_news_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "election_news_labels" (
    "id" SERIAL NOT NULL,
    "article_id" TEXT NOT NULL,
    "relation" "ElectionNewsRelation" NOT NULL,
    "topic" "NewsTopic" NOT NULL,
    "is_opinion" BOOLEAN,
    "people" JSONB NOT NULL DEFAULT '[]',
    "parties" "HistoricalParty"[],
    "is_hidden" BOOLEAN NOT NULL DEFAULT false,
    "source" "ElectionNewsLabelSource" NOT NULL,
    "version" TEXT NOT NULL,
    "created_by" TEXT,
    "agent_run_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "election_news_labels_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "election_news_articles_cycle_published_at_idx" ON "election_news_articles"("cycle", "published_at");

-- CreateIndex
CREATE INDEX "election_news_articles_ingestion_run_id_idx" ON "election_news_articles"("ingestion_run_id");

-- CreateIndex
CREATE INDEX "election_news_articles_raw_artifact_id_idx" ON "election_news_articles"("raw_artifact_id");

-- CreateIndex
CREATE INDEX "election_news_labels_article_id_id_idx" ON "election_news_labels"("article_id", "id");

-- CreateIndex
CREATE INDEX "election_news_labels_agent_run_id_idx" ON "election_news_labels"("agent_run_id");

-- AddForeignKey
ALTER TABLE "election_news_articles" ADD CONSTRAINT "election_news_articles_ingestion_run_id_fkey" FOREIGN KEY ("ingestion_run_id") REFERENCES "ingestion_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_news_articles" ADD CONSTRAINT "election_news_articles_raw_artifact_id_fkey" FOREIGN KEY ("raw_artifact_id") REFERENCES "raw_artifacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_news_labels" ADD CONSTRAINT "election_news_labels_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "election_news_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_news_labels" ADD CONSTRAINT "election_news_labels_agent_run_id_fkey" FOREIGN KEY ("agent_run_id") REFERENCES "agent_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

