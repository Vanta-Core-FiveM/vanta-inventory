-- Moves stashes, trunks and gloveboxes from the old qb-inventory tables (stashitems, trunkitems,
-- gloveboxitems) into `inventories`. Only for servers upgrading from a qb-inventory version before 2.0;
-- run it once by hand. vanta-inventory creates the `inventories` table itself.

INSERT INTO inventories (identifier, items)
SELECT
  CONCAT('glovebox-', plate),
  items
FROM
  gloveboxitems

UNION ALL

SELECT
  stash,
  items
FROM
  stashitems

UNION ALL

SELECT
  CONCAT('trunk-', plate),
  items
FROM
  trunkitems;