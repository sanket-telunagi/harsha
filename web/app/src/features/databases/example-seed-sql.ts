/** One statement (workbook API limit): table + 1,000 rows, 20 columns incl. nested JSON. */
export const EXAMPLE_SEED_SQL = `-- Seed analytics_events: 1,000 rows × 20 columns (nested JSON in tags, metadata, address, metrics, payload)
CREATE TABLE analytics_events AS
WITH RECURSIVE cnt(n) AS (
  SELECT 1
  UNION ALL
  SELECT n + 1 FROM cnt WHERE n < 1000
)
SELECT
  n AS id,
  lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-' || lower(hex(randomblob(2))) AS event_uuid,
  'SKU-' || printf('%05d', (n % 250) + 1) AS sku,
  CASE (n % 5)
    WHEN 0 THEN 'hardware'
    WHEN 1 THEN 'software'
    WHEN 2 THEN 'services'
    WHEN 3 THEN 'support'
    ELSE 'training'
  END AS category,
  CASE (n % 4)
    WHEN 0 THEN 'open'
    WHEN 1 THEN 'pending'
    WHEN 2 THEN 'closed'
    ELSE 'archived'
  END AS status,
  (n % 97) + 1 AS quantity,
  round(((n * 17) % 5000) / 100.0, 2) AS unit_price,
  round((n % 100) / 100.0 + abs(random()) / 1000.0, 4) AS score,
  (n % 3) AS is_active,
  date('2020-01-01', '+' || (n % 900) || ' days') AS event_date,
  datetime('2020-01-01', '+' || (n % 900) || ' days', '+' || (n % 3600) || ' seconds') AS created_at,
  CASE (n % 6)
    WHEN 0 THEN 'US-East'
    WHEN 1 THEN 'US-West'
    WHEN 2 THEN 'EU-Central'
    WHEN 3 THEN 'APAC'
    WHEN 4 THEN 'LATAM'
    ELSE 'MEA'
  END AS region,
  CASE (n % 4)
    WHEN 0 THEN 'web'
    WHEN 1 THEN 'mobile'
    WHEN 2 THEN 'api'
    ELSE 'partner'
  END AS channel,
  'user' || ((n % 120) + 1) || '@example.com' AS owner_email,
  json_array('tag-' || (n % 7), 'priority-' || (n % 3), 'cohort-' || (n % 11)) AS tags,
  json_object(
    'source', 'example-seed',
    'version', 1,
    'flags', json_object('beta', (n % 2), 'reviewed', (n % 5 = 0))
  ) AS metadata,
  json_object(
    'city', 'City-' || (n % 50),
    'country', CASE (n % 3) WHEN 0 THEN 'US' WHEN 1 THEN 'DE' ELSE 'JP' END,
    'geo', json_object('lat', 40.0 + (n % 10) * 0.07, 'lng', -74.0 + (n % 10) * 0.11)
  ) AS address,
  json_object('views', n * 3, 'clicks', n % 40, 'conversions', n % 11, 'latency_ms', (n % 200) + 10) AS metrics,
  'Auto-generated row #' || n || ' for workbook UI testing.' AS notes,
  json_object(
    'order', json_object(
      'id', n,
      'currency', 'USD',
      'lines', json_array(
        json_object('sku', 'SKU-' || printf('%05d', (n % 250) + 1), 'qty', (n % 5) + 1, 'nested', json_object('warehouse', 'WH-' || (n % 8)))
      )
    ),
    'audit', json_object('by', 'system', 'reason', 'seed')
  ) AS payload
FROM cnt;`;

export const EXAMPLE_DATABASE_BASE_NAME = "Example dataset";

export function exampleDatabaseName(existing: string[]): string {
  if (!existing.includes(EXAMPLE_DATABASE_BASE_NAME)) return EXAMPLE_DATABASE_BASE_NAME;
  let i = 2;
  while (existing.includes(`${EXAMPLE_DATABASE_BASE_NAME} ${i}`)) i += 1;
  return `${EXAMPLE_DATABASE_BASE_NAME} ${i}`;
}
