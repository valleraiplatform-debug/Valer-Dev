-- DropForeignKey
ALTER TABLE "Asset" DROP CONSTRAINT "Asset_characterId_fkey";

-- DropForeignKey
ALTER TABLE "ClipAttemptReference" DROP CONSTRAINT "ClipAttemptReference_assetId_fkey";

-- AlterTable
ALTER TABLE "Asset" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClipAttemptReference" ADD CONSTRAINT "ClipAttemptReference_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
