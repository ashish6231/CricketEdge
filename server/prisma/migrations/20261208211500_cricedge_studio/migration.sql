-- CreateTable
CREATE TABLE `StudioHistoryMatch` (
    `id` VARCHAR(64) NOT NULL,
    `revision` INTEGER NOT NULL,
    `dataVersion` VARCHAR(24) NOT NULL,
    `fileHash` CHAR(64) NOT NULL,
    `playedOn` DATE NOT NULL,
    `format` VARCHAR(12) NOT NULL,
    `gender` VARCHAR(12) NOT NULL,
    `competition` VARCHAR(180) NULL,
    `season` VARCHAR(32) NULL,
    `venue` VARCHAR(180) NULL,
    `venueKey` VARCHAR(191) NULL,
    `teamAKey` VARCHAR(160) NOT NULL,
    `teamBKey` VARCHAR(160) NOT NULL,
    `summary` JSON NOT NULL,
    `importedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `StudioHistoryMatch_format_gender_playedOn_idx`(`format`, `gender`, `playedOn`),
    INDEX `StudioHistoryMatch_format_gender_venueKey_playedOn_idx`(`format`, `gender`, `venueKey`, `playedOn`),
    INDEX `StudioHistoryMatch_format_gender_teamAKey_playedOn_idx`(`format`, `gender`, `teamAKey`, `playedOn`),
    INDEX `StudioHistoryMatch_format_gender_teamBKey_playedOn_idx`(`format`, `gender`, `teamBKey`, `playedOn`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StudioHistoryInnings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `matchId` VARCHAR(64) NOT NULL,
    `number` INTEGER NOT NULL,
    `team` VARCHAR(160) NOT NULL,
    `superOver` BOOLEAN NOT NULL,
    `penaltyRuns` INTEGER NOT NULL,
    `powers` JSON NOT NULL,

    UNIQUE INDEX `StudioHistoryInnings_matchId_number_key`(`matchId`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StudioDelivery` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `inningsId` INTEGER NOT NULL,
    `sequence` INTEGER NOT NULL,
    `over` INTEGER NOT NULL,
    `ball` INTEGER NOT NULL,
    `batter` VARCHAR(96) NOT NULL,
    `bowler` VARCHAR(96) NOT NULL,
    `nonStriker` VARCHAR(96) NOT NULL,
    `runs` INTEGER NOT NULL,
    `total` INTEGER NOT NULL,
    `wides` INTEGER NOT NULL,
    `noBalls` INTEGER NOT NULL,
    `byes` INTEGER NOT NULL,
    `legByes` INTEGER NOT NULL,
    `penalties` INTEGER NOT NULL,
    `legal` BOOLEAN NOT NULL,
    `faced` BOOLEAN NOT NULL,
    `boundary` BOOLEAN NOT NULL,
    `phase` VARCHAR(12) NULL,
    `wickets` JSON NOT NULL,

    INDEX `StudioDelivery_inningsId_over_idx`(`inningsId`, `over`),
    INDEX `StudioDelivery_batter_bowler_idx`(`batter`, `bowler`),
    INDEX `StudioDelivery_bowler_idx`(`bowler`),
    UNIQUE INDEX `StudioDelivery_inningsId_sequence_key`(`inningsId`, `sequence`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StudioAppearance` (
    `matchId` VARCHAR(64) NOT NULL,
    `playerKey` VARCHAR(96) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `team` VARCHAR(160) NOT NULL,

    INDEX `StudioAppearance_playerKey_idx`(`playerKey`),
    INDEX `StudioAppearance_name_idx`(`name`),
    PRIMARY KEY (`matchId`, `playerKey`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StudioIdentity` (
    `kind` VARCHAR(12) NOT NULL,
    `provider` VARCHAR(32) NOT NULL,
    `externalId` VARCHAR(160) NOT NULL,
    `entityKey` VARCHAR(191) NULL,
    `label` VARCHAR(180) NOT NULL,
    `metadata` JSON NULL,
    `verified` BOOLEAN NOT NULL DEFAULT false,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `StudioIdentity_kind_entityKey_verified_idx`(`kind`, `entityKey`, `verified`),
    PRIMARY KEY (`kind`, `provider`, `externalId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StudioFixture` (
    `id` VARCHAR(96) NOT NULL,
    `provider` VARCHAR(32) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'scheduled',
    `teamA` VARCHAR(160) NOT NULL,
    `teamB` VARCHAR(160) NOT NULL,
    `competition` VARCHAR(180) NULL,
    `format` VARCHAR(12) NULL,
    `gender` VARCHAR(12) NULL,
    `venue` VARCHAR(180) NULL,
    `venueKey` VARCHAR(191) NULL,
    `latitude` DOUBLE NULL,
    `longitude` DOUBLE NULL,
    `startAt` DATETIME(3) NOT NULL,
    `sourceUrl` VARCHAR(500) NULL,
    `lineups` JSON NOT NULL,
    `pitch` JSON NULL,
    `editorial` JSON NULL,
    `inputRevision` INTEGER NOT NULL DEFAULT 1,
    `reportSequence` INTEGER NOT NULL DEFAULT 0,
    `publishedVersion` INTEGER NULL,
    `publicationPaused` BOOLEAN NOT NULL DEFAULT false,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `StudioFixture_status_startAt_idx`(`status`, `startAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StudioReport` (
    `fixtureId` VARCHAR(96) NOT NULL,
    `version` INTEGER NOT NULL,
    `inputRevision` INTEGER NOT NULL,
    `generatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `status` VARCHAR(16) NOT NULL,
    `snapshot` JSON NOT NULL,

    INDEX `StudioReport_generatedAt_idx`(`generatedAt`),
    PRIMARY KEY (`fixtureId`, `version`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StudioWeather` (
    `key` VARCHAR(48) NOT NULL,
    `forecast` JSON NOT NULL,
    `fetchedAt` DATETIME(3) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `lastModified` VARCHAR(64) NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StudioSync` (
    `id` VARCHAR(32) NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `successAt` DATETIME(3) NULL,
    `lockToken` VARCHAR(36) NULL,
    `lockUntil` DATETIME(3) NULL,
    `summary` JSON NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `StudioHistoryInnings` ADD CONSTRAINT `StudioHistoryInnings_matchId_fkey` FOREIGN KEY (`matchId`) REFERENCES `StudioHistoryMatch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StudioDelivery` ADD CONSTRAINT `StudioDelivery_inningsId_fkey` FOREIGN KEY (`inningsId`) REFERENCES `StudioHistoryInnings`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StudioAppearance` ADD CONSTRAINT `StudioAppearance_matchId_fkey` FOREIGN KEY (`matchId`) REFERENCES `StudioHistoryMatch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StudioReport` ADD CONSTRAINT `StudioReport_fixtureId_fkey` FOREIGN KEY (`fixtureId`) REFERENCES `StudioFixture`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

