Tools = { on = {}, speed = 2 }
Spot = { page = nil }

local SPEEDS = { 5.0, 15.0, 45.0, 120.0, 300.0 }
local PASS = { 0, 1, 2, 199, 200, 245, 249 }
local flight, labels, marks, probing = false, false, false, false
local blips = {}

function Tools.block()
    DisableAllControlActions(0)
    for _, control in ipairs(PASS) do EnableControlAction(0, control, true) end
end

local function plain(text)
    return (tostring(text or ''):gsub('[~<>^]', ''))
end

local function turnWheel(step)
    local speed = math.max(1, math.min(5, Tools.speed + step))
    if speed == Tools.speed then return end
    Tools.speed = speed
    Screen.show({ speed = speed })
    SetTimeout(600, function()
        if Tools.speed == speed and Tools.on.noclip then Link.call('tool.speed', { speed = speed }, function() end) end
    end)
end

local function steer()
    local function held(control) return IsDisabledControlPressed(0, control) and 1 or 0 end
    local turn = GetGameplayCamRot(2)
    local pitch, yaw = math.rad(turn.x), math.rad(turn.z)
    local ahead, side, up = held(32) - held(33), held(35) - held(34), held(22) - held(36)
    local x = -math.sin(yaw) * math.cos(pitch) * ahead + math.cos(yaw) * side
    local y = math.cos(yaw) * math.cos(pitch) * ahead + math.sin(yaw) * side
    local z = math.sin(pitch) * ahead + up
    return x, y, z, turn.z
end

local function fly()
    if flight then return end
    flight = true
    CreateThread(function()
        local entity
        while Tools.on.noclip do
            local now = Body.car() or PlayerPedId()
            if now ~= entity then
                if entity and DoesEntityExist(entity) and entity ~= PlayerPedId() then
                    SetEntityCollision(entity, true, true)
                    FreezeEntityPosition(entity, false)
                    SetEntityVisible(entity, true, false)
                end
                entity = now
            end
            Tools.block()
            if entity ~= PlayerPedId() then
                FreezeEntityPosition(entity, true)
                SetEntityCollision(entity, false, false)
                SetEntityVisible(entity, false, false)
            end
            if IsDisabledControlJustPressed(0, 15) then turnWheel(1) elseif IsDisabledControlJustPressed(0, 14) then turnWheel(-1) end
            local x, y, z, heading = steer()
            local step = SPEEDS[Tools.speed] * math.min(0.1, GetFrameTime()) * (IsDisabledControlPressed(0, 21) and 3.0 or 1.0)
            local at = GetEntityCoords(entity)
            SetEntityCoordsNoOffset(entity, at.x + x * step, at.y + y * step, at.z + z * step, false, false, false)
            SetEntityHeading(entity, heading)
            Wait(0)
        end
        if entity and DoesEntityExist(entity) then
            if entity ~= PlayerPedId() then
                SetEntityCollision(entity, true, true)
                FreezeEntityPosition(entity, false)
                SetEntityVisible(entity, true, false)
            end
            Body.flying = false
            Body.apply()
            if not Body.watching then Body.land(entity) end
        end
        flight = false
        if Tools.on.noclip then fly() end
    end)
end

