-- Colony, Grenier and Cigale included for every new company (the owner, 30/12/2026).
-- NOT APPLIED YET: only with the owner's OK, after 20261230090000_grenier, and once the version with the three apps is
-- online on every device (an older version would show Cigale, but not Grenier).
-- Only companies created from now on: nothing changes for the existing ones, which BigAnt switches on in the console.
-- The app shows Grenier to a business that keeps a stock; the others take it in Settings.
alter table public.companies alter column addons set default '{cigale,grenier}';
