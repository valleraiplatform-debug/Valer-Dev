-- CreateEnum
CREATE TYPE "ClipStatus" AS ENUM ('PENDING', 'QUEUED', 'GENERATING', 'GENERATED', 'FAILED');

-- CreateTable
CREATE TABLE "Scene" (
    "id" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Scene_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Clip" (
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "narrativePosition" INTEGER NOT NULL,
    "status" "ClipStatus" NOT NULL DEFAULT 'PENDING',
    "sceneId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Clip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClipAttempt" (
    "id" TEXT NOT NULL,
    "clipId" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "status" "ClipStatus",
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ClipAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Scene_index_key" ON "Scene"("index");

-- CreateIndex
CREATE UNIQUE INDEX "Clip_sceneId_number_key" ON "Clip"("sceneId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Clip_sceneId_narrativePosition_key" ON "Clip"("sceneId", "narrativePosition");

-- CreateIndex
CREATE INDEX "ClipAttempt_clipId_startedAt_idx" ON "ClipAttempt"("clipId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClipAttempt_clipId_attempt_key" ON "ClipAttempt"("clipId", "attempt");

-- AddForeignKey
ALTER TABLE "Clip" ADD CONSTRAINT "Clip_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "Scene"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClipAttempt" ADD CONSTRAINT "ClipAttempt_clipId_fkey" FOREIGN KEY ("clipId") REFERENCES "Clip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