local function nearby(limit)
    local list, me = {}, GetEntityCoords(PlayerPedId())
    for _, player in ipairs(GetActivePlayers()) do
        local ped = GetPlayerPed(player)
        if player ~= PlayerId() and ped ~= 0 and DoesEntityExist(ped) then
            local at = GetEntityCoords(ped)
            local distance = math.sqrt((at.x - me.x) ^ 2 + (at.y - me.y) ^ 2 + (at.z - me.z) ^ 2)
            if distance <= limit then list[#list + 1] = { ped = ped, id = GetPlayerServerId(player), name = plain(GetPlayerName(player)), distance = distance } end
        end
    end
    table.sort(list, function(a, b) return a.distance < b.distance end)
    return list
end

local function showNames()
    if labels then return end
    labels = true
    CreateThread(function()
        local list, at = {}, -1000
        while Tools.on.names do
            if GetGameTimer() - at > 500 then list, at = nearby(150.0), GetGameTimer() end
            for i = 1, math.min(28, #list) do
                local entry = list[i]
                if DoesEntityExist(entry.ped) then
                    local spot = GetEntityCoords(entry.ped)
                    SetDrawOrigin(spot.x, spot.y, spot.z + 1.05, 0)
                    SetTextFont(4)
                    SetTextScale(0.0, math.max(0.24, 0.40 - entry.distance / 900.0))
                    SetTextColour(240, 244, 247, 235)
                    SetTextOutline()
                    SetTextCentre(true)
                    BeginTextCommandDisplayText('STRING')
                    AddTextComponentSubstringPlayerName(('%d  %s'):format(entry.id, entry.name))
                    EndTextCommandDisplayText(0.0, 0.0)
                    ClearDrawOrigin()
                end
            end
            Wait(#list > 0 and 0 or 250)
        end
        labels = false
        if Tools.on.names then showNames() end
    end)
end

local function clearBlips()
    for ped, blip in pairs(blips) do
        if DoesBlipExist(blip) then RemoveBlip(blip) end
        blips[ped] = nil
    end
end

local function showBlips()
    if marks then return end
    marks = true
    CreateThread(function()
        while Tools.on.blips do
            local here = {}
            for _, entry in ipairs(nearby(100000.0)) do
                here[entry.ped] = true
                if not blips[entry.ped] or not DoesBlipExist(blips[entry.ped]) then
                    local blip = AddBlipForEntity(entry.ped)
                    SetBlipSprite(blip, 1)
                    SetBlipScale(blip, 0.8)
                    SetBlipAsShortRange(blip, false)
                    BeginTextCommandSetBlipName('STRING')
                    AddTextComponentSubstringPlayerName(('%s (%d)'):format(entry.name, entry.id))
                    EndTextCommandSetBlipName(blip)
                    blips[entry.ped] = blip
                end
            end
            for ped, blip in pairs(blips) do
                if not here[ped] then
                    if DoesBlipExist(blip) then RemoveBlip(blip) end
                    blips[ped] = nil
                end
            end
            Wait(1000)
        end
        clearBlips()
        marks = false
        if Tools.on.blips then showBlips() end
    end)
end

local KINDS = { 'Person', 'Vehicle', 'Object' }

local function look()
    local ped = PlayerPedId()
    local from, turn = GetGameplayCamCoord(), GetGameplayCamRot(2)
    local pitch, yaw = math.rad(turn.x), math.rad(turn.z)
    local to = { x = from.x - math.sin(yaw) * math.cos(pitch) * 35.0, y = from.y + math.cos(yaw) * math.cos(pitch) * 35.0, z = from.z + math.sin(pitch) * 35.0 }
    local probe = StartExpensiveSynchronousShapeTestLosProbe(from.x, from.y, from.z, to.x, to.y, to.z, 30, ped, 4)
    local _, hit, _, _, entity = GetShapeTestResult(probe)
    if hit ~= 1 and hit ~= true or not entity or entity == 0 or not DoesEntityExist(entity) then return nil end
    local kind = KINDS[GetEntityType(entity)]
    if not kind then return nil end
    local me, at = GetEntityCoords(ped), GetEntityCoords(entity)
    local networked = NetworkGetEntityIsNetworked(entity)
    local owner = networked and NetworkGetEntityOwner(entity) or -1
    local name = GetEntityArchetypeName(entity)
    return {
        kind = kind, model = name and name ~= '' and name or ('0x%08X'):format(GetEntityModel(entity) & 0xffffffff), net = networked and NetworkGetNetworkIdFromEntity(entity) or nil,
        distance = math.sqrt((at.x - me.x) ^ 2 + (at.y - me.y) ^ 2 + (at.z - me.z) ^ 2), owner = owner and owner >= 0 and plain(GetPlayerName(owner)) or nil,
    }
end

local function round(value, step)
    return math.floor(value / step + 0.5) * step
end

local function probe()
    if probing then return end
    probing = true
    CreateThread(function()
        local last = ''
        while Spot.page or Tools.on.coords or Tools.on.inspect do
            local ped = PlayerPedId()
            local at = GetEntityCoords(ped)
            local spot = { x = round(at.x, 0.01), y = round(at.y, 0.01), z = round(at.z, 0.01), heading = round(GetEntityHeading(ped), 0.1), entity = (Spot.page or Tools.on.inspect) and look() or nil }
            local now = ('%s %.2f %.2f %.2f %.1f %s %.1f'):format(tostring(Spot.page), spot.x, spot.y, spot.z, spot.heading, spot.entity and spot.entity.model or '', spot.entity and spot.entity.distance or 0.0)
            if now ~= last then
                last = now
                if Spot.page then Screen.send({ type = 'data', id = Spot.page, value = spot }) end
                if Tools.on.coords or Tools.on.inspect then Screen.show({ spot = spot }) end
            end
            Wait(200)
        end
        Screen.show({ spot = false })
        probing = false
        if Spot.page or Tools.on.coords or Tools.on.inspect then probe() end
    end)
end

function Spot.watch(page)
    Spot.page = page
    if page then probe() end
end

function Tools.set(list, speed)
    local on = {}
    for _, tool in ipairs(list) do on[tool] = true end
    Tools.on, Tools.speed = on, math.max(1, math.min(5, speed or 2))
    if on.noclip then
        Body.flying = true
        fly()
    end
    Body.invisible, Body.safe = on.invisible == true, on.godmode == true
    if not flight or on.noclip then Body.apply() end
    if on.names then showNames() end
    if on.blips then showBlips() end
    if on.coords or on.inspect then probe() end
    Screen.show({ tools = list, speed = Tools.speed })
end

function Tools.stop()
    Tools.on = {}
    clearBlips()
    if Body.flying then
        local car = Body.car()
        if car then
            SetEntityCollision(car, true, true)
            FreezeEntityPosition(car, false)
            SetEntityVisible(car, true, false)
        end
        Body.land(car or PlayerPedId())
    end
end

RegisterNetEvent('dev_admin:tools', function(list, speed) Tools.set(list, speed) end)
