Core = exports['vanta-core']:GetCoreObject()
Inventories = {}
Drops = {}
InventoryViewers = {}
RegisteredShops = {}
Events = {
    ItemMoved = { hooks = {}, listeners = {} },
    ItemDropped = { hooks = {}, listeners = {} },
    ItemUsed = { hooks = {}, listeners = {} },
    ItemBought = { hooks = {}, listeners = {} },
    ItemAdded = { hooks = {}, listeners = {} },
    ItemRemoved = { hooks = {}, listeners = {} },
    InventoryOpened = { hooks = {}, listeners = {} },
    ShopOpened = { hooks = {}, listeners = {} },
}

CreateThread(function()
    -- Create the inventories table if it doesn't exist (waits for Vanta Core's own database setup first)
    local ok, err = exports['vanta-core']:ExecuteSqlFile(GetCurrentResourceName(), 'vanta-inventory.sql')
    if not ok then print(('^1[%s] could not create the inventories table: %s^0'):format(GetCurrentResourceName(), tostring(err))) end

    MySQL.query('SELECT * FROM inventories', {}, function(result)
        if result and #result > 0 then
            for i = 1, #result do
                local inventory = result[i]
                local cacheKey = inventory.identifier
                Inventories[cacheKey] = {
                    items = json.decode(inventory.items) or {},
                    isOpen = false
                }
            end
            print(#result .. ' inventories successfully loaded')
        end
    end)
end)

CreateThread(function()
    while true do
        for k, v in pairs(Drops) do
            if v and (v.createdTime + (Config.CleanupDropTime * 60) < os.time()) and not Drops[k].isOpen and not v.heldBy then
                local entity = NetworkGetEntityFromNetworkId(v.entityId)
                if DoesEntityExist(entity) then DeleteEntity(entity) end
                Drops[k] = nil
            end
        end
        Wait(Config.CleanupDropInterval * 60000)
    end
end)

--- A whole number of at least 1 from client input, or nil. Clients used to be able to send 0, negative,
--- fractional or missing amounts; splitting off 0 left a 0-amount item that HasItem still counted.
--- @param value any
--- @return integer|nil
function ToItemAmount(value)
    local amount = math.tointeger(tonumber(value))
    if amount and amount >= 1 then return amount end
    return nil
end

-- Handlers

AddEventHandler('playerDropped', function()
    local src = source
    for _, inv in pairs(Inventories) do
        if inv.isOpen == src then
            inv.isOpen = false
        end
    end
    for _, drop in pairs(Drops) do
        if drop.isOpen == src then
            drop.isOpen = false
        end
    end
    InventoryViewers[src] = nil
    for targetId, viewer in pairs(InventoryViewers) do
        if viewer == src then
            InventoryViewers[targetId] = nil
        end
    end
end)

AddEventHandler('txAdmin:events:serverShuttingDown', function()
    for inventory, data in pairs(Inventories) do
        if data.isOpen then
            SaveInventoryItems(inventory)
        end
    end
end)

RegisterNetEvent('Vanta:Server:UpdateObject', function()
    if source ~= '' then return end
    Core = exports['vanta-core']:GetCoreObject()
end)

AddEventHandler('Vanta:Server:PlayerLoaded', function(Player)
    Core.Functions.AddPlayerMethod(Player.PlayerData.source, 'AddItem', function(item, amount, slot, info, reason)
        return AddItem(Player.PlayerData.source, item, amount, slot, info, reason)
    end)

    Core.Functions.AddPlayerMethod(Player.PlayerData.source, 'RemoveItem', function(item, amount, slot, reason)
        return RemoveItem(Player.PlayerData.source, item, amount, slot, reason)
    end)

    Core.Functions.AddPlayerMethod(Player.PlayerData.source, 'GetItemBySlot', function(slot)
        return GetItemBySlot(Player.PlayerData.source, slot)
    end)

    Core.Functions.AddPlayerMethod(Player.PlayerData.source, 'GetItemByName', function(item)
        return GetItemByName(Player.PlayerData.source, item)
    end)

    Core.Functions.AddPlayerMethod(Player.PlayerData.source, 'GetItemsByName', function(item)
        return GetItemsByName(Player.PlayerData.source, item)
    end)

    Core.Functions.AddPlayerMethod(Player.PlayerData.source, 'ClearInventory', function(filterItems)
        ClearInventory(Player.PlayerData.source, filterItems)
    end)

    Core.Functions.AddPlayerMethod(Player.PlayerData.source, 'SetInventory', function(items)
        SetInventory(Player.PlayerData.source, items)
    end)
end)

