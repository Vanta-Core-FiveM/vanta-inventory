-- Exploit and regression tests for vanta-inventory's server code, run with stock Lua 5.4 against fake
-- FiveM natives, a fake Vanta Core and a fake database.
-- Usage (from the repo root): lua tools/test_server.lua
-- Limitation: to run CfxLua's `a?.b` with stock Lua, indexing nil returns nil in these tests, so a plain
-- nil-index error in the code under test is not caught here; these tests check behaviour, not crashes.
local failures, passes = 0, 0
local realPrint = print
local function check(name, cond, detail)
    if cond then passes = passes + 1 else failures = failures + 1; realPrint('FAIL ' .. name .. (detail ~= nil and (': ' .. tostring(detail)) or '')) end
end
print = function() end

-- ── loading CfxLua files with stock Lua ──
local function toPlainLua(src)
    src = src:gsub('`([^`\n]*)`', "joaat('%1')")
    src = src:gsub('([%w_%.%[%]\'"]+)%s*([%+%-%*/])=%s*', '%1 = %1 %2 ')
    src = src:gsub('%?([%.%[])', '%1') -- a?.b -> a.b; indexing nil returns nil below, which is what ?. means
    return src
end
debug.setmetatable(nil, { __index = function() return nil end })
local function loadResourceFile(rel)
    local f = assert(io.open(rel, 'rb')); local src = f:read('a'); f:close()
    assert(load(toPlainLua(src), '@' .. rel, 't'))()
end

-- ── fake world ──
local vecMeta = {}
vecMeta.__index = vecMeta
vecMeta.__sub = function(a, b) return setmetatable({ x = a.x - b.x, y = a.y - b.y, z = (a.z or 0) - (b.z or 0) }, vecMeta) end
vecMeta.__len = function(v) return math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) end
function vector3(x, y, z) return setmetatable({ x = x, y = y, z = z }, vecMeta) end
vec3 = vector3
function joaat(s) return #s end

