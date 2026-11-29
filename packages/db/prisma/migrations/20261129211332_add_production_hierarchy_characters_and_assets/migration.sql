/*
  Warnings:

  - A unique constraint covering the columns `[bullmqJobId]` on the table `ClipAttempt` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[storyId,index]` on the table `Scene` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `prompt` to the `Clip` table without a default value. This is not possible if the table is not empty.
  - Added the required column `storyId` to the `Scene` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "AssetKind" AS ENUM ('CHARACTER_BASE', 'CLIP_DERIVED', 'CLIP_APPROVED_FRAME', 'GENERATED_VIDEO');

-- CreateEnum
CREATE TYPE "AssetReferenceType" AS ENUM ('CHARACTER_BASE', 'PREVIOUS_CLIP_FRAME', 'CLIP_DERIVED');

-- CreateEnum
CREATE TYPE "ClipAttemptTrigger" AS ENUM ('USER', 'AUTO_RETRY');

-- DropIndex
DROP INDEX "Scene_index_key";

-- AlterTable
ALTER TABLE "Clip" ADD COLUMN     "prompt" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "ClipAttempt" ADD COLUMN     "bullmqJobId" TEXT,
ADD COLUMN     "trigger" "ClipAttemptTrigger" NOT NULL DEFAULT 'USER';

-- AlterTable
ALTER TABLE "Scene" ADD COLUMN     "storyId" TEXT NOT NULL;

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Story" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "synopsis" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Story_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Character" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "baseImageAssetId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Character_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryCharacter" (
    "storyId" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,

    CONSTRAINT "StoryCharacter_pkey" PRIMARY KEY ("storyId","characterId")
);

-- CreateTable
CREATE TABLE "ClipCharacter" (
    "clipId" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,

    CONSTRAINT "ClipCharacter_pkey" PRIMARY KEY ("clipId","characterId")
);

-- CreateTable
CREATE TABLE "Asset" (
    "id" TEXT NOT NULL,
    "assetKey" TEXT NOT NULL,
    "kind" "AssetKind" NOT NULL,
    "contentType" TEXT,
    "sizeBytes" INTEGER,
    "metadata" JSONB,
    "characterId" TEXT,
    "clipId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClipAttemptReference" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "type" "AssetReferenceType" NOT NULL,
    "assetId" TEXT NOT NULL,
    "assetKeySnapshot" TEXT NOT NULL,
    "characterId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClipAttemptReference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Story_projectId_index_key" ON "Story"("projectId", "index");

-- CreateIndex
CREATE UNIQUE INDEX "Character_baseImageAssetId_key" ON "Character"("baseImageAssetId");

-- CreateIndex
CREATE INDEX "Character_projectId_idx" ON "Character"("projectId");

-- CreateIndex
CREATE INDEX "StoryCharacter_characterId_idx" ON "StoryCharacter"("characterId");

-- CreateIndex
CREATE INDEX "ClipCharacter_characterId_idx" ON "ClipCharacter"("characterId");

-- CreateIndex
CREATE UNIQUE INDEX "Asset_assetKey_key" ON "Asset"("assetKey");

-- CreateIndex
CREATE INDEX "Asset_kind_idx" ON "Asset"("kind");

-- CreateIndex
CREATE INDEX "Asset_characterId_idx" ON "Asset"("characterId");

-- CreateIndex
CREATE INDEX "Asset_clipId_idx" ON "Asset"("clipId");

-- CreateIndex
CREATE INDEX "ClipAttemptReference_attemptId_idx" ON "ClipAttemptReference"("attemptId");

-- CreateIndex
CREATE UNIQUE INDEX "ClipAttemptReference_attemptId_type_characterId_assetId_key" ON "ClipAttemptReference"("attemptId", "type", "characterId", "assetId");

-- CreateIndex
CREATE UNIQUE INDEX "ClipAttempt_bullmqJobId_key" ON "ClipAttempt"("bullmqJobId");

-- CreateIndex
CREATE UNIQUE INDEX "Scene_storyId_index_key" ON "Scene"("storyId", "index");

-- AddForeignKey
ALTER TABLE "Story" ADD CONSTRAINT "Story_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Character" ADD CONSTRAINT "Character_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Character" ADD CONSTRAINT "Character_baseImageAssetId_fkey" FOREIGN KEY ("baseImageAssetId") REFERENCES "Asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryCharacter" ADD CONSTRAINT "StoryCharacter_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryCharacter" ADD CONSTRAINT "StoryCharacter_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClipCharacter" ADD CONSTRAINT "ClipCharacter_clipId_fkey" FOREIGN KEY ("clipId") REFERENCES "Clip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClipCharacter" ADD CONSTRAINT "ClipCharacter_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scene" ADD CONSTRAINT "Scene_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_clipId_fkey" FOREIGN KEY ("clipId") REFERENCES "Clip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClipAttemptReference" ADD CONSTRAINT "ClipAttemptReference_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "ClipAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClipAttemptReference" ADD CONSTRAINT "ClipAttemptReference_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClipAttemptReference" ADD CONSTRAINT "ClipAttemptReference_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE SET NULL ON UPDATE CASCADE;
