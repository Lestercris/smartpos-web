-- SmartPOS · 027 · Fecha de vencimiento de productos
-- Ejecutar después del 026.

alter table public.productos
    add column if not exists fecha_vencimiento date;

select id, nombre, stock, stock_minimo, fecha_vencimiento
from public.productos
where activo = true
order by fecha_vencimiento nulls last
limit 10;