AddEventHandler('onResourceStart', function(resourceName)
    if resourceName ~= GetCurrentResourceName() then return end
    local Players = Core.Functions.GetQBPlayers()
    for k in pairs(Players) do
        Core.Functions.AddPlayerMethod(k, 'AddItem', function(item, amount, slot, info, reason)
            return AddItem(k, item, amount, slot, info, reason)
        end)

        Core.Functions.AddPlayerMethod(k, 'RemoveItem', function(item, amount, slot, reason)
            return RemoveItem(k, item, amount, slot, reason)
        end)

        Core.Functions.AddPlayerMethod(k, 'GetItemBySlot', function(slot)
            return GetItemBySlot(k, slot)
        end)

        Core.Functions.AddPlayerMethod(k, 'GetItemByName', function(item)
            return GetItemByName(k, item)
        end)

        Core.Functions.AddPlayerMethod(k, 'GetItemsByName', function(item)
            return GetItemsByName(k, item)
        end)

        Core.Functions.AddPlayerMethod(k, 'ClearInventory', function(filterItems)
            ClearInventory(k, filterItems)
        end)

        Core.Functions.AddPlayerMethod(k, 'SetInventory', function(items)
            SetInventory(k, items)
        end)

        Player(k).state.inv_busy = false
    end
end)

AddEventHandler('onResourceStop', function(resourceName)
    if resourceName == GetCurrentResourceName() then
        for inventory, data in pairs(Inventories) do
            if data.isOpen then
                SaveInventoryItems(inventory)
            end
        end
    end

    for _, eventData in pairs(Events) do
        for i = 1, #eventData.hooks do
            if eventData.hooks[i] and eventData.hooks[i].resource == resourceName then
                eventData.hooks[i] = false
            end
        end

        for i = 1, #eventData.listeners do
            if eventData.listeners[i] and eventData.listeners[i].resource == resourceName then
                eventData.listeners[i]= false
            end
        end
    end
end)

-- Functions

--- Writes an inventory's items to the database.
--- @param identifier string The identifier of the inventory.
function SaveInventoryItems(identifier)
    local inventory = Inventories[identifier]
    if not inventory then return end
    local items = json.encode(inventory.items)
    MySQL.prepare('INSERT INTO inventories (identifier, items) VALUES (?, ?) ON DUPLICATE KEY UPDATE items = ?', { identifier, items, items })
end

function checkWeapon(source, item)
    local currentWeapon = item
    local ped = GetPlayerPed(source)
    local weapon = GetSelectedPedWeapon(ped)
    local weaponInfo = Core.Shared.Weapons[weapon]
    local info = {}

    if type(item) == 'table' then
        currentWeapon = item.name
        info = item.info or {}
    end

    if weaponInfo and weaponInfo.name == currentWeapon then
        RemoveWeaponFromPed(ped, weapon)
        TriggerClientEvent('qb-weapons:client:UseWeapon', source, { name = currentWeapon, info = info }, false)
    end
end

-- Events

RegisterInventoryEvent('vanta-inventory:server:openVending', function()
    local src = source
    local Player = Core.Functions.GetPlayer(src)
    if not Player then return end
    -- Each player gets their own vending shop at their own (server-side) position. It used to be one shared
    -- shop placed wherever the client said, which let anyone buy from it anywhere.
    local shopName = 'vending-' .. src
    CreateShop({
        name = shopName,
        label = 'Vending Machine',
        coords = GetEntityCoords(GetPlayerPed(src)),
        slots = #Config.VendingItems,
        items = Config.VendingItems
    })
    OpenShop(src, shopName)
end)

