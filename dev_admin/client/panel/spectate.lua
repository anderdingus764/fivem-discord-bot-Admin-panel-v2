Spectate = { active = false }

local seen, target, seat, home = nil, 0, nil, nil
local looping = false
local round = 0

local function pedOf(id)
    local player = GetPlayerFromServerId(id)
    if not player or player == -1 then return nil end
    local ped = GetPlayerPed(player)
    if not ped or ped == 0 or not DoesEntityExist(ped) then return nil end
    return ped
end

local function dark(on)
    if on then
        DoScreenFadeOut(150)
        local untilAt = GetGameTimer() + 600
        while not IsScreenFadedOut() and GetGameTimer() < untilAt do Wait(0) end
    else
        DoScreenFadeIn(200)
    end
end

local function hideNear(at)
    SetEntityCoordsNoOffset(PlayerPedId(), at.x + 0.0, at.y + 0.0, at.z - 12.0, false, false, false)
end

local function follow(ped)
    target = ped
    NetworkSetInSpectatorMode(true, ped)
end

local function draw()
    Screen.show({ watching = {
        id = seen.id, name = seen.name, character = seen.character, health = seen.health, armour = seen.armour, ping = seen.ping, place = Link.place(seen.at), vehicle = seen.vehicle,
    } })
end

local function step(by)
    Link.call('spectate.step', { step = by }, function(ok, text)
        if not ok then Screen.alert({ id = 'spectate', kind = 'tool', title = 'Spectate', text = text, seconds = 5 }) end
    end)
end
Spectate.step = step

local function loop()
    if looping then return end
    looping = true
    CreateThread(function()
        while Spectate.active do
            Tools.block()
            if not Screen.cursor then
                if IsDisabledControlJustPressed(0, 174) then step(-1)
                elseif IsDisabledControlJustPressed(0, 175) then step(1)
                elseif IsDisabledControlJustPressed(0, 194) then step(0) end
            end
            Wait(0)
        end
        looping = false
        if Spectate.active then loop() end
    end)
end

local function rememberSeat()
    local ped = PlayerPedId()
    local car = GetVehiclePedIsIn(ped, false)
    seat = nil
    if car == 0 then return end
    for i = -1, GetVehicleMaxNumberOfPassengers(car) - 1 do
        if GetPedInVehicleSeat(car, i) == ped then seat = { net = NetworkGetNetworkIdFromEntity(car), place = i } end
    end
end

function Spectate.start(args)
    if IsEntityDead(PlayerPedId()) then return false end
    round = round + 1
    local mine = round
    dark(true)
    if not Spectate.active then
        local at = GetEntityCoords(PlayerPedId())
        home = { x = at.x, y = at.y, z = at.z, h = GetEntityHeading(PlayerPedId()) }
        rememberSeat()
        if seat then ClearPedTasksImmediately(PlayerPedId()) end
    end
    Spectate.active, Body.watching, seen = true, true, args
    Body.apply()
    hideNear(args.at)
    local ped
    local untilAt = GetGameTimer() + 5000
    repeat
        ped = pedOf(args.id)
        if ped then break end
        hideNear(seen.at)
        Wait(100)
    until GetGameTimer() > untilAt or round ~= mine
    if round ~= mine then return false end
    if not ped then
        dark(false)
        return false
    end
    follow(ped)
    draw()
    loop()
    dark(false)
    return true
end

function Spectate.stop(args)
    round = round + 1
    dark(true)
    NetworkSetInSpectatorMode(false, PlayerPedId())
    Spectate.active, Body.watching, target = false, false, 0
    Body.apply()
    Body.place(args.x + 0.0, args.y + 0.0, args.z + 0.0, args.h + 0.0, args.air == true)
    if seat and NetworkDoesNetworkIdExist(seat.net) then
        local car = NetworkGetEntityFromNetworkId(seat.net)
        if car ~= 0 and DoesEntityExist(car) and IsVehicleSeatFree(car, seat.place) then
            local at = GetEntityCoords(car)
            if math.abs(at.x - args.x) + math.abs(at.y - args.y) < 10.0 then SetPedIntoVehicle(PlayerPedId(), car, seat.place) end
        end
    end
    seat, seen, home = nil, nil, nil
    Screen.show({ watching = false })
    dark(false)
    return true
end

function Spectate.leave()
    if not Spectate.active then return end
    local ped = PlayerPedId()
    NetworkSetInSpectatorMode(false, ped)
    Spectate.active = false
    if not home then return end
    SetEntityCoordsNoOffset(ped, home.x, home.y, home.z, false, false, false)
    SetEntityHeading(ped, home.h)
end

RegisterNetEvent('dev_admin:watching', function(data)
    if not Spectate.active or type(data) ~= 'table' or not seen or data.id ~= seen.id then return end
    seen = data
    hideNear(data.at)
    local ped = pedOf(data.id)
    if ped and (ped ~= target or not NetworkIsInSpectatorMode()) then follow(ped) end
    draw()
end)

RegisterNUICallback('watchNext', function(data, answer)
    answer({})
    local by = type(data) == 'table' and data.step
    if Spectate.active and (by == 1 or by == -1 or by == 0) then step(by) end
end)
