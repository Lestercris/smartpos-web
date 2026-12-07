-- SmartPOS · 025 · Ítems solicitados en las autorizaciones
-- Ejecutar después del 024.

alter table public.solicitudes
    add column if not exists items jsonb not null default '[]'::jsonb;

select id, tipo, venta_id, estado, items
from public.solicitudes
order by id desc
limit 5;