RegisterInventoryEvent('vanta-inventory:server:closeInventory', function(inventory)
    local src = source
    local QBPlayer = Core.Functions.GetPlayer(src)
    if not QBPlayer then return end
    Player(source).state.inv_busy = false
    if type(inventory) ~= 'string' then return end
    if inventory:find('shop%-') then return end
    -- Only the player who has an inventory open may close it. Closing someone else's let a second player
    -- open the same stash or drop at the same time.
    if inventory:find('^otherplayer%-') then
        local targetId = tonumber(inventory:match('^otherplayer%-(.+)'))
        if not targetId or InventoryViewers[targetId] ~= src then return end
        InventoryViewers[targetId] = nil
        Player(targetId).state.inv_busy = false
        return
    end
    if Drops[inventory] then
        if Drops[inventory].isOpen ~= src then return end
        Drops[inventory].isOpen = false
        if #Drops[inventory].items == 0 and not Drops[inventory].isOpen then -- if no listeed items in the drop on close
            TriggerClientEvent('vanta-inventory:client:removeDropTarget', -1, Drops[inventory].entityId)
            Wait(500)
            local entity = NetworkGetEntityFromNetworkId(Drops[inventory].entityId)
            if DoesEntityExist(entity) then DeleteEntity(entity) end
            Drops[inventory] = nil
        end
        return
    end
    if not Inventories[inventory] or Inventories[inventory].isOpen ~= src then return end
    Inventories[inventory].isOpen = false
    SaveInventoryItems(inventory)
end)

RegisterInventoryEvent('vanta-inventory:server:useItem', function(item)
    local src = source
    if type(item) ~= 'table' then return end
    local itemData = GetItemBySlot(src, item.slot)
    if not itemData or (tonumber(itemData.amount) or 0) < 1 then return end
    local itemInfo = Core.Shared.Items[itemData.name]
    if itemData.type == 'weapon' then
        local hookData = buildHookData('ItemUsed', source, exports['vanta-core']:GetPlayer(source), itemData)
        if TriggerHook('ItemUsed', itemData.type, hookData) == false then return end -- the server's item type, not the client's
        TriggerClientEvent('qb-weapons:client:UseWeapon', src, itemData, itemData.info.quality and itemData.info.quality > 0)
        TriggerClientEvent('vanta-inventory:client:ItemBox', src, itemInfo, 'use')
        TriggerListener('ItemUsed', item.type, hookData)
    elseif itemData.name == 'id_card' then
        if UseItem(itemData.name, src, itemData) == false then return end
        TriggerClientEvent('vanta-inventory:client:ItemBox', source, itemInfo, 'use')
        local playerPed = GetPlayerPed(src)
        local playerCoords = GetEntityCoords(playerPed)
        local players = Core.Functions.GetPlayers()
        local info = itemData.info or item.info or {}
        local gender = info.gender == 0 and 'Male' or 'Female'
        for _, v in pairs(players) do
            local targetPed = GetPlayerPed(v)
            local dist = #(playerCoords - GetEntityCoords(targetPed))
            if dist < 3.0 then
                TriggerClientEvent('chat:addMessage', v, {
                    template = '<div class="chat-message advert" style="background: linear-gradient(to right, rgba(5, 5, 5, 0.6), #74807c); display: flex;"><div style="margin-right: 10px;"><i class="far fa-id-card" style="height: 100%;"></i><strong> {0}</strong><br> <strong>Civ ID:</strong> {1} <br><strong>First Name:</strong> {2} <br><strong>Last Name:</strong> {3} <br><strong>Birthdate:</strong> {4} <br><strong>Gender:</strong> {5} <br><strong>Nationality:</strong> {6}</div></div>',
                    args = {
                        'ID Card',
                        info.citizenid,
                        info.firstname,
                        info.lastname,
                        info.birthdate,
                        gender,
                        info.nationality
                    }
                })
            end
        end
    elseif itemData.name == 'driver_license' then
        if UseItem(itemData.name, src, itemData) == false then return end
        TriggerClientEvent('vanta-inventory:client:ItemBox', src, itemInfo, 'use')
        local playerPed = GetPlayerPed(src)
        local playerCoords = GetEntityCoords(playerPed)
        local players = Core.Functions.GetPlayers()
        local info = itemData.info or item.info or {}
        for _, v in pairs(players) do
            local targetPed = GetPlayerPed(v)
            local dist = #(playerCoords - GetEntityCoords(targetPed))
            if dist < 3.0 then
                TriggerClientEvent('chat:addMessage', v, {
                    template = '<div class="chat-message advert" style="background: linear-gradient(to right, rgba(5, 5, 5, 0.6), #657175); display: flex;"><div style="margin-right: 10px;"><i class="far fa-id-card" style="height: 100%;"></i><strong> {0}</strong><br> <strong>First Name:</strong> {1} <br><strong>Last Name:</strong> {2} <br><strong>Birth Date:</strong> {3} <br><strong>Licenses:</strong> {4}</div></div>',
                    args = {
                        'Drivers License',
                        info.firstname,
                        info.lastname,
                        info.birthdate,
                        info.type
                    }
                }
                )
            end
        end
    else
        if UseItem(itemData.name, src, itemData) == false then return end
        TriggerClientEvent('vanta-inventory:client:ItemBox', src, itemInfo, 'use')
    end
end)

