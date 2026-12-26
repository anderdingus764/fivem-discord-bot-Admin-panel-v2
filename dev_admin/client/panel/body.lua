Body = { flying = false, invisible = false, safe = false, watching = false, frozen = false }

local keeping, seeing = false, false
local lastPed

local function set(entity, flag, on)
    if entity and entity ~= 0 and DoesEntityExist(entity) then flag(entity, on) end
end

function Body.car()
    local ped = PlayerPedId()
    local car = GetVehiclePedIsIn(ped, false)
    if car ~= 0 and GetPedInVehicleSeat(car, -1) == ped then return car end
    return nil
end

function Body.apply()
    local ped = PlayerPedId()
    lastPed = ped
    local hidden = Body.flying or Body.invisible or Body.watching
    SetEntityVisible(ped, not hidden, false)
    if hidden and not Body.watching then SetEntityAlpha(ped, 102, false) else ResetEntityAlpha(ped) end
    local safe = Body.safe or Body.flying or Body.watching
    SetEntityInvincible(ped, safe)
    SetPlayerInvincible(PlayerId(), safe)
    set(ped, FreezeEntityPosition, Body.frozen or Body.watching or Body.flying)
    SetEntityCollision(ped, not (Body.watching or Body.flying), true)
    Body.keep()
end

function Body.keep()
    local hidden = (Body.flying or Body.invisible) and not Body.watching
    if hidden and not seeing then
        seeing = true
        CreateThread(function()
            while (Body.flying or Body.invisible) and not Body.watching do
                SetLocalPlayerVisibleLocally(true)
                Wait(0)
            end
            seeing = false
        end)
    end
    if keeping or not (Body.flying or Body.invisible or Body.safe or Body.watching or Body.frozen) then return end
    keeping = true
    CreateThread(function()
        while Body.flying or Body.invisible or Body.safe or Body.watching or Body.frozen do
            if PlayerPedId() ~= lastPed then Body.apply() end
            Wait(500)
        end
        keeping = false
    end)
end

function Body.ground(x, y, z)
    for _, from in ipairs({ z + 1.0, z + 60.0, z + 300.0, 1000.0 }) do
        local found, ground = GetGroundZFor_3dCoord(x, y, from, false)
        if found then
            local water, height = GetWaterHeightNoWaves(x, y, from)
            if water and height > ground then return height + 0.5 end
            return ground + 1.0
        end
    end
    return nil
end

function Body.land(entity)
    local at = GetEntityCoords(entity)
    local z = Body.ground(at.x, at.y, at.z)
    if z and math.abs(at.z - z) > 2.5 then
        SetEntityCoordsNoOffset(entity, at.x, at.y, z, false, false, false)
        if entity ~= PlayerPedId() then SetVehicleOnGroundProperly(entity) end
    end
    SetEntityVelocity(entity, 0.0, 0.0, 0.0)
end

function Body.place(x, y, z, h, air)
    local ped = PlayerPedId()
    if IsPedInAnyVehicle(ped, false) then ClearPedTasksImmediately(ped) end
    FreezeEntityPosition(ped, true)
    RequestCollisionAtCoord(x, y, z)
    SetEntityCoordsNoOffset(ped, x, y, z, false, false, false)
    SetEntityHeading(ped, h)
    SetGameplayCamRelativeHeading(0.0)
    local untilAt = GetGameTimer() + 4000
    repeat
        RequestCollisionAtCoord(x, y, z)
        Wait(50)
    until HasCollisionLoadedAroundEntity(ped) or GetGameTimer() > untilAt
    SetEntityCoordsNoOffset(ped, x, y, z, false, false, false)
    if air then
        local ground = Body.ground(x, y, z)
        if ground and z - ground > 2.5 then SetEntityCoordsNoOffset(ped, x, y, ground, false, false, false) end
    end
    FreezeEntityPosition(ped, Body.frozen or Body.flying or Body.watching)
end

function Body.reset()
    Body.flying, Body.invisible, Body.safe, Body.watching, Body.frozen = false, false, false, false, false
    Body.apply()
end
