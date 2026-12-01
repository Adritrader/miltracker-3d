-- ============================================================================
-- LiveWar3D — Migration 006: analytics v2 (run once in the Supabase SQL Editor)
--
-- The v1 functions count logged POSITIONS (one every ~10 min per moving
-- aircraft), which the dashboard showed as if they were aircraft. These count
-- unique aircraft/ships, and return one row per entity so the backend can group
-- by country (derived from the ICAO address when the feed has none), type and
-- role. Backend-only, like the v1 functions.
-- ============================================================================

-- Unique aircraft / ships with at least one logged position in each hour
CREATE OR REPLACE FUNCTION analytics_hourly_unique(p_hours INT DEFAULT 48)
RETURNS TABLE(hour TIMESTAMPTZ, aircraft_count BIGINT, ship_count BIGINT)
LANGUAGE sql STABLE AS $$
  SELECT date_trunc('hour', sampled_at) AS hour,
         COUNT(DISTINCT entity_id) FILTER (WHERE entity_type = 'aircraft') AS aircraft_count,
         COUNT(DISTINCT entity_id) FILTER (WHERE entity_type = 'ship')     AS ship_count
  FROM position_snapshots
  WHERE sampled_at >= NOW() - (p_hours || ' hours')::INTERVAL
  GROUP BY 1
  ORDER BY 1;
$$;

-- One row per aircraft/ship seen in the window
CREATE OR REPLACE FUNCTION analytics_entities(p_hours INT DEFAULT 24)
RETURNS TABLE(entity_id TEXT, entity_type TEXT, callsign TEXT, name TEXT, flag TEXT,
              aircraft_type TEXT, positions BIGINT, first_seen TIMESTAMPTZ, last_seen TIMESTAMPTZ)
LANGUAGE sql STABLE AS $$
  SELECT entity_id,
         MAX(entity_type),
         MAX(callsign),
         MAX(name),
         MAX(NULLIF(flag, '')),
         MAX(NULLIF(aircraft_type, '')),
         COUNT(*),
         MIN(sampled_at),
         MAX(sampled_at)
  FROM position_snapshots
  WHERE sampled_at >= NOW() - (p_hours || ' hours')::INTERVAL
  GROUP BY entity_id
  ORDER BY entity_id;   -- stable order: the API returns at most 1000 rows per page
$$;

-- Earliest position still stored (how far back history goes)
CREATE OR REPLACE FUNCTION analytics_coverage()
RETURNS TIMESTAMPTZ LANGUAGE sql STABLE AS $$
  SELECT MIN(sampled_at) FROM position_snapshots;
$$;

REVOKE EXECUTE ON FUNCTION analytics_hourly_unique(INT) FROM anon, authenticated, public;
REVOKE EXECUTE ON FUNCTION analytics_entities(INT)      FROM anon, authenticated, public;
REVOKE EXECUTE ON FUNCTION analytics_coverage()         FROM anon, authenticated, public;
GRANT  EXECUTE ON FUNCTION analytics_hourly_unique(INT), analytics_entities(INT), analytics_coverage() TO service_role;
