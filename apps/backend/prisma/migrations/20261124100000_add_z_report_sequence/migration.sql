CREATE TABLE `z_report_sequences` (
  `id` VARCHAR(191) NOT NULL DEFAULT 'thermal-report',
  `last_number` INTEGER NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