RegisterInventoryEvent('vanta-inventory:server:openDrop', function(dropId)
    local src = source
    local Player = Core.Functions.GetPlayer(src)
    if not Player then return end
    local playerPed = GetPlayerPed(src)
    local playerCoords = GetEntityCoords(playerPed)
    local drop = Drops[dropId]
    if not drop then return end
    if drop.isOpen or drop.heldBy then return end -- a bag someone is carrying can't be opened
    local distance = #(playerCoords - drop.coords)
    if distance > 2.5 then return end
    local formattedInventory = {
        name = dropId,
        label = dropId,
        maxweight = drop.maxweight,
        slots = drop.slots,
        inventory = drop.items
    }
    drop.isOpen = src
    TriggerClientEvent('vanta-inventory:client:openInventory', source, Player.PlayerData.items, formattedInventory)
end)

-- Carrying a bag: the player picks it up where it lies, and only they can put it down again, where they
-- stand. updateDrop used to accept any drop id and any coordinates from any client, so a player could
-- pull any drop on the map to themselves and open it.
RegisterInventoryEvent('vanta-inventory:server:pickupDrop', function(dropId)
    local src = source
    local drop = type(dropId) == 'string' and Drops[dropId]
    if not drop or drop.isOpen or drop.heldBy then return end
    if #(GetEntityCoords(GetPlayerPed(src)) - drop.coords) > 3.0 then return end
    drop.heldBy = src
end)

RegisterInventoryEvent('vanta-inventory:server:updateDrop', function(dropId)
    local src = source
    local drop = type(dropId) == 'string' and Drops[dropId]
    if not drop or drop.heldBy ~= src then return end
    drop.heldBy = nil
    drop.coords = GetEntityCoords(GetPlayerPed(src))
    local entity = NetworkGetEntityFromNetworkId(drop.entityId)
    if DoesEntityExist(entity) then
        SetEntityRoutingBucket(entity, GetPlayerRoutingBucket(src))
    end
end)

-- Picking up snow gives a snowball. Any client could send 'add' as often as it liked; now a player can
-- hold at most Config.MaxSnowballs and gets at most one every second.
local lastSnowball = {}
RegisterInventoryEvent('vanta-inventory:server:snowball', function(action)
    local src = source
    if action == 'add' then
        local now = GetGameTimer()
        if lastSnowball[src] and now - lastSnowball[src] < 1000 then return end
        lastSnowball[src] = now
        if GetItemCount(src, 'weapon_snowball') >= (Config.MaxSnowballs or 10) then return end
        AddItem(src, 'weapon_snowball', 1, false, false, 'vanta-inventory:server:snowball')
    elseif action == 'remove' then
        RemoveItem(src, 'weapon_snowball', 1, false, 'vanta-inventory:server:snowball')
    end
end)

