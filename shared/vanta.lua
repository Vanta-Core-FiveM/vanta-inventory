-- Shared setup: settings from Vanta Core, and QBCore-compatible event names.

local coreConfig = exports['vanta-core']:GetCoreObject({ 'Config' }).Config
local integrations = coreConfig.Integrations or {}

-- The server event that receives log messages (Vanta Core's Config.Integrations.LogEvent).
LogEvent = integrations.LogEvent or 'qb-log:server:CreateLog'

local qbCompat = coreConfig.Compat and coreConfig.Compat.QBCore

--- Registers a net event under its vanta-inventory name and, while Vanta Core's QBCore compatibility is
--- on, under its old qb-inventory name too: other qb resources still trigger events such as
--- qb-inventory:client:ItemBox. Handlers registered directly keep `source` intact.
--- @param name string
--- @param handler function
function RegisterInventoryEvent(name, handler)
    RegisterNetEvent(name, handler)
    if qbCompat then
        RegisterNetEvent((name:gsub('^vanta%-inventory:', 'qb-inventory:')), handler)
    end
end
