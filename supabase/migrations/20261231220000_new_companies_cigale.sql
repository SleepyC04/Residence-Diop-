-- Colony and Cigale included for every new company (the owner, 30 and 31/12/2026: the three apps included, Grnier
-- "coming soon"). To apply once v150 is online. When Grnier is released: 20261230090000_grenier, then
-- 20261230210000_three_apps, which adds it to this default.
-- Only companies created from now on: nothing changes for the existing ones.
alter table public.companies alter column addons set default '{cigale}';