AddEventHandler('playerDropped', function()
    local src = source
    lastSnowball[src] = nil
    for _, drop in pairs(Drops) do
        if drop.heldBy == src then drop.heldBy = nil end
    end
end)

-- Callbacks

-- Where the drops are, so clients can add targets to the bags. Contents stay on the server: this used to
-- send every drop's items to whoever asked.
Core.Functions.CreateCallback('vanta-inventory:server:GetCurrentDrops', function(_, cb)
    local list = {}
    for id, drop in pairs(Drops) do
        list[id] = { entityId = drop.entityId }
    end
    cb(list)
end)

Core.Functions.CreateCallback('vanta-inventory:server:createDrop', function(source, cb, item)
    local src = source
    local Player = Core.Functions.GetPlayer(src)
    if not Player or type(item) ~= 'table' then
        cb(false)
        return
    end
    local fromSlot, amount = tonumber(item.fromSlot), ToItemAmount(item.amount)
    -- The bag gets the server's copy of the item. It used to store the client's copy, so a player could
    -- drop an item with made-up details (an ID card's name, a weapon's serial) and pick it back up.
    local slotItem = fromSlot and GetItemBySlot(src, fromSlot)
    if not amount or not slotItem or slotItem.name ~= item.name or slotItem.amount < amount then
        cb(false)
        return
    end
    item = slotItem
    item.amount = amount
    item.slot = 1
    local playerPed = GetPlayerPed(src)
    local playerCoords = GetEntityCoords(playerPed)
    local hookData = buildHookData('ItemDropped', src, Player, playerCoords, fromSlot, amount)
    if not hookData.item then cb(false) return end
    if TriggerHook('ItemDropped', hookData.item.type, hookData) == false then cb(false) return end
    if RemoveItem(src, item.name, amount, fromSlot, 'dropped item') then
        if item.type == 'weapon' then checkWeapon(src, item) end
        TaskPlayAnim(playerPed, 'pickup_object', 'pickup_low', 8.0, -8.0, 2000, 0, 0, false, false, false)
        local bag = CreateObjectNoOffset(Config.ItemDropObject, playerCoords.x + 0.5, playerCoords.y + 0.5, playerCoords.z, true, true, false)
        SetEntityRoutingBucket(bag, GetPlayerRoutingBucket(src))
        local dropId = NetworkGetNetworkIdFromEntity(bag)
        local newDropId = 'drop-' .. dropId
        local itemsTable = setmetatable({ item }, {
            __len = function(t)
                local length = 0
                for _ in pairs(t) do length += 1 end
                return length
            end
        })
        hookData.dropId = newDropId
        hookData.netId = dropId
        if not Drops[newDropId] then
            Drops[newDropId] = {
                name = newDropId,
                label = 'Drop',
                items = itemsTable,
                entityId = dropId,
                createdTime = os.time(),
                coords = playerCoords,
                maxweight = Config.DropSize.maxweight,
                slots = Config.DropSize.slots,
                isOpen = src
            }
            TriggerClientEvent('vanta-inventory:client:setupDropTarget', -1, dropId)
        else
            table.insert(Drops[newDropId].items, item)
        end
        RefreshInventorySnapshot(hookData, 'sourceInventory', src)
        TriggerListener('ItemDropped', hookData.item.type, hookData)
        cb(dropId)
    else
        cb(false)
    end
end)

