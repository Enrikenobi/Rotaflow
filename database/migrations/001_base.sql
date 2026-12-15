-- 001: esquema base da série 2.x (igual ao antigo schema.sql).
CREATE TABLE IF NOT EXISTS rf_orgs(id text PRIMARY KEY,name text NOT NULL,created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS rf_users(id text PRIMARY KEY,org_id text NOT NULL REFERENCES rf_orgs(id),email text UNIQUE NOT NULL,name text NOT NULL,role text NOT NULL CHECK(role IN ('admin','driver','passenger')),password_hash text NOT NULL,active boolean DEFAULT true);
CREATE TABLE IF NOT EXISTS rf_sessions(token_hash text PRIMARY KEY,user_id text REFERENCES rf_users(id),expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS rf_vehicles(id text PRIMARY KEY,org_id text REFERENCES rf_orgs(id),code text NOT NULL,plate text,capacity integer CHECK(capacity>0),UNIQUE(org_id,code));
CREATE TABLE IF NOT EXISTS rf_routes(id text PRIMARY KEY,org_id text REFERENCES rf_orgs(id),name text NOT NULL,shift text,stops jsonb NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS rf_trips(id text PRIMARY KEY,org_id text REFERENCES rf_orgs(id),driver_id text REFERENCES rf_users(id),vehicle_id text REFERENCES rf_vehicles(id),route_id text REFERENCES rf_routes(id),share_hash text UNIQUE NOT NULL,started_at timestamptz DEFAULT now(),ended_at timestamptz,position jsonb,distance_km double precision DEFAULT 0,point_count integer DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS rf_driver_active ON rf_trips(driver_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS rf_vehicle_active ON rf_trips(vehicle_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS rf_points(trip_id text REFERENCES rf_trips(id),measured_at bigint,position jsonb NOT NULL,PRIMARY KEY(trip_id,measured_at));
CREATE TABLE IF NOT EXISTS rf_incidents(id text PRIMARY KEY,org_id text REFERENCES rf_orgs(id),trip_id text REFERENCES rf_trips(id),reporter_id text REFERENCES rf_users(id),category text NOT NULL,description text NOT NULL,status text NOT NULL DEFAULT 'Aberta',created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS rf_checkins(trip_id text REFERENCES rf_trips(id),user_id text REFERENCES rf_users(id),created_at timestamptz DEFAULT now(),PRIMARY KEY(trip_id,user_id));
CREATE TABLE IF NOT EXISTS rf_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,org_id text REFERENCES rf_orgs(id),actor_id text,action text NOT NULL,created_at timestamptz DEFAULT now());
CREATE INDEX IF NOT EXISTS rf_trips_org_idx ON rf_trips(org_id,started_at DESC);
CREATE TABLE IF NOT EXISTS rf_rate(key text PRIMARY KEY,n integer NOT NULL,until_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS rf_clients(id text PRIMARY KEY,org_id text NOT NULL REFERENCES rf_orgs(id),name text NOT NULL,created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS rf_client_users(id text PRIMARY KEY,client_id text NOT NULL REFERENCES rf_clients(id),name text NOT NULL,email text UNIQUE NOT NULL,password_hash text NOT NULL,active boolean DEFAULT true);
CREATE TABLE IF NOT EXISTS rf_client_sessions(token_hash text PRIMARY KEY,user_id text NOT NULL REFERENCES rf_client_users(id),expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS rf_client_routes(client_id text NOT NULL REFERENCES rf_clients(id),route_id text NOT NULL REFERENCES rf_routes(id),PRIMARY KEY(client_id,route_id));
