-- Commands

Core.Commands.Add('giveitem', 'Give An Item (Admin Only)', { { name = 'id', help = 'Player ID' }, { name = 'item', help = 'Name of the item (not a label)' }, { name = 'amount', help = 'Amount of items' } }, false, function(source, args)
    local id = tonumber(args[1])
    local player = exports['vanta-core']:GetPlayer(id)
    local amount = tonumber(args[3]) or 1
    local itemData = Core.Shared.Items[tostring(args[2]):lower()]
    if player then
        if itemData then
            -- check iteminfo
            local info = {}
            if itemData['name'] == 'id_card' then
                info.citizenid = player.PlayerData.citizenid
                info.firstname = player.PlayerData.charinfo.firstname
                info.lastname = player.PlayerData.charinfo.lastname
                info.birthdate = player.PlayerData.charinfo.birthdate
                info.gender = player.PlayerData.charinfo.gender
                info.nationality = player.PlayerData.charinfo.nationality
            elseif itemData['name'] == 'driver_license' then
                info.firstname = player.PlayerData.charinfo.firstname
                info.lastname = player.PlayerData.charinfo.lastname
                info.birthdate = player.PlayerData.charinfo.birthdate
                info.type = 'Class C Driver License'
            elseif itemData['type'] == 'weapon' then
                amount = 1
                info.serie = tostring(Core.Shared.RandomInt(2) .. Core.Shared.RandomStr(3) .. Core.Shared.RandomInt(1) .. Core.Shared.RandomStr(2) .. Core.Shared.RandomInt(3) .. Core.Shared.RandomStr(4))
                info.quality = 100
            elseif itemData['name'] == 'harness' then
                info.uses = 20
            elseif itemData['name'] == 'markedbills' then
                info.worth = math.random(5000, 10000)
            elseif itemData['name'] == 'printerdocument' then
                info.url = 'https://cdn.discordapp.com/attachments/870094209783308299/870104331142189126/Logo_-_Display_Picture_-_Stylized_-_Red.png'
            end

            if AddItem(id, itemData['name'], amount, false, info, 'give item command') then
                Core.Functions.Notify(source, Lang:t('notify.yhg') .. GetPlayerName(id) .. ' ' .. amount .. ' ' .. itemData['name'] .. '', 'success')
                TriggerClientEvent('vanta-inventory:client:ItemBox', id, itemData, 'add', amount)
                if Player(id).state.inv_busy then TriggerClientEvent('vanta-inventory:client:updateInventory', id) end
            else
                Core.Functions.Notify(source, Lang:t('notify.cgitem'), 'error')
            end
        else
            Core.Functions.Notify(source, Lang:t('notify.idne'), 'error')
        end
    else
        Core.Functions.Notify(source, Lang:t('notify.pdne'), 'error')
    end
end, 'admin')