Core.Functions.CreateCallback('vanta-inventory:server:attemptPurchase', function(source, cb, data)
    local itemInfo = data.item
    if type(data) ~= 'table' or type(data.item) ~= 'table' or type(data.shop) ~= 'string' then cb(false) return end
    local amount = ToItemAmount(data.amount) -- used to accept 0, fractions and anything non-negative
    local shop = string.gsub(data.shop, 'shop%-', '')
    local Player = Core.Functions.GetPlayer(source)

    if not amount or not Player then
        cb(false)
        return
    end

    local shopInfo = RegisteredShops[shop]
    local shopItem = shopInfo and shopInfo.items[tonumber(itemInfo.slot)]
    if not shopItem then
        cb(false)
        return
    end

    local playerPed = GetPlayerPed(source)
    local playerCoords = GetEntityCoords(playerPed)
    if shopInfo.coords then
        local shopCoords = vector3(shopInfo.coords.x, shopInfo.coords.y, shopInfo.coords.z)
        if #(playerCoords - shopCoords) > 10 then
            cb(false)
            return
        end
    end

    if shopItem.name ~= itemInfo.name then -- Check if item name passed is the same as the item in that slot
        cb(false)
        return
    end

    if amount > shopItem.amount or shopItem.amount <= 0 then
        TriggerClientEvent('Vanta:Notify', source, Lang:t('notify.notenoughstock'), 'error')
        cb(false)
        return
    end

    if not CanAddItem(source, itemInfo.name, amount) then
        TriggerClientEvent('Vanta:Notify', source, Lang:t('notify.canthold'), 'error')
        cb(false)
        return
    end

    local price = shopItem.price * amount
    if Player.PlayerData.money.cash >= price then
        local shopType = GetInventoryType(shop)
        local hookData = buildHookData('ItemBought', shopType, shop, shopItem.slot, amount, source)
        if TriggerHook('ItemBought', shopType, hookData) == false then cb(false) return end
        -- Only hand over the item once the money is actually taken
        if not Player.Functions.RemoveMoney('cash', price, 'shop-purchase') then cb(false) return end
        -- The shop's own item details, not the client's (which could be made up)
        AddItem(source, shopItem.name, amount, nil, shopItem.info, 'shop-purchase')
        shopItem.amount -= amount
        TriggerEvent('qb-shops:server:UpdateShopItems', shop, itemInfo, amount)
        TriggerListener('ItemBought', shopType, hookData)
        cb(true)
    else
        TriggerClientEvent('Vanta:Notify', source, Lang:t('notify.notencash'), 'error')
        cb(false)
    end
end)

Core.Functions.CreateCallback('vanta-inventory:server:giveItem', function(source, cb, target, item, amount, slot, info)
    local player = Core.Functions.GetPlayer(source)
    if not player or player.PlayerData.metadata['isdead'] or player.PlayerData.metadata['inlaststand'] or player.PlayerData.metadata['ishandcuffed'] then
        cb(false)
        return
    end
    local playerPed = GetPlayerPed(source)

    local Target = Core.Functions.GetPlayer(target)
    if not Target or Target.PlayerData.metadata['isdead'] or Target.PlayerData.metadata['inlaststand'] or Target.PlayerData.metadata['ishandcuffed'] then
        cb(false)
        return
    end
    local targetPed = GetPlayerPed(target)

    local pCoords = GetEntityCoords(playerPed)
    local tCoords = GetEntityCoords(targetPed)
    if #(pCoords - tCoords) > 5 then
        cb(false)
        return
    end

    local itemInfo = type(item) == 'string' and Core.Shared.Items[item:lower()]
    if not itemInfo then
        cb(false)
        return
    end
    item = itemInfo.name

    -- The slot being given from, checked on the server. The amount used to be checked against the
    -- first stack of the item while a different slot was emptied, and the item's details (`info`)
    -- were taken from the client.
    local slotItem = slot and GetItemBySlot(source, slot) or GetItemByName(source, item)
    local giveAmount = ToItemAmount(amount)
    if not slotItem or slotItem.name ~= item or not giveAmount or giveAmount > slotItem.amount then
        cb(false)
        return
    end
    slot = slotItem.slot
    info = slotItem.info

    local hookData = buildHookData('ItemMoved', 'player', 'player', source, target, slot, nil, giveAmount, player, Target)
    if TriggerHook('ItemMoved', 'given', hookData) == false then cb(false) return end

    if not CanAddItem(target, item, giveAmount) then
        TriggerClientEvent('Vanta:Notify', source, Lang:t('notify.canthold'), 'error')
        cb(false)
        return
    end

    local removeItem = RemoveItem(source, item, giveAmount, slot, 'Item given to ID #' .. target)
    if not removeItem then
        cb(false)
        return
    end

    local giveItem = AddItem(target, item, giveAmount, false, info, 'Item given from ID #' .. source)
    if not giveItem then
        -- put it back rather than lose it
        AddItem(source, item, giveAmount, slot, info, 'give failed, returned', true)
        cb(false)
        return
    end

    if itemInfo.type == 'weapon' then checkWeapon(source, item) end
    TriggerClientEvent('vanta-inventory:client:giveAnim', source)
    TriggerClientEvent('vanta-inventory:client:ItemBox', source, itemInfo, 'remove', giveAmount)
    TriggerClientEvent('vanta-inventory:client:giveAnim', target)
    TriggerClientEvent('vanta-inventory:client:ItemBox', target, itemInfo, 'add', giveAmount)
    if Player(target).state.inv_busy then TriggerClientEvent('vanta-inventory:client:updateInventory', target) end
    RefreshInventorySnapshot(hookData, 'fromInventory', source)
    RefreshInventorySnapshot(hookData, 'toInventory', target)
    TriggerListener('ItemMoved', 'given', hookData)
    cb(true)
end)

