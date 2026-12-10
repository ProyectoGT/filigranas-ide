-- Datos sintéticos (ningún valor real) añadidos a un perfil generado por el db::open histórico.
-- Solo usan tablas y columnas presentes desde v0.2.70 (esquema v2/v3, época Dokploy).
PRAGMA foreign_keys=ON;
INSERT INTO projects(path) VALUES('/sintetico/proyecto-a');
INSERT INTO sessions(project, engine, name, provider_session) VALUES('/sintetico/proyecto-a','claude','Sesión sintética','prov-sintetico-1');
INSERT INTO brain_entries(project, kind, title, body, source, share) VALUES('/sintetico/proyecto-a','fact','Recuerdo sintético','Cuerpo sintético','fixture',1);
INSERT INTO settings(key, value) VALUES('ui.sintetico','conservar');
INSERT INTO settings(key, value) VALUES('dokploy.api_token','SINTETICO-NO-ES-UN-SECRETO');
INSERT INTO dokploy_links(project, environment, app_id, endpoint_url) VALUES('/sintetico/proyecto-a','staging','app-sintetica','https://dokploy.example.invalid');
INSERT INTO cloudflare_zones(zone_id, project, zone_name, dns_writer) VALUES('zona-delegada','/sintetico/proyecto-a','delegada.example.invalid','dokploy_delegated');
INSERT INTO cloudflare_zones(zone_id, project, zone_name, dns_writer) VALUES('zona-directa','/sintetico/proyecto-a','directa.example.invalid','cloudflare_direct');
INSERT INTO cloudflare_dns_plans(zone_id, record_type, record_name, after_value, status) VALUES('zona-delegada','A','app.delegada.example.invalid','192.0.2.10','applied');
INSERT INTO cloudflare_dns_plans(zone_id, record_type, record_name, after_value, status) VALUES('zona-directa','CNAME','www.directa.example.invalid','directa.example.invalid','planned');
