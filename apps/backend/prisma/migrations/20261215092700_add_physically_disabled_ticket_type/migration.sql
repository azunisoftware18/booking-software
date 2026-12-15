INSERT INTO `ticket_types` (
  `id`,
  `name`,
  `center`,
  `price`,
  `tax_percent`,
  `is_available`,
  `place_id`,
  `created_at`,
  `updated_at`
)
SELECT
  UUID(),
  'Person (Physically Disabled)',
  configured.`center`,
  0,
  0,
  TRUE,
  configured.`place_id`,
  CURRENT_TIMESTAMP(3),
  CURRENT_TIMESTAMP(3)
FROM (
  SELECT DISTINCT `center`, `place_id`
  FROM `ticket_types`
) AS configured
WHERE NOT EXISTS (
  SELECT 1
  FROM `ticket_types` AS existing
  WHERE existing.`center` = configured.`center`
    AND existing.`place_id` = configured.`place_id`
    AND existing.`name` = 'Person (Physically Disabled)'
);