-- Item move logic

local function getItem(inventoryId, src, slot)
    local items = {}
    if inventoryId == 'player' then
        local Player = Core.Functions.GetPlayer(src)
        if Player and Player.PlayerData.items then
            items = Player.PlayerData.items
        end
    elseif inventoryId:find('^otherplayer%-') then
        local targetId = tonumber(inventoryId:match('^otherplayer%-(.+)'))
        local targetPlayer = Core.Functions.GetPlayer(targetId)
        if targetPlayer and targetPlayer.PlayerData.items then
            items = targetPlayer.PlayerData.items
        end
    elseif inventoryId:find('^drop%-') then
        if Drops[inventoryId] and Drops[inventoryId]['items'] then
            items = Drops[inventoryId]['items']
        end
    else
        if Inventories[inventoryId] and Inventories[inventoryId]['items'] then
            items = Inventories[inventoryId]['items']
        end
    end

    for _, item in pairs(items) do
        if item.slot == slot then
            return item
        end
    end
    return nil
end

--- @param inventoryId string The inventory the client named.
--- @param src number The player's server ID.
--- @return boolean
local function isOpenFor(inventoryId, src)
    if inventoryId == 'player' then
        return true
    elseif inventoryId:find('^otherplayer%-') then
        local targetId = tonumber(inventoryId:match('^otherplayer%-(.+)'))
        return targetId ~= nil and InventoryViewers[targetId] == src
    elseif inventoryId:find('^drop%-') then
        return Drops[inventoryId] ~= nil and Drops[inventoryId].isOpen == src
    else
        return Inventories[inventoryId] ~= nil and Inventories[inventoryId].isOpen == src
    end
end

local function getIdentifier(inventoryId, src)
    if inventoryId == 'player' then
        return src
    elseif inventoryId:find('^otherplayer%-') then
        return tonumber(inventoryId:match('^otherplayer%-(.+)'))
    else
        return inventoryId
    end
end