local positions, vehicles, sent, now = {}, {}, {}, 0
local function reset() sent = {} end
function GetPlayerPed(src) return src end
function GetEntityCoords(e) return positions[e] or (vehicles[e] and vehicles[e].pos) or vector3(0, 0, 0) end
function GetPlayerName(src) return 'Player' .. tostring(src) end
function GetSelectedPedWeapon() return 0 end
function RemoveWeaponFromPed() end
function TriggerClientEvent(name, target, ...) sent[#sent + 1] = { name = name, target = target, args = { ... } } end
function TriggerEvent() end
function GetCurrentResourceName() return 'vanta-inventory' end
function GetConvar(_, default) return default end
function GetResourceState(name) return name == 'vanta-target' and 'started' or 'missing' end
function GetInvokingResource() return nil end
function GetGameTimer() return now end
function Wait() end
function CreateThread() end -- background loops are not run in tests
function RegisterCommand() end
function AddEventHandler(name, fn) _G['__handler_' .. name] = fn end
local netHandlers = {}
function RegisterNetEvent(name, fn) netHandlers[name] = fn end
function NetworkGetEntityFromNetworkId(id) return id end
function NetworkGetNetworkIdFromEntity(e) return e end
function DoesEntityExist(e) return positions[e] ~= nil or vehicles[e] ~= nil end
function GetEntityType(e) return vehicles[e] and 2 or 3 end
function GetVehiclePedIsIn(ped) for id, v in pairs(vehicles) do if v.driver == ped then return id end end return 0 end
function GetVehicleDoorLockStatus(e) return vehicles[e].locked and 2 or 1 end
function GetVehicleNumberPlateText(e) return vehicles[e].plate end
local nextObject = 1000
function CreateObjectNoOffset(_, x, y, z) nextObject = nextObject + 1; positions[nextObject] = vector3(x, y, z); return nextObject end
function SetEntityRoutingBucket() end
function GetPlayerRoutingBucket() return 0 end
function TaskPlayAnim() end
function DeleteEntity() end
local states = {}
function Player(src) states[src] = states[src] or { state = {} }; return states[src] end
json = { encode = function() return '[]' end, decode = function() return {} end }
MySQL = { query = setmetatable({ await = function() return {} end }, { __call = function() end }), prepare = setmetatable({ await = function() end }, { __call = function() end }) }
Lang = { t = function(_, key) return key end }
table.type = function(t) return (#t > 0 or next(t) == nil) and 'array' or 'hash' end

-- ── fake Vanta Core ──
local Items = {
    bread = { name = 'bread', label = 'Bread', weight = 100, type = 'item' },
    lockpick = { name = 'lockpick', label = 'Lockpick', weight = 50, type = 'item' },
    id_card = { name = 'id_card', label = 'ID', weight = 0, type = 'item', unique = true },
    weapon_snowball = { name = 'weapon_snowball', label = 'Snowball', weight = 0, type = 'weapon' },
}
local players = {}
local function deepCopy(t)
    if type(t) ~= 'table' then return t end
    local c = {}; for k, v in pairs(t) do c[k] = deepCopy(v) end; return setmetatable(c, getmetatable(t))
end
local function iface(src) -- what the core's GetPlayer export returns: a copy of the data, live methods
    local real = players[tonumber(src)]
    if not real then return nil end
    local copy = { PlayerData = deepCopy(real.PlayerData), Offline = false }
    copy.SetPlayerData = function(key, val) real.PlayerData[key] = deepCopy(val) end
    copy.Functions = {
        SetPlayerData = copy.SetPlayerData,
        RemoveMoney = function(_, amount)
            if real.failMoney or real.PlayerData.money.cash < amount then return false end
            real.PlayerData.money.cash = real.PlayerData.money.cash - amount; return true
        end,
    }
    return copy
end
local callbacks = {}
local Core = {
    Shared = { Items = Items, Weapons = {}, RandomInt = function() return '1' end, RandomStr = function() return 'A' end },
    Functions = {
        GetPlayer = iface,
        CreateCallback = function(name, fn) callbacks[name] = fn end,
        TriggerClientCallback = function() end,
        GetQBPlayers = function() return {} end,
        Notify = function() end,
        CanUseItem = function() end,
    },
    Commands = { Add = function() end },
    Config = { Integrations = { LogEvent = 'log' }, Compat = { QBCore = true } },
}
local exported = {}
exports = setmetatable({}, {
    __call = function(_, name, fn) exported[name] = fn end,
    __index = function(_, resource)
        assert(resource == 'vanta-core', 'unexpected export resource ' .. tostring(resource))
        return {
            GetCoreObject = function() return Core end,
            GetPlayer = function(_, src) return iface(src) end,
            ExecuteSqlFile = function() return true end,
        }
    end,
})

for _, f in ipairs({ 'shared/vanta.lua', 'config/config.lua', 'server/main.lua', 'server/functions.lua', 'server/commands.lua', 'server/hooks.lua' }) do
    loadResourceFile(f)
end

local function item(name, amount, slot, info)
    local def = Items[name]
    return { name = name, amount = amount, slot = slot, info = info or {}, weight = def.weight, type = def.type, unique = def.unique, label = def.label }
end
local function newPlayer(src, items, pos)
    local inv = {}
    for _, it in ipairs(items or {}) do inv[it.slot] = it end
    players[src] = { PlayerData = { source = src, citizenid = 'C' .. src, items = inv, money = { cash = 100 }, metadata = {} } }
    positions[src] = pos or vector3(0, 0, 0)
end
local function slots(src) return players[src].PlayerData.items end
local function move(src, from, to, fromSlot, toSlot, fromAmount, toAmount)
    source = src
    netHandlers['vanta-inventory:server:SetInventoryData'](from, to, fromSlot, toSlot, fromAmount, toAmount)
end
local function call(name, src, ...)
    local result
    callbacks[name](src, function(...) result = { ... } end, ...)
    return result and result[1]
end

-- ── item moves ──
newPlayer(1, { item('bread', 5, 1), item('lockpick', 1, 3) })
move(1, 'player', 'player', 3, 4, 1, 0)
check('move of 0 refused (no 0-amount item left behind)', slots(1)[3] and slots(1)[3].amount == 1 and slots(1)[4] == nil)
move(1, 'player', 'player', 1, 2, 5, 0.5)
check('fractional amount refused', slots(1)[1].amount == 5 and slots(1)[2] == nil)
move(1, 'player', 'player', 1, 2, 5, -2)
check('negative amount refused', slots(1)[1].amount == 5 and slots(1)[2] == nil)
move(1, 'player', 'player', 1, 2, 5, 2)
check('valid split', slots(1)[1].amount == 3 and slots(1)[2] and slots(1)[2].amount == 2)
move(1, 'player', 'player', 2, 1, 2, 2)
check('valid stack', slots(1)[1].amount == 5 and slots(1)[2] == nil)
move(1, 'player', 'player', 1, 2, 5, 6)
check('moving more than you have refused', slots(1)[1].amount == 5 and slots(1)[2] == nil)

-- What the page really sends: fromAmount is what it expects to be left in the source slot
move(1, 'player', 'player', 1, 6, 0, 5)
check('whole-stack move as the page sends it (fromAmount 0)', slots(1)[1] == nil and slots(1)[6] and slots(1)[6].amount == 5)
move(1, 'player', 'player', 6, 7, 3, 2)
check('split as the page sends it (fromAmount = what is left)', slots(1)[6].amount == 3 and slots(1)[7] and slots(1)[7].amount == 2)
move(1, 'player', 'player', 7, 6, 0, 2)
check('stack back as the page sends it', slots(1)[6].amount == 5 and slots(1)[7] == nil)
move(1, 'player', 'player', 6, 1, 0, 5)

newPlayer(2, { item('id_card', 1, 1, { citizenid = 'A' }), item('id_card', 1, 2, { citizenid = 'B' }) })
move(2, 'player', 'player', 1, 2, 1, 1)
local a, b = slots(2)[1], slots(2)[2]
check('unique items swap instead of overwriting', a and b and a.info.citizenid == 'B' and b.info.citizenid == 'A')

newPlayer(3, { item('bread', 2, 1) })
Inventories['stash-small'] = { items = {}, maxweight = 50, slots = 5, isOpen = 3, label = 'small' }
move(3, 'player', 'stash-small', 1, 1, 2, 2)
check('failed move into a full stash returns the item', slots(3)[1] and slots(3)[1].amount == 2 and next(Inventories['stash-small'].items) == nil)

Inventories['stash-other'] = { items = { [1] = item('bread', 9, 1) }, maxweight = 100000, slots = 5, isOpen = 99, label = 'other' }
move(3, 'stash-other', 'player', 1, 5, 9, 9)
check("can't take from a stash someone else has open", Inventories['stash-other'].items[1].amount == 9 and slots(3)[5] == nil)

-- ── closing ──
source = 3
netHandlers['vanta-inventory:server:closeInventory']('stash-other')
check("can't close someone else's stash", Inventories['stash-other'].isOpen == 99)
netHandlers['vanta-inventory:server:closeInventory']({ 'not', 'a', 'string' })
check('non-string close ignored', true)

-- ── giving ──
newPlayer(10, { item('id_card', 1, 1, { citizenid = 'REAL' }), item('bread', 3, 2) }, vector3(0, 0, 0))
newPlayer(11, {}, vector3(1, 0, 0))
check('give 0 refused', call('vanta-inventory:server:giveItem', 10, 11, 'bread', 0, 2) == false)
check('give -1 refused', call('vanta-inventory:server:giveItem', 10, 11, 'bread', -1, 2) == false)
check('give more than the slot has refused', call('vanta-inventory:server:giveItem', 10, 11, 'bread', 4, 2) == false)
check('give non-string item refused', call('vanta-inventory:server:giveItem', 10, 11, { 'bread' }, 1, 2) == false)
check('give works', call('vanta-inventory:server:giveItem', 10, 11, 'id_card', 1, 1, { citizenid = 'FORGED' }) == true)
local given = slots(11)[1]
check('given item keeps the server details, not the client\'s', given and given.info.citizenid == 'REAL')
newPlayer(12, {}, vector3(1, 0, 0))
players[12].PlayerData.items = {}
for i = 1, 40 do players[12].PlayerData.items[i] = item('lockpick', 1, i) end
check('give to a full inventory refused', call('vanta-inventory:server:giveItem', 10, 12, 'bread', 1, 2) == false)
check('giver keeps the item when the target is full', slots(10)[2] and slots(10)[2].amount == 3)

-- ── drops ──
newPlayer(20, { item('id_card', 1, 1, { citizenid = 'REAL' }), item('bread', 4, 2) }, vector3(100, 100, 0))
check('drop with a mismatched name refused', call('vanta-inventory:server:createDrop', 20, { name = 'lockpick', amount = 1, fromSlot = 2 }) == false)
check('drop of 0 refused', call('vanta-inventory:server:createDrop', 20, { name = 'bread', amount = 0, fromSlot = 2 }) == false)
local dropNet = call('vanta-inventory:server:createDrop', 20, { name = 'id_card', amount = 1, fromSlot = 1, info = { citizenid = 'FORGED' } })
local dropId = dropNet and ('drop-' .. dropNet)
check('valid drop', dropId and Drops[dropId] ~= nil)
check('dropped item keeps the server details', dropId and Drops[dropId].items[1].info.citizenid == 'REAL' and Drops[dropId].items[1].slot == 1)
check('drop list has no contents', (function()
    local list = call('vanta-inventory:server:GetCurrentDrops', 20)
    return list[dropId] and list[dropId].items == nil and list[dropId].entityId == dropNet
end)())

newPlayer(21, {}, vector3(500, 500, 0))
source = 21
netHandlers['vanta-inventory:server:updateDrop'](dropId, vector3(500, 500, 0))
check("can't pull a drop you aren't carrying", Drops[dropId].coords.x == 100)
netHandlers['vanta-inventory:server:pickupDrop'](dropId)
check("can't pick up a drop from far away", Drops[dropId].heldBy == nil)
source = 20
Drops[dropId].isOpen = false
netHandlers['vanta-inventory:server:pickupDrop'](dropId)
check('pick up a drop you stand at', Drops[dropId].heldBy == 20)
source = 21
netHandlers['vanta-inventory:server:updateDrop'](dropId)
check("someone else can't put down your bag", Drops[dropId].heldBy == 20)
positions[20] = vector3(150, 150, 0)
source = 20
netHandlers['vanta-inventory:server:updateDrop'](dropId, vector3(999, 999, 0))
check('bag goes where the carrier really is', Drops[dropId].heldBy == nil and Drops[dropId].coords.x == 150)

-- ── snowballs ──
newPlayer(30, {})
source = 30
for _ = 1, 3 do netHandlers['vanta-inventory:server:snowball']('add') end
check('snowballs rate-limited', GetItemCount(30, 'weapon_snowball') == 1, GetItemCount(30, 'weapon_snowball'))
for _ = 1, 20 do now = now + 1500; netHandlers['vanta-inventory:server:snowball']('add') end
check('snowballs capped', GetItemCount(30, 'weapon_snowball') == 10, GetItemCount(30, 'weapon_snowball'))

-- ── vehicle storage ──
newPlayer(40, {}, vector3(0, 0, 0))
vehicles[500] = { plate = 'VANTA 01', pos = vector3(3, 0, 0), locked = false }
check('glovebox needs you inside', OpenableVehicleStorage(40, 'glovebox', 500) == nil)
vehicles[500].driver = 40
check('glovebox from inside', OpenableVehicleStorage(40, 'glovebox', 500) == 'glovebox-VANTA 01')
vehicles[500].driver = nil
check('trunk nearby', OpenableVehicleStorage(40, 'trunk', 500) == 'trunk-VANTA 01')
vehicles[500].locked = true
check('locked trunk refused', OpenableVehicleStorage(40, 'trunk', 500) == nil)
vehicles[500].locked = false
vehicles[500].pos = vector3(50, 0, 0)
check('far trunk refused', OpenableVehicleStorage(40, 'trunk', 500) == nil)
check('unknown kind refused', OpenableVehicleStorage(40, 'stash', 500) == nil)
check('not a vehicle refused', OpenableVehicleStorage(40, 'trunk', 20) == nil)
check('missing entity refused', OpenableVehicleStorage(40, 'trunk', 12345) == nil)

-- ── shops ──
newPlayer(50, {}, vector3(0, 0, 0))
CreateShop({ name = 'corner', label = 'Corner', coords = vector3(1, 0, 0), items = { { name = 'bread', price = 5, amount = 10, info = { fresh = true } } } })
check('buy 0 refused', call('vanta-inventory:server:attemptPurchase', 50, { shop = 'shop-corner', amount = 0, item = { name = 'bread', slot = 1 } }) == false)
check('buy fraction refused', call('vanta-inventory:server:attemptPurchase', 50, { shop = 'shop-corner', amount = 1.5, item = { name = 'bread', slot = 1 } }) == false)
check('buy from a missing slot refused', call('vanta-inventory:server:attemptPurchase', 50, { shop = 'shop-corner', amount = 1, item = { name = 'bread', slot = 9 } }) == false)
check('buy with bad data refused', call('vanta-inventory:server:attemptPurchase', 50, 'junk') == false)
check('buy works', call('vanta-inventory:server:attemptPurchase', 50, { shop = 'shop-corner', amount = 2, item = { name = 'bread', slot = 1, info = { forged = true } } }) == true)
local bought = slots(50)[1]
check('bought item has the shop details', bought and bought.amount == 2 and bought.info.fresh == true and bought.info.forged == nil)
check('money taken and stock reduced', players[50].PlayerData.money.cash == 90 and RegisteredShops.corner.items[1].amount == 8)
players[50].failMoney = true
check('no item when the money is not taken', call('vanta-inventory:server:attemptPurchase', 50, { shop = 'shop-corner', amount = 1, item = { name = 'bread', slot = 1 } }) == false and slots(50)[1].amount == 2)

-- ── using items ──
newPlayer(60, { item('lockpick', 1, 1) })
local zero = item('lockpick', 1, 2); zero.amount = 0; slots(60)[2] = zero
local used = false
Core.Functions.CanUseItem = function() return { func = function() used = true end } end
source = 60
netHandlers['vanta-inventory:server:useItem']({ slot = 2 })
check('a 0-amount item cannot be used', used == false)
netHandlers['vanta-inventory:server:useItem']({ slot = 1 })
check('a real item can be used', used == true)

print = realPrint
print(('%d passed, %d failed'):format(passes, failures))
os.exit(failures == 0 and 0 or 1)
