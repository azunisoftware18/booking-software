ALTER TABLE `bookings`
  ADD COLUMN `other_activity_electricity_name` VARCHAR(191) NULL,
  ADD COLUMN `other_activity_electricity_units` DOUBLE NULL,
  ADD COLUMN `other_activity_electricity_amount` DOUBLE NULL,
  ADD COLUMN `other_activity_electricity_rate_per_unit` DOUBLE NULL,
  ADD COLUMN `other_activity_electricity_visit_date` DATETIME(3) NULL;