RegisterInventoryEvent('vanta-inventory:server:SetInventoryData', function(fromInventory, toInventory, fromSlot, toSlot, fromAmount, toAmount)
    if type(fromInventory) ~= 'string' or type(toInventory) ~= 'string' then return end
    if toInventory:find('shop%-') then return end
    local src = source
    local Player = Core.Functions.GetPlayer(src)
    if not Player then return end

    fromSlot, toSlot = math.tointeger(tonumber(fromSlot)), math.tointeger(tonumber(toSlot))
    -- toAmount (how many to move) must be a whole number of at least 1: moving 0 used to leave a 0-amount
    -- item behind that still counted as owned. fromAmount is ignored: the page sends what it expects to be
    -- left in the source slot (0 for a whole stack), and the server uses its own count instead.
    toAmount = ToItemAmount(toAmount)
    if not fromSlot or not toSlot or not toAmount then return end
    if not isOpenFor(fromInventory, src) or not isOpenFor(toInventory, src) then return end

    local fromItem = getItem(fromInventory, src, fromSlot)
    local toItem = getItem(toInventory, src, toSlot)
    if not fromItem then return end
    if toAmount > fromItem.amount then return end
    if fromInventory == 'player' and toInventory ~= 'player' then checkWeapon(src, fromItem) end

    local fromId = getIdentifier(fromInventory, src)
    local toId = getIdentifier(toInventory, src)

    local hookData = buildHookData('ItemMoved', fromInventory, toInventory, fromId, toId, fromSlot, toSlot, toAmount, Player)
    local function refuse()
        TriggerClientEvent('vanta-inventory:client:updateInventory', src, fromInventory, toInventory, hookData.fromInventory?.items, hookData.toInventory?.items, fromSlot)
    end
    -- Put items back where they came from when a later step fails, instead of losing them
    local function restore(id, item, amount, slot)
        AddItem(id, item.name, amount, slot, item.info, 'move failed, returned', true)
    end

    -- Unique items never stack: "stacking" one onto another overwrote the one already in the slot
    local canStack = toItem and fromItem.name == toItem.name and not fromItem.unique and not toItem.unique
    local moveType, succeeded

    if canStack then
        moveType = 'stacked'
        if TriggerHook('ItemMoved', moveType, hookData) == false then return refuse() end
        if RemoveItem(fromId, fromItem.name, toAmount, fromSlot, 'stacked item', true) then
            succeeded = AddItem(toId, toItem.name, toAmount, toSlot, toItem.info, 'stacked item', true)
            if not succeeded then restore(fromId, fromItem, toAmount, fromSlot) end
        end
    elseif not toItem and toAmount < fromItem.amount then
        moveType = 'split'
        if TriggerHook('ItemMoved', moveType, hookData) == false then return refuse() end
        if RemoveItem(fromId, fromItem.name, toAmount, fromSlot, 'split item', true) then
            succeeded = AddItem(toId, fromItem.name, toAmount, toSlot, fromItem.info, 'split item', true)
            if not succeeded then restore(fromId, fromItem, toAmount, fromSlot) end
        end
    elseif toItem then
        moveType = 'swapped'
        local fromItemAmount, toItemAmount = fromItem.amount, toItem.amount
        if TriggerHook('ItemMoved', moveType, hookData) == false then return refuse() end
        if RemoveItem(fromId, fromItem.name, fromItemAmount, fromSlot, 'swapped item', true) then
            if RemoveItem(toId, toItem.name, toItemAmount, toSlot, 'swapped item', true) then
                local fromAdded = AddItem(toId, fromItem.name, fromItemAmount, toSlot, fromItem.info, 'swapped item', true)
                local toAdded = fromAdded and AddItem(fromId, toItem.name, toItemAmount, fromSlot, toItem.info, 'swapped item', true)
                succeeded = fromAdded and toAdded
                if not succeeded then
                    if fromAdded then RemoveItem(toId, fromItem.name, fromItemAmount, toSlot, 'swap undone', true) end
                    restore(toId, toItem, toItemAmount, toSlot)
                    restore(fromId, fromItem, fromItemAmount, fromSlot)
                end
            else
                restore(fromId, fromItem, fromItemAmount, fromSlot)
            end
        end
    else
        moveType = 'moved'
        if TriggerHook('ItemMoved', moveType, hookData) == false then return refuse() end
        if RemoveItem(fromId, fromItem.name, toAmount, fromSlot, 'moved item', true) then
            succeeded = AddItem(toId, fromItem.name, toAmount, toSlot, fromItem.info, 'moved item', true)
            if not succeeded then restore(fromId, fromItem, toAmount, fromSlot) end
        end
    end

    if succeeded then
        RefreshInventorySnapshot(hookData, 'fromInventory', fromId)
        RefreshInventorySnapshot(hookData, 'toInventory', toId)
        TriggerListener('ItemMoved', moveType, hookData)
    else
        refuse() -- resync the client's view with what actually happened
    end
end)
