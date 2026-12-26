local DO = {}

local function vehicle(args)
    if not NetworkDoesNetworkIdExist(args.net) then return nil end
    local car = NetworkGetEntityFromNetworkId(args.net)
    if car == 0 or not DoesEntityExist(car) or GetEntityType(car) ~= 2 then return nil end
    local untilAt = GetGameTimer() + 2500
    while not NetworkHasControlOfEntity(car) and GetGameTimer() < untilAt do
        NetworkRequestControlOfEntity(car)
        Wait(50)
    end
    return NetworkHasControlOfEntity(car) and car or nil
end

function DO.go(args)
    if Spectate.active then return false end
    DoScreenFadeOut(150)
    Wait(160)
    local x, y = args.x + 0.0, args.y + 0.0
    if not args.exact then
        local angle = math.rad(args.h or 0.0)
        x, y = x + math.cos(angle) * 1.2, y + math.sin(angle) * 1.2
    end
    Body.place(x, y, args.z + 0.0, (args.h or 0.0) + 0.0, args.air == true)
    DoScreenFadeIn(200)
    return true
end

DO.watch = Spectate.start
DO.unwatch = Spectate.stop

function DO.freeze(args)
    Held.freeze(args.on == true)
    return true
end

function DO.heal()
    local ped = PlayerPedId()
    SetEntityHealth(ped, GetEntityMaxHealth(ped))
    ClearPedBloodDamage(ped)
    return true
end

function DO.revive()
    local ped = PlayerPedId()
    local at = GetEntityCoords(ped)
    NetworkResurrectLocalPlayer(at.x, at.y, at.z, GetEntityHeading(ped), 0, false)
    ped = PlayerPedId()
    ClearPedTasksImmediately(ped)
    SetEntityHealth(ped, GetEntityMaxHealth(ped))
    ClearPedBloodDamage(ped)
    Body.apply()
    return true
end

DO['repair'] = function(args)
    local car = vehicle(args)
    if not car then return false end
    SetVehicleFixed(car)
    SetVehicleDeformationFixed(car)
    SetVehicleEngineHealth(car, 1000.0)
    SetVehicleBodyHealth(car, 1000.0)
    SetVehiclePetrolTankHealth(car, 1000.0)
    SetVehicleUndriveable(car, false)
    return true
end

function DO.flip(args)
    local car = vehicle(args)
    if not car then return false end
    SetEntityRotation(car, 0.0, 0.0, GetEntityHeading(car), 2, true)
    SetVehicleOnGroundProperly(car)
    return true
end

RegisterNetEvent('dev_admin:do', function(id, what, args)
    local run = DO[what]
    local ok, done = false, false
    if run then ok, done = pcall(run, args or {}) end
    if run and not ok then print(('[dev_admin] %s failed: %s'):format(what, done)) end
    if id ~= 0 then TriggerServerEvent('dev_admin:done', id, ok and done == true, {}) end
end)
