-- CreateTable
CREATE TABLE IF NOT EXISTS "cart_items" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "carpetId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "widthCm" INTEGER,
    "lengthCm" INTEGER,
    "size" TEXT,
    "price" DECIMAL(10,2),
    "originalPrice" DECIMAL(10,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "cart_items_userId_idx" ON "cart_items"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "cart_items_carpetId_idx" ON "cart_items"("carpetId");

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_carpetId_fkey" FOREIGN KEY ("carpetId") REFERENCES "carpets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