Core.Commands.Add('randomitems', 'Receive random items', {}, false, function(source)
    local player = exports['vanta-core']:GetPlayer(source)
    local playerInventory = player.PlayerData.items
    local filteredItems = {}
    for k, v in pairs(Core.Shared.Items) do
        if Core.Shared.Items[k]['type'] ~= 'weapon' then
            filteredItems[#filteredItems + 1] = v
        end
    end
    for _ = 1, 10, 1 do
        local randitem = filteredItems[math.random(1, #filteredItems)]
        local amount = math.random(1, 10)
        if randitem['unique'] then
            amount = 1
        end
        local emptySlot = nil
        for i = 1, Config.MaxSlots do
            if not playerInventory[i] then
                emptySlot = i
                break
            end
        end
        if emptySlot then
            if AddItem(source, randitem.name, amount, emptySlot, false, 'random items command') then
                TriggerClientEvent('vanta-inventory:client:ItemBox', source, Core.Shared.Items[randitem.name], 'add')
                player = exports['vanta-core']:GetPlayer(source)
                playerInventory = player.PlayerData.items
                if Player(source).state.inv_busy then TriggerClientEvent('vanta-inventory:client:updateInventory', source) end
            end
            Wait(1000)
        end
    end
end, 'god')

Core.Commands.Add('clearinv', 'Clear Inventory (Admin Only)', { { name = 'id', help = 'Player ID' } }, false, function(source, args)
    local id = tonumber(args[1])
    if not id then
        ClearInventory(source)
        return
    end
    ClearInventory(id)
end, 'admin')

--- The glovebox or trunk inventory name for a vehicle the player is really at, or nil.
--- Glovebox: the player must be inside the vehicle. Trunk: within 6 m of it, and it must be unlocked.
--- @param source number
--- @param kind 'glovebox'|'trunk'
--- @param netId number
--- @return string|nil
function OpenableVehicleStorage(source, kind, netId)
    if kind ~= 'glovebox' and kind ~= 'trunk' then return nil end
    netId = tonumber(netId)
    if not netId then return nil end
    local vehicle = NetworkGetEntityFromNetworkId(netId)
    if not vehicle or vehicle == 0 or not DoesEntityExist(vehicle) or GetEntityType(vehicle) ~= 2 then return nil end
    local ped = GetPlayerPed(source)
    if kind == 'glovebox' then
        if GetVehiclePedIsIn(ped, false) ~= vehicle then return nil end
    else
        if #(GetEntityCoords(ped) - GetEntityCoords(vehicle)) > 6.0 then return nil end
        if GetVehicleDoorLockStatus(vehicle) >= 2 then return nil end
    end
    local plate = GetVehicleNumberPlateText(vehicle)
    if not plate or plate == '' then return nil end
    return kind .. '-' .. plate
end

-- Keybindings

RegisterCommand('closeInv', function(source)
    CloseInventory(source)
end, false)

RegisterCommand('hotbar', function(source)
    if Player(source).state.inv_busy then return end
    local QBPlayer = exports['vanta-core']:GetPlayer(source)
    if not QBPlayer then return end
    if not QBPlayer or QBPlayer.PlayerData.metadata['isdead'] or QBPlayer.PlayerData.metadata['inlaststand'] or QBPlayer.PlayerData.metadata['ishandcuffed'] then return end
    local hotbarItems = {
        QBPlayer.PlayerData.items[1],
        QBPlayer.PlayerData.items[2],
        QBPlayer.PlayerData.items[3],
        QBPlayer.PlayerData.items[4],
        QBPlayer.PlayerData.items[5],
    }
    TriggerClientEvent('vanta-inventory:client:hotbar', source, hotbarItems)
end, false)

RegisterCommand('inventory', function(source)
    if Player(source).state.inv_busy then return end
    local QBPlayer = exports['vanta-core']:GetPlayer(source)
    if not QBPlayer then return end
    if not QBPlayer or QBPlayer.PlayerData.metadata['isdead'] or QBPlayer.PlayerData.metadata['inlaststand'] or QBPlayer.PlayerData.metadata['ishandcuffed'] then return end
    -- The client says which vehicle it means; the server checks the player is really at it and builds the
    -- inventory name from the plate itself. The client used to send the inventory name, so a modified
    -- client could open any stash in the game (evidence lockers, other players' house stashes) from anywhere.
    Core.Functions.TriggerClientCallback('vanta-inventory:client:vehicleCheck', source, function(kind, netId, class)
        local storage = OpenableVehicleStorage(source, kind, netId)
        if not storage then return OpenInventory(source) end
        class = math.tointeger(tonumber(class)) -- vehicle class only sets capacity; unknown classes use the default
        local sizes = VehicleStorage[class] or VehicleStorage.default
        if kind == 'trunk' then
            OpenInventory(source, storage, { slots = sizes.trunkSlots or VehicleStorage.default.trunkSlots, maxweight = sizes.trunkWeight or VehicleStorage.default.trunkWeight })
        else
            OpenInventory(source, storage, { slots = sizes.gloveboxSlots or VehicleStorage.default.gloveboxSlots, maxweight = sizes.gloveboxWeight or VehicleStorage.default.gloveboxWeight })
        end
    end)
end, false)
