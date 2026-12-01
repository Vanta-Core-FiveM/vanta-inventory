-- Functions

local function IsBackEngine(vehModel)
    return BackEngineVehicles[vehModel]
end

local function OpenTrunk(vehicle)
    local animDict = 'amb@prop_human_bum_bin@idle_b'
    Core.Functions.RequestAnimDict(animDict)
    TaskPlayAnim(PlayerPedId(), animDict, 'idle_d', 4.0, 4.0, -1, 50, 0, false, false, false)
    if IsBackEngine(GetEntityModel(vehicle)) then
        SetVehicleDoorOpen(vehicle, 4, false, false)
    else
        SetVehicleDoorOpen(vehicle, 5, false, false)
    end
end

function CloseTrunk()
    local vehicle, distance = Core.Functions.GetClosestVehicle()
    if vehicle == 0 or distance > 5 then return end
    local animDict = 'amb@prop_human_bum_bin@idle_b'
    Core.Functions.RequestAnimDict(animDict)
    TaskPlayAnim(PlayerPedId(), animDict, 'exit', 4.0, 4.0, -1, 50, 0, false, false, false)
    if IsBackEngine(GetEntityModel(vehicle)) then
        SetVehicleDoorShut(vehicle, 4, false)
    else
        SetVehicleDoorShut(vehicle, 5, false)
    end
end

-- Callbacks

Core.Functions.CreateClientCallback('vanta-inventory:client:vehicleCheck', function(cb)
    local ped = PlayerPedId()

    -- Glovebox
    -- Answers with the kind of storage and the vehicle's network id; the server checks both and builds the
    -- inventory name itself.
    local inVehicle = GetVehiclePedIsIn(ped, false)
    if inVehicle ~= 0 then
        cb('glovebox', NetworkGetNetworkIdFromEntity(inVehicle), GetVehicleClass(inVehicle))
        return
    end

    -- Trunk
    local vehicle, distance = Core.Functions.GetClosestVehicle()
    if vehicle ~= 0 and distance < 5 then
        local pos = GetEntityCoords(ped)
        local dimensionMin, dimensionMax = GetModelDimensions(GetEntityModel(vehicle))
        local trunkpos = GetOffsetFromEntityInWorldCoords(vehicle, 0.0, (dimensionMin.y), 0.0)
        if BackEngineVehicles[GetEntityModel(vehicle)] then trunkpos = GetOffsetFromEntityInWorldCoords(vehicle, 0.0, (dimensionMax.y), 0.0) end
        if #(pos - trunkpos) < 1.5 then
            if GetVehicleDoorLockStatus(vehicle) < 2 then
                OpenTrunk(vehicle)
                cb('trunk', NetworkGetNetworkIdFromEntity(vehicle), GetVehicleClass(vehicle))
                return
            else
                Core.Functions.Notify(Lang:t('notify.vlocked'), 'error')
                cb(nil) -- answer so the server isn't left waiting
                return
            end
        end
    end
    cb(nil)
end)
