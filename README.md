# vanta-inventory

Slot-based inventory for [Vanta Core](https://github.com/Vanta-Core-FiveM/vanta-core). Forked from qb-inventory.

## Features

- Player inventory with weight and slots, and a hotbar (slots 1-5)
- Stashes (personal or shared), vehicle trunks and gloveboxes
- Shops and vending machines
- Item drops: bags you can open, pick up and carry
- Giving items to nearby players
- Hooks and listeners for other resources (`AddHook`, `AddListener`)

## Requirements

- [vanta-core](https://github.com/Vanta-Core-FiveM/vanta-core)
- [vanta-target](https://github.com/Vanta-Core-FiveM/vanta-target) (drop bags and vending machines)
- [oxmysql](https://github.com/overextended/oxmysql)

### Optional

- qb-weapons: equipping weapons and weapon attachments
- qb-shops: shop stock updates

## Installation

Put this folder in your `resources` directory and add, after `vanta-core` and `vanta-target`:

```cfg
ensure vanta-inventory
```

There is no SQL to import: the `inventories` table is created on first start. Player inventories are stored in the
`players` table, which Vanta Core creates.

Upgrading from a qb-inventory older than 2.0 (with `stashitems`, `trunkitems` and `gloveboxitems` tables)? Run
[`sql/migrate-from-old-qb-inventory.sql`](sql/migrate-from-old-qb-inventory.sql) once.

## Security

The server checks everything a client asks for. Compared with qb-inventory:

- Trunks and gloveboxes: the client says which vehicle it means; the server checks the player is in it (glovebox)
  or at it while unlocked (trunk) and builds the inventory name from the plate. Clients could open any stash before.
- Amounts are whole numbers of at least 1 everywhere: moving 0 used to leave a 0-amount item that still counted as owned
- Item details (`info`) always come from the server's copy when giving, dropping or buying, never from the client
- Moves that fail part-way put items back instead of losing them; unique items swap instead of overwriting each other
- Drop bags can only be moved by the player carrying them; drop contents are no longer sent to every client
- Only the player who opened a stash, drop or other player's inventory can close it
- Snowballs from picking up snow are capped (`Config.MaxSnowballs`) and rate-limited
- Vending machines are per player at the player's real position

## QBCore compatibility

The resource also answers to `qb-inventory`: `exports['qb-inventory']:...` calls work unchanged, and every
`qb-inventory:*` event is registered under that name too, so resources that trigger
`qb-inventory:client:ItemBox` and similar keep working. Resources that load item images by path
(`nui://qb-inventory/html/images/...`) need that path changed to `nui://vanta-inventory/html/images/...`.

## Credits

Based on qb-inventory by the QBCore Framework team and contributors; their history is kept in this repository's git log.

## License

GPL-3.0, see [LICENSE](LICENSE).
